CREATE OR REPLACE FUNCTION public.normalize_philippine_sms_phone(p_phone text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  WITH cleaned AS (
    SELECT regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g') AS digits
  )
  SELECT CASE
    WHEN digits ~ '^09[0-9]{9}$' THEN '+63' || substr(digits, 2)
    WHEN digits ~ '^639[0-9]{9}$' THEN '+' || digits
    ELSE NULL
  END
  FROM cleaned;
$$;

CREATE TABLE IF NOT EXISTS public.customer_sms_preferences (
  phone_number text PRIMARY KEY,
  marketing_opt_in boolean NOT NULL DEFAULT false,
  consent_source text NOT NULL CHECK (consent_source IN ('queue_join', 'account_settings')),
  consented_at timestamptz,
  opted_out_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_sms_preferences_ph_phone
    CHECK (phone_number ~ '^\+639[0-9]{9}$')
);

CREATE TABLE IF NOT EXISTS public.marketing_sms_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_number text NOT NULL REFERENCES public.customer_sms_preferences(phone_number),
  customer_name text NOT NULL,
  message_body text NOT NULL,
  campaign_keys text[] NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'failed', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  last_error text
);

CREATE TABLE IF NOT EXISTS public.marketing_sms_campaign_deliveries (
  phone_number text NOT NULL REFERENCES public.customer_sms_preferences(phone_number),
  campaign_key text NOT NULL,
  outbox_id uuid NOT NULL REFERENCES public.marketing_sms_outbox(id),
  queued_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (phone_number, campaign_key)
);

CREATE INDEX IF NOT EXISTS marketing_sms_outbox_phone_created_idx
  ON public.marketing_sms_outbox (phone_number, created_at DESC)
  WHERE status IN ('pending', 'sent', 'failed');

CREATE INDEX IF NOT EXISTS marketing_sms_outbox_pending_idx
  ON public.marketing_sms_outbox (created_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS queue_entries_completed_marketing_phone_idx
  ON public.queue_entries (
    public.normalize_philippine_sms_phone(contact_number),
    created_at DESC
  )
  WHERE status = 'completed' AND contact_number IS NOT NULL;

CREATE OR REPLACE FUNCTION public.get_promotional_sms_candidates()
RETURNS TABLE (
  phone_number text,
  customer_name text,
  visit_id uuid,
  delivered_campaign_keys text[],
  recent_message_count bigint,
  last_message_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH latest_completed AS (
    SELECT DISTINCT ON (normalized.phone_number)
      normalized.id,
      normalized.customer_name,
      normalized.created_at,
      normalized.phone_number
    FROM (
      SELECT
        q.id,
        q.customer_name,
        q.created_at,
        public.normalize_philippine_sms_phone(q.contact_number) AS phone_number
      FROM public.queue_entries AS q
      WHERE q.status = 'completed'
        AND q.contact_number IS NOT NULL
    ) AS normalized
    WHERE normalized.phone_number IS NOT NULL
    ORDER BY normalized.phone_number, normalized.created_at DESC, normalized.id DESC
  ),
  eligible AS (
    SELECT
      latest.phone_number,
      latest.customer_name,
      latest.id AS visit_id
    FROM latest_completed AS latest
    JOIN public.customer_sms_preferences AS preference
      ON preference.phone_number = latest.phone_number
     AND preference.marketing_opt_in
    WHERE latest.created_at >= now() - interval '21 days'
      AND latest.created_at < now() - interval '14 days'
  ),
  campaign_state AS (
    SELECT
      delivery.phone_number,
      array_agg(DISTINCT delivery.campaign_key) AS delivered_campaign_keys
    FROM public.marketing_sms_campaign_deliveries AS delivery
    GROUP BY delivery.phone_number
  ),
  message_state AS (
    SELECT
      message.phone_number,
      count(*) FILTER (
        WHERE message.status IN ('pending', 'sent', 'failed')
          AND message.created_at >= now() - interval '30 days'
      ) AS recent_message_count,
      max(message.created_at) FILTER (
        WHERE message.status IN ('pending', 'sent', 'failed')
          AND message.created_at >= now() - interval '30 days'
      ) AS last_message_at
    FROM public.marketing_sms_outbox AS message
    GROUP BY message.phone_number
  )
  SELECT
    eligible.phone_number,
    eligible.customer_name,
    eligible.visit_id,
    COALESCE(campaign_state.delivered_campaign_keys, ARRAY[]::text[]),
    COALESCE(message_state.recent_message_count, 0),
    message_state.last_message_at
  FROM eligible
  LEFT JOIN campaign_state USING (phone_number)
  LEFT JOIN message_state USING (phone_number);
$$;

CREATE OR REPLACE FUNCTION public.enqueue_promotional_sms(
  p_phone_number text,
  p_customer_name text,
  p_message_body text,
  p_campaign_keys text[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_outbox_id uuid;
  v_campaign_keys text[];
  v_recent_count bigint;
  v_last_message_at timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_phone_number));

  IF NOT EXISTS (
    SELECT 1
    FROM public.customer_sms_preferences AS preference
    WHERE preference.phone_number = p_phone_number
      AND preference.marketing_opt_in
  ) THEN
    RETURN NULL;
  END IF;

  SELECT array_agg(DISTINCT supplied.campaign_key)
  INTO v_campaign_keys
  FROM unnest(COALESCE(p_campaign_keys, ARRAY[]::text[])) AS supplied(campaign_key)
  WHERE supplied.campaign_key <> ''
    AND NOT EXISTS (
      SELECT 1
      FROM public.marketing_sms_campaign_deliveries AS delivery
      WHERE delivery.phone_number = p_phone_number
        AND delivery.campaign_key = supplied.campaign_key
    );

  IF COALESCE(array_length(v_campaign_keys, 1), 0) = 0 THEN
    RETURN NULL;
  END IF;

  SELECT
    count(*),
    max(message.created_at)
  INTO v_recent_count, v_last_message_at
  FROM public.marketing_sms_outbox AS message
  WHERE message.phone_number = p_phone_number
    AND message.status IN ('pending', 'sent', 'failed')
    AND message.created_at >= now() - interval '30 days';

  IF v_recent_count >= 2
    OR (v_last_message_at IS NOT NULL AND v_last_message_at > now() - interval '7 days') THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.marketing_sms_outbox (
    phone_number,
    customer_name,
    message_body,
    campaign_keys
  )
  VALUES (
    p_phone_number,
    p_customer_name,
    p_message_body,
    v_campaign_keys
  )
  RETURNING id INTO v_outbox_id;

  INSERT INTO public.marketing_sms_campaign_deliveries (
    phone_number,
    campaign_key,
    outbox_id
  )
  SELECT p_phone_number, campaign.campaign_key, v_outbox_id
  FROM unnest(v_campaign_keys) AS campaign(campaign_key);

  RETURN v_outbox_id;
END;
$$;

ALTER TABLE public.customer_sms_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_sms_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_sms_campaign_deliveries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.customer_sms_preferences FROM anon, authenticated;
REVOKE ALL ON public.marketing_sms_outbox FROM anon, authenticated;
REVOKE ALL ON public.marketing_sms_campaign_deliveries FROM anon, authenticated;
GRANT ALL ON public.customer_sms_preferences TO service_role;
GRANT ALL ON public.marketing_sms_outbox TO service_role;
GRANT ALL ON public.marketing_sms_campaign_deliveries TO service_role;

REVOKE ALL ON FUNCTION public.get_promotional_sms_candidates() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_promotional_sms(text, text, text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_promotional_sms_candidates() TO service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_promotional_sms(text, text, text, text[]) TO service_role;
