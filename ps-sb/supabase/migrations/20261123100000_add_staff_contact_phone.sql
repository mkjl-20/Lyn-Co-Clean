ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS contact_phone text;
