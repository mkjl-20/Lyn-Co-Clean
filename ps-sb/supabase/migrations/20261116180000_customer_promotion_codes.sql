ALTER TABLE public.promotions
  ADD COLUMN IF NOT EXISTS promo_code text,
  ADD COLUMN IF NOT EXISTS is_deleted boolean NOT NULL DEFAULT false;

UPDATE public.promotions
SET redemption_count = 0
WHERE redemption_count IS NULL;

ALTER TABLE public.promotions
  ALTER COLUMN redemption_count SET DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS promotions_active_promo_code_unique_idx
  ON public.promotions (upper(btrim(promo_code)))
  WHERE promo_code IS NOT NULL AND is_deleted = false;

ALTER TABLE public.queue_entries
  ADD COLUMN IF NOT EXISTS service_package_id uuid REFERENCES public.service_packages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS promo_code text,
  ADD COLUMN IF NOT EXISTS promotion_name text,
  ADD COLUMN IF NOT EXISTS promotion_discount_type text,
  ADD COLUMN IF NOT EXISTS promotion_discount_value numeric(10, 2),
  ADD COLUMN IF NOT EXISTS discount_percentage numeric(5, 2),
  ADD COLUMN IF NOT EXISTS original_price numeric(10, 2),
  ADD COLUMN IF NOT EXISTS discount_amount numeric(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS final_price numeric(10, 2);

ALTER TABLE public.queue_entry_services
  ADD COLUMN IF NOT EXISTS promotion_id uuid REFERENCES public.promotions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS promo_code text,
  ADD COLUMN IF NOT EXISTS promotion_name text,
  ADD COLUMN IF NOT EXISTS discount_percentage numeric(5, 2),
  ADD COLUMN IF NOT EXISTS original_price numeric(10, 2),
  ADD COLUMN IF NOT EXISTS discount_amount numeric(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS final_price numeric(10, 2);

CREATE TABLE IF NOT EXISTS public.promotion_code_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  promotion_id uuid NOT NULL REFERENCES public.promotions(id) ON DELETE RESTRICT,
  queue_entry_id uuid NOT NULL UNIQUE REFERENCES public.queue_entries(id) ON DELETE CASCADE,
  promo_code text NOT NULL,
  customer_phone text,
  discount_percentage numeric(5, 2),
  original_price numeric(10, 2) NOT NULL,
  discount_amount numeric(10, 2) NOT NULL,
  final_price numeric(10, 2) NOT NULL,
  redeemed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT promotion_code_redemptions_nonnegative_prices
    CHECK (original_price >= 0 AND discount_amount >= 0 AND final_price >= 0)
);

CREATE INDEX IF NOT EXISTS promotion_code_redemptions_promotion_idx
  ON public.promotion_code_redemptions (promotion_id, redeemed_at DESC);

CREATE INDEX IF NOT EXISTS promotion_code_redemptions_customer_idx
  ON public.promotion_code_redemptions (promotion_id, customer_phone)
  WHERE customer_phone IS NOT NULL;

CREATE OR REPLACE FUNCTION public.redeem_queue_promotion_code(
  p_promotion_id uuid,
  p_queue_entry_id uuid,
  p_promo_code text,
  p_customer_phone text,
  p_discount_percentage numeric,
  p_original_price numeric,
  p_discount_amount numeric,
  p_final_price numeric
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  promotion_row public.promotions%ROWTYPE;
  redeemed_count integer;
  normalized_phone text;
  expected_discount numeric(10, 2);
BEGIN
  SELECT *
  INTO promotion_row
  FROM public.promotions
  WHERE id = p_promotion_id
  FOR UPDATE;

  IF NOT FOUND OR promotion_row.is_deleted OR upper(btrim(promotion_row.promo_code)) <> upper(btrim(p_promo_code)) THEN
    RAISE EXCEPTION 'Invalid promo code.';
  END IF;
  IF NOT promotion_row.is_active THEN
    RAISE EXCEPTION 'This promotion is currently inactive.';
  END IF;
  IF promotion_row.start_date > now() THEN
    RAISE EXCEPTION 'This promotion is not yet available.';
  END IF;
  IF promotion_row.end_date < now() THEN
    RAISE EXCEPTION 'This promotion has expired.';
  END IF;

  SELECT count(*)::integer
  INTO redeemed_count
  FROM public.promotion_code_redemptions
  WHERE promotion_id = p_promotion_id;

  IF promotion_row.usage_limit IS NOT NULL
    AND GREATEST(COALESCE(promotion_row.redemption_count, 0), redeemed_count) >= promotion_row.usage_limit THEN
    RAISE EXCEPTION 'This promotion has reached its redemption limit.';
  END IF;

  normalized_phone := nullif(regexp_replace(COALESCE(p_customer_phone, ''), '\D', '', 'g'), '');
  IF promotion_row.one_per_customer THEN
    IF normalized_phone IS NULL THEN
      RAISE EXCEPTION 'A mobile number is required for this one-per-customer promotion.';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.promotion_code_redemptions
      WHERE promotion_id = p_promotion_id AND customer_phone = normalized_phone
    ) THEN
      RAISE EXCEPTION 'This promotion has already been used with this mobile number.';
    END IF;
  END IF;

  expected_discount := LEAST(
    p_original_price,
    round(LEAST(
      CASE
        WHEN promotion_row.discount_type IN ('percentage', 'percent')
          THEN p_original_price * promotion_row.discount_value / 100
        ELSE promotion_row.discount_value
      END,
      COALESCE(promotion_row.maximum_discount, p_original_price)
    ), 2)
  );
  IF p_original_price < 0 OR p_discount_amount <> expected_discount
    OR p_final_price <> p_original_price - expected_discount THEN
    RAISE EXCEPTION 'Promotion price calculation did not match the active promotion.';
  END IF;

  INSERT INTO public.promotion_code_redemptions (
    promotion_id, queue_entry_id, promo_code, customer_phone, discount_percentage,
    original_price, discount_amount, final_price
  )
  VALUES (
    p_promotion_id, p_queue_entry_id, upper(btrim(p_promo_code)), normalized_phone,
    p_discount_percentage, p_original_price, expected_discount, p_final_price
  );

  UPDATE public.promotions
  SET redemption_count = COALESCE(redemption_count, 0) + 1
  WHERE id = p_promotion_id;
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_queue_promotion_code(
  uuid, uuid, text, text, numeric, numeric, numeric, numeric
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.redeem_queue_promotion_code(
  uuid, uuid, text, text, numeric, numeric, numeric, numeric
) TO service_role;
