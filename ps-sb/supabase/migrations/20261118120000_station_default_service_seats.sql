ALTER TABLE public.stations
  ADD COLUMN IF NOT EXISTS default_customer_service_seat_id uuid
  REFERENCES public.customer_service_seats(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS stations_default_customer_service_seat_id_unique
  ON public.stations (default_customer_service_seat_id)
  WHERE default_customer_service_seat_id IS NOT NULL;
