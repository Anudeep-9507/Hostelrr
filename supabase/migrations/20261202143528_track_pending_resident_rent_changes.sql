ALTER TABLE public.residents
  ADD COLUMN IF NOT EXISTS rent_change_previous_amount INTEGER,
  ADD COLUMN IF NOT EXISTS rent_change_effective_date DATE;
