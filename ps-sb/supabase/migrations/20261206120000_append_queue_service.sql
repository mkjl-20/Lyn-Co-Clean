CREATE OR REPLACE FUNCTION public.append_lynq_queue_service(
  p_entry_id uuid,
  p_service_id uuid,
  p_actor_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  visit public.queue_entries%ROWTYPE;
  catalog_service public.services%ROWTYPE;
  actor public.profiles%ROWTYPE;
  item_id uuid;
BEGIN
  SELECT * INTO actor FROM public.profiles WHERE id = p_actor_id;
  IF NOT FOUND OR NOT actor.is_active OR actor.account_role NOT IN ('staff', 'admin') THEN
    RAISE EXCEPTION 'Only active staff or administrators can add a service.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO visit FROM public.queue_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Queue visit not found.' USING ERRCODE = 'P0002';
  END IF;
  IF visit.status NOT IN ('waiting', 'in_service') THEN
    RAISE EXCEPTION 'Services can only be added to an active visit.' USING ERRCODE = 'P0001';
  END IF;
  IF actor.account_role = 'staff'
    AND NOT ('receptionist' = ANY(regexp_split_to_array(coalesce(actor.staff_role::text, ''), '\s*[,|]\s*')))
    AND visit.assigned_staff_id IS DISTINCT FROM p_actor_id
    AND visit.preferred_staff_id IS DISTINCT FROM p_actor_id
    AND NOT EXISTS (
      SELECT 1 FROM public.queue_entry_services
      WHERE queue_entry_id = p_entry_id
        AND status IN ('pending', 'in_service')
        AND (assigned_staff_id = p_actor_id OR preferred_staff_id = p_actor_id)
    ) THEN
    RAISE EXCEPTION 'Call or take assignment of this visit before adding a service.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO catalog_service FROM public.services
  WHERE id = p_service_id AND is_visible AND is_available;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This service is unavailable.' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.queue_entry_services
    WHERE queue_entry_id = p_entry_id AND service_id = p_service_id
      AND status IN ('pending', 'in_service')
  ) THEN
    RAISE EXCEPTION 'This service is already on the active visit.' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.queue_entry_services (queue_entry_id, service_id, price, estimated_duration)
  VALUES (p_entry_id, p_service_id, coalesce(catalog_service.price, 0), coalesce(catalog_service.duration_minutes, 0))
  RETURNING id INTO item_id;

  UPDATE public.queue_entries
  SET estimated_duration = (
    SELECT coalesce(sum(estimated_duration), 0)
    FROM public.queue_entry_services
    WHERE queue_entry_id = p_entry_id AND status <> 'cancelled'
  )
  WHERE id = p_entry_id;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_actor_id, 'queue.service_added', 'queue_entry_service', item_id,
    jsonb_build_object('summary', 'Added a service to an active queue visit.',
      'queueEntryId', p_entry_id, 'serviceId', p_service_id)
  );
  RETURN item_id;
END;
$$;

REVOKE ALL ON FUNCTION public.append_lynq_queue_service(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_lynq_queue_service(uuid, uuid, uuid) TO service_role;
