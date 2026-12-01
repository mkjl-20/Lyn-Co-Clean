CREATE TABLE IF NOT EXISTS public.customer_identity_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.customer_identity_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id uuid NOT NULL REFERENCES public.customer_identity_groups(id) ON DELETE CASCADE,
  customer_account_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  phone_number text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(customer_account_id, phone_number) = 1)
);

ALTER TABLE public.queue_entries
  ADD COLUMN IF NOT EXISTS customer_identity_id uuid
    REFERENCES public.customer_identity_groups(id),
  ADD COLUMN IF NOT EXISTS customer_device_hash text;

CREATE INDEX IF NOT EXISTS queue_entries_customer_device_hash_created_idx
  ON public.queue_entries (customer_device_hash, created_at DESC)
  WHERE customer_device_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS customer_identity_members_identity_idx
  ON public.customer_identity_members (identity_id);

CREATE TABLE IF NOT EXISTS public.customer_identity_review_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_entry_id uuid NOT NULL REFERENCES public.queue_entries(id) ON DELETE CASCADE,
  candidate_queue_entry_id uuid NOT NULL REFERENCES public.queue_entries(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  CHECK (queue_entry_id <> candidate_queue_entry_id),
  UNIQUE (queue_entry_id, candidate_queue_entry_id)
);

CREATE INDEX IF NOT EXISTS customer_identity_review_flags_pending_created_idx
  ON public.customer_identity_review_flags (created_at DESC)
  WHERE status = 'pending';

CREATE OR REPLACE FUNCTION public.get_or_create_customer_identity(
  p_customer_account_id uuid,
  p_phone_number text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  identity_key uuid;
BEGIN
  IF p_customer_account_id IS NULL AND nullif(btrim(p_phone_number), '') IS NULL THEN
    RAISE EXCEPTION 'A customer account or phone number is required.';
  END IF;

  IF p_customer_account_id IS NOT NULL THEN
    SELECT identity_id
      INTO identity_key
      FROM public.customer_identity_members
      WHERE customer_account_id = p_customer_account_id;

    IF identity_key IS NULL THEN
      INSERT INTO public.customer_identity_groups DEFAULT VALUES
        RETURNING id INTO identity_key;
      INSERT INTO public.customer_identity_members (identity_id, customer_account_id)
        VALUES (identity_key, p_customer_account_id)
        ON CONFLICT (customer_account_id) DO NOTHING;
      SELECT identity_id
        INTO identity_key
        FROM public.customer_identity_members
        WHERE customer_account_id = p_customer_account_id;
    END IF;

    IF nullif(btrim(p_phone_number), '') IS NOT NULL THEN
      INSERT INTO public.customer_identity_members (identity_id, phone_number)
        VALUES (identity_key, btrim(p_phone_number))
        ON CONFLICT (phone_number) DO NOTHING;
    END IF;
    RETURN identity_key;
  END IF;

  SELECT identity_id
    INTO identity_key
    FROM public.customer_identity_members
    WHERE phone_number = btrim(p_phone_number);
  IF identity_key IS NOT NULL THEN
    RETURN identity_key;
  END IF;

  INSERT INTO public.customer_identity_groups DEFAULT VALUES
    RETURNING id INTO identity_key;
  INSERT INTO public.customer_identity_members (identity_id, phone_number)
    VALUES (identity_key, btrim(p_phone_number))
    ON CONFLICT (phone_number) DO NOTHING;
  SELECT identity_id
    INTO identity_key
    FROM public.customer_identity_members
    WHERE phone_number = btrim(p_phone_number);
  RETURN identity_key;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_customer_identity_match(
  p_review_id uuid,
  p_reviewed_by uuid,
  p_action text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  review_row public.customer_identity_review_flags%ROWTYPE;
  newer_identity_id uuid;
  older_identity_id uuid;
  canonical_identity_id uuid;
BEGIN
  IF p_action NOT IN ('confirm', 'dismiss') THEN
    RAISE EXCEPTION 'Invalid customer identity review action.';
  END IF;

  SELECT *
    INTO review_row
    FROM public.customer_identity_review_flags
    WHERE id = p_review_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF review_row.status <> 'pending' THEN
    RETURN false;
  END IF;

  IF p_action = 'confirm' THEN
    SELECT members.identity_id
      INTO newer_identity_id
      FROM public.queue_entries AS entries
      JOIN public.customer_identity_members AS members
        ON (entries.customer_account_id IS NOT NULL
          AND members.customer_account_id = entries.customer_account_id)
        OR (entries.customer_account_id IS NULL
          AND members.phone_number = entries.contact_number)
      WHERE entries.id = review_row.queue_entry_id;
    SELECT members.identity_id
      INTO older_identity_id
      FROM public.queue_entries AS entries
      JOIN public.customer_identity_members AS members
        ON (entries.customer_account_id IS NOT NULL
          AND members.customer_account_id = entries.customer_account_id)
        OR (entries.customer_account_id IS NULL
          AND members.phone_number = entries.contact_number)
      WHERE entries.id = review_row.candidate_queue_entry_id;

    IF newer_identity_id IS NULL OR older_identity_id IS NULL THEN
      RAISE EXCEPTION 'The queue entries do not have customer identity records.';
    END IF;

    SELECT identity_id
      INTO canonical_identity_id
      FROM public.customer_identity_members
      WHERE customer_account_id IS NOT NULL
        AND identity_id IN (newer_identity_id, older_identity_id)
      ORDER BY customer_account_id
      LIMIT 1;
    IF canonical_identity_id IS NULL THEN
      canonical_identity_id := older_identity_id;
    END IF;

    UPDATE public.customer_identity_members
      SET identity_id = canonical_identity_id
      WHERE identity_id IN (newer_identity_id, older_identity_id)
        AND identity_id <> canonical_identity_id;
  END IF;

  UPDATE public.customer_identity_review_flags
    SET status = CASE WHEN p_action = 'confirm' THEN 'confirmed' ELSE 'dismissed' END,
        reviewed_by = p_reviewed_by,
        reviewed_at = now()
    WHERE id = p_review_id;
  RETURN true;
END;
$$;

ALTER TABLE public.customer_identity_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_identity_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_identity_review_flags ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.customer_identity_groups FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.customer_identity_members FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.customer_identity_review_flags FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.customer_identity_groups TO service_role;
GRANT ALL ON TABLE public.customer_identity_members TO service_role;
GRANT ALL ON TABLE public.customer_identity_review_flags TO service_role;

REVOKE ALL ON FUNCTION public.get_or_create_customer_identity(uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_customer_identity_match(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_customer_identity(uuid, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.review_customer_identity_match(uuid, uuid, text)
  TO service_role;
