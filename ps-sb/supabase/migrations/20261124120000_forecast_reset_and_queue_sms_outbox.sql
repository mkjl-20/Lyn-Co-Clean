CREATE TABLE IF NOT EXISTS public.queue_sms_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_entry_id uuid NOT NULL REFERENCES public.queue_entries(id) ON DELETE CASCADE,
  milestone text NOT NULL,
  recipient text NOT NULL,
  customer_name text NOT NULL,
  extra text,
  event_key text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  last_error text
);

ALTER TABLE public.queue_sms_outbox ENABLE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS queue_sms_outbox_event_key_uidx
  ON public.queue_sms_outbox (queue_entry_id, milestone, event_key)
  WHERE event_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS queue_sms_outbox_pending_created_idx
  ON public.queue_sms_outbox (created_at)
  WHERE status = 'pending';

GRANT SELECT, INSERT, UPDATE, DELETE ON public.queue_sms_outbox TO service_role;

CREATE OR REPLACE FUNCTION public.clear_forecast_training_data()
RETURNS TABLE (deleted_count bigint, deactivated_model_count bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  deleted_rows bigint;
  deactivated_rows bigint;
BEGIN
  UPDATE public.mlr_models
  SET active = false
  WHERE active = true;
  GET DIAGNOSTICS deactivated_rows = ROW_COUNT;

  DELETE FROM public.service_history;
  GET DIAGNOSTICS deleted_rows = ROW_COUNT;

  RETURN QUERY SELECT deleted_rows, deactivated_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_forecast_training_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_forecast_training_data() TO service_role;
