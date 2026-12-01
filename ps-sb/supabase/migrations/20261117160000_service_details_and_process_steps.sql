ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS image_data_url text,
  ADD COLUMN IF NOT EXISTS process_steps jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.services
  ADD CONSTRAINT services_process_steps_array
  CHECK (jsonb_typeof(process_steps) = 'array')
  NOT VALID;
