CREATE OR REPLACE FUNCTION public.start_service_item(
  p_item_id uuid,
  p_station_id uuid,
  p_staff_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_caller_role account_role;
  v_entry_id uuid;
  v_current_status service_item_status;
  v_service_category text;
  v_target_lane text;
  v_active_count integer;
  v_active_category text;
  v_active_lane text;
  v_active_seat_id uuid;
  v_active_staff_id uuid;
BEGIN
  SELECT account_role INTO v_caller_role
  FROM profiles
  WHERE id = auth.uid();

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('admin', 'staff') THEN
    RAISE EXCEPTION 'Not authorized to start service';
  END IF;

  SELECT queue_entry_id
  INTO v_entry_id
  FROM queue_entry_services
  WHERE id = p_item_id;

  IF v_entry_id IS NULL THEN
    RAISE EXCEPTION 'Service item not found.';
  END IF;

  PERFORM 1
  FROM queue_entries
  WHERE id = v_entry_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Queue entry not found.';
  END IF;

  SELECT queue_entry_services.status,
         queue_entry_services.customer_service_seat_id,
         queue_entry_services.assigned_staff_id,
         services.category
  INTO v_current_status, v_active_seat_id, v_active_staff_id, v_service_category
  FROM queue_entry_services
  LEFT JOIN services ON services.id = queue_entry_services.service_id
  WHERE queue_entry_services.id = p_item_id
  FOR UPDATE OF queue_entry_services;

  IF v_current_status IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'This service is not pending';
  END IF;

  v_target_lane := CASE
    WHEN coalesce(v_service_category, '') ~* '(hair|rebond|hairstyl|stylist|make[ _-]?up|brow|eyebrow|lash)' THEN 'hair'
    WHEN coalesce(v_service_category, '') ~* '(nail|mani|pedi|foot)' THEN 'nails'
    ELSE 'other'
  END;

  SELECT count(*)::integer
  INTO v_active_count
  FROM queue_entry_services
  WHERE queue_entry_id = v_entry_id
    AND id <> p_item_id
    AND status = 'in_service';

  IF v_active_count > 0 THEN
    IF v_active_count <> 1 THEN
      RAISE EXCEPTION 'Only one hair service and one foot/nail service can run together.'
        USING ERRCODE = '23514';
    END IF;

    SELECT services.category,
           queue_entry_services.customer_service_seat_id,
           queue_entry_services.assigned_staff_id
    INTO v_active_category, v_active_seat_id, v_active_staff_id
    FROM queue_entry_services
    LEFT JOIN services ON services.id = queue_entry_services.service_id
    WHERE queue_entry_services.queue_entry_id = v_entry_id
      AND queue_entry_services.id <> p_item_id
      AND queue_entry_services.status = 'in_service'
    LIMIT 1;

    v_active_lane := CASE
      WHEN coalesce(v_active_category, '') ~* '(hair|rebond|hairstyl|stylist|make[ _-]?up|brow|eyebrow|lash)' THEN 'hair'
      WHEN coalesce(v_active_category, '') ~* '(nail|mani|pedi|foot)' THEN 'nails'
      ELSE 'other'
    END;

    IF v_active_lane <> 'hair'
      OR v_target_lane <> 'nails'
      OR v_active_seat_id IS DISTINCT FROM (
        SELECT customer_service_seat_id
        FROM queue_entry_services
        WHERE id = p_item_id
      )
      OR NOT EXISTS (
        SELECT 1
        FROM customer_service_seats
        WHERE id = v_active_seat_id
          AND (
            coalesce(category, '') ~* '(hair|rebond|hairstyl|stylist|make[ _-]?up|brow|eyebrow|lash)'
            OR coalesce(label, '') ~* '(hair|rebond|hairstyl|stylist|make[ _-]?up|brow|eyebrow|lash)'
          )
      ) THEN
      RAISE EXCEPTION 'Only a foot/nail service may overlap a hair service, using the same hair chair.'
        USING ERRCODE = '23514';
    END IF;

    IF v_active_staff_id IS NOT DISTINCT FROM p_staff_id THEN
      RAISE EXCEPTION 'A different qualified staff member must handle the foot/nail service.'
        USING ERRCODE = '23514';
    END IF;
  ELSIF v_target_lane = 'nails' AND EXISTS (
    SELECT 1
    FROM queue_entry_services AS pending_service
    JOIN services ON services.id = pending_service.service_id
    WHERE pending_service.queue_entry_id = v_entry_id
      AND pending_service.id <> p_item_id
      AND pending_service.status = 'pending'
      AND coalesce(services.category, '') ~* '(hair|rebond|hairstyl|stylist|make[ _-]?up|brow|eyebrow|lash)'
  ) THEN
    RAISE EXCEPTION 'Start the hair service first; the foot/nail service can then run alongside it in the same hair chair.'
      USING ERRCODE = '23514';
  END IF;

  UPDATE queue_entry_services
  SET status = 'in_service',
      station_id = p_station_id,
      assigned_staff_id = p_staff_id,
      started_at = now()
  WHERE id = p_item_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.start_service_item_with_customer_seat(
  p_item_id uuid,
  p_station_id uuid,
  p_staff_id uuid,
  p_customer_service_seat_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_entry_id uuid;
  v_item_status text;
  v_seat_id uuid;
BEGIN
  SELECT queue_entry_id
  INTO v_entry_id
  FROM public.queue_entry_services
  WHERE id = p_item_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Service item % was not found.', p_item_id
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1
  FROM public.queue_entries
  WHERE id = v_entry_id
  FOR UPDATE;

  SELECT status::text
  INTO v_item_status
  FROM public.queue_entry_services
  WHERE id = p_item_id
  FOR UPDATE;

  IF v_item_status <> 'pending' THEN
    RAISE EXCEPTION 'Only a waiting service can be started.'
      USING ERRCODE = '23514';
  END IF;

  SELECT id
  INTO v_seat_id
  FROM public.customer_service_seats
  WHERE id = p_customer_service_seat_id
    AND is_active
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The selected service seat is not active.'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.queue_entry_services AS occupied
    WHERE occupied.customer_service_seat_id = v_seat_id
      AND occupied.queue_entry_id <> v_entry_id
      AND occupied.status IN ('pending', 'in_service')
      AND (
        occupied.status = 'in_service'
        OR (
          occupied.customer_seat_reserved_until IS NOT NULL
          AND occupied.customer_seat_reserved_until > clock_timestamp()
        )
      )
  ) THEN
    RAISE EXCEPTION 'The selected service seat is already reserved.'
      USING ERRCODE = '23505';
  END IF;

  UPDATE public.queue_entry_services
  SET customer_service_seat_id = v_seat_id,
      customer_seat_reserved_until = NULL
  WHERE id = p_item_id;

  PERFORM public.start_service_item_and_release_lounge_seat(
    p_item_id,
    p_station_id,
    p_staff_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.start_service_item_with_customer_seat(uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_service_item_with_customer_seat(uuid, uuid, uuid, uuid)
  TO service_role;
