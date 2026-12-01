CREATE TABLE IF NOT EXISTS public.api_rate_limit_windows (
  namespace text NOT NULL,
  key_hash text NOT NULL,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  request_count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (namespace, key_hash)
);

CREATE OR REPLACE FUNCTION public.consume_api_rate_limit(
  p_namespace text,
  p_key_hash text,
  p_limit integer,
  p_window_seconds integer
)
RETURNS TABLE (
  allowed boolean,
  retry_after_seconds integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  window_row public.api_rate_limit_windows%ROWTYPE;
  window_end timestamptz;
BEGIN
  IF p_limit IS NULL OR p_limit < 1
    OR p_window_seconds IS NULL OR p_window_seconds < 1
    OR nullif(btrim(p_namespace), '') IS NULL
    OR nullif(btrim(p_key_hash), '') IS NULL THEN
    RAISE EXCEPTION 'Invalid API rate-limit parameters.';
  END IF;

  INSERT INTO public.api_rate_limit_windows (
    namespace,
    key_hash,
    window_started_at,
    request_count
  )
  VALUES (
    p_namespace,
    p_key_hash,
    now(),
    1
  )
  ON CONFLICT (namespace, key_hash) DO UPDATE
  SET
    window_started_at = CASE
      WHEN public.api_rate_limit_windows.window_started_at + make_interval(secs => p_window_seconds) <= now()
        THEN now()
      ELSE public.api_rate_limit_windows.window_started_at
    END,
    request_count = CASE
      WHEN public.api_rate_limit_windows.window_started_at + make_interval(secs => p_window_seconds) <= now()
        THEN 1
      ELSE public.api_rate_limit_windows.request_count + 1
    END
  RETURNING * INTO window_row;

  window_end := window_row.window_started_at + make_interval(secs => p_window_seconds);

  IF window_row.request_count <= p_limit THEN
    RETURN QUERY SELECT true, 0;
  ELSE
    RETURN QUERY SELECT false,
      GREATEST(1, ceil(extract(epoch FROM (window_end - now())))::integer);
  END IF;
END;
$$;

ALTER TABLE public.api_rate_limit_windows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.api_rate_limit_windows FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.api_rate_limit_windows TO service_role;

REVOKE ALL ON FUNCTION public.consume_api_rate_limit(text, text, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_api_rate_limit(text, text, integer, integer)
  TO service_role;
