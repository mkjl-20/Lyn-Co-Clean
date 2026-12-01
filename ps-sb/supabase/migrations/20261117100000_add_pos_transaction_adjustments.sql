CREATE TABLE IF NOT EXISTS public.pos_transaction_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES public.pos_transactions(id) ON DELETE CASCADE,
  adjustment_type text NOT NULL CHECK (adjustment_type IN ('refund', 'void')),
  amount numeric(10, 2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);

ALTER TABLE public.pos_transaction_adjustments
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS pos_transaction_adjustments_transaction_created_idx
  ON public.pos_transaction_adjustments (transaction_id, created_at DESC);

ALTER TABLE public.pos_transaction_adjustments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pos_transaction_adjustments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.pos_transaction_adjustments TO service_role;

CREATE OR REPLACE FUNCTION public.request_lynq_pos_adjustment(
  p_transaction_id uuid,
  p_adjustment_type text,
  p_amount numeric,
  p_reason text,
  p_requested_by uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  transaction_row public.pos_transactions%ROWTYPE;
  adjustment_row public.pos_transaction_adjustments%ROWTYPE;
  refunded_amount numeric(10, 2);
BEGIN
  IF p_adjustment_type IS NULL OR p_adjustment_type NOT IN ('refund', 'void')
    OR p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2)
    OR p_requested_by IS NULL
    OR nullif(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Choose a valid refund or void amount and provide a reason.';
  END IF;

  SELECT *
  INTO transaction_row
  FROM public.pos_transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND OR transaction_row.status IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'Only paid transactions can be adjusted.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.pos_transaction_adjustments
    WHERE transaction_id = p_transaction_id AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'This transaction already has an adjustment awaiting review.';
  END IF;

  SELECT COALESCE(sum(amount), 0)
  INTO refunded_amount
  FROM public.pos_transaction_adjustments
  WHERE transaction_id = p_transaction_id
    AND adjustment_type = 'refund'
    AND status = 'approved';

  IF p_adjustment_type = 'refund' THEN
    IF p_amount > transaction_row.total_amount - refunded_amount THEN
      RAISE EXCEPTION 'The refund amount exceeds the remaining transaction balance.';
    END IF;
  ELSIF p_amount <> transaction_row.total_amount OR refunded_amount > 0
    OR EXISTS (
      SELECT 1
      FROM public.pos_transaction_adjustments
      WHERE transaction_id = p_transaction_id
        AND adjustment_type = 'void'
        AND status = 'approved'
    ) THEN
    RAISE EXCEPTION 'A void must cover the full transaction and cannot follow an approved refund.';
  END IF;

  INSERT INTO public.pos_transaction_adjustments (
    transaction_id, adjustment_type, amount, reason, requested_by
  )
  VALUES (
    p_transaction_id, p_adjustment_type, round(p_amount, 2), btrim(p_reason), p_requested_by
  )
  RETURNING * INTO adjustment_row;

  RETURN to_jsonb(adjustment_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.review_lynq_pos_adjustment(
  p_adjustment_id uuid,
  p_decision text,
  p_reviewed_by uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  adjustment_transaction_id uuid;
  transaction_row public.pos_transactions%ROWTYPE;
  adjustment_row public.pos_transaction_adjustments%ROWTYPE;
  refunded_amount numeric(10, 2);
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject') OR p_reviewed_by IS NULL THEN
    RAISE EXCEPTION 'Choose approve or reject for this adjustment.';
  END IF;

  SELECT transaction_id
  INTO adjustment_transaction_id
  FROM public.pos_transaction_adjustments
  WHERE id = p_adjustment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Adjustment not found.';
  END IF;

  SELECT *
  INTO transaction_row
  FROM public.pos_transactions
  WHERE id = adjustment_transaction_id
  FOR UPDATE;

  SELECT *
  INTO adjustment_row
  FROM public.pos_transaction_adjustments
  WHERE id = p_adjustment_id
  FOR UPDATE;

  IF adjustment_row.status <> 'pending' THEN
    RAISE EXCEPTION 'This adjustment has already been reviewed.';
  END IF;
  IF adjustment_row.requested_by = p_reviewed_by THEN
    RAISE EXCEPTION 'A different administrator must review this adjustment.';
  END IF;

  IF p_decision = 'reject' THEN
    UPDATE public.pos_transaction_adjustments
    SET status = 'rejected', reviewed_by = p_reviewed_by, reviewed_at = now()
    WHERE id = p_adjustment_id
    RETURNING * INTO adjustment_row;
    RETURN to_jsonb(adjustment_row);
  END IF;

  IF transaction_row.status IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'Only paid transactions can be adjusted.';
  END IF;

  SELECT COALESCE(sum(amount), 0)
  INTO refunded_amount
  FROM public.pos_transaction_adjustments
  WHERE transaction_id = adjustment_transaction_id
    AND adjustment_type = 'refund'
    AND status = 'approved';

  IF adjustment_row.adjustment_type = 'refund' THEN
    IF adjustment_row.amount > transaction_row.total_amount - refunded_amount THEN
      RAISE EXCEPTION 'The refund amount exceeds the remaining transaction balance.';
    END IF;
  ELSIF adjustment_row.amount <> transaction_row.total_amount OR refunded_amount > 0
    OR EXISTS (
      SELECT 1
      FROM public.pos_transaction_adjustments
      WHERE transaction_id = adjustment_transaction_id
        AND adjustment_type = 'void'
        AND status = 'approved'
    ) THEN
    RAISE EXCEPTION 'A void must cover the full transaction and cannot follow an approved refund.';
  END IF;

  UPDATE public.pos_transaction_adjustments
  SET status = 'approved', reviewed_by = p_reviewed_by, reviewed_at = now()
  WHERE id = p_adjustment_id
  RETURNING * INTO adjustment_row;

  RETURN to_jsonb(adjustment_row);
END;
$$;

REVOKE ALL ON FUNCTION public.request_lynq_pos_adjustment(uuid, text, numeric, text, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_lynq_pos_adjustment(uuid, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_lynq_pos_adjustment(uuid, text, numeric, text, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.review_lynq_pos_adjustment(uuid, text, uuid)
  TO service_role;
