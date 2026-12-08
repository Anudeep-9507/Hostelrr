CREATE TABLE public.hostel_expense_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hostel_id UUID NOT NULL REFERENCES public.hostels(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT hostel_expense_categories_hostel_id_id_unique UNIQUE (hostel_id, id),
  CONSTRAINT hostel_expense_categories_name_unique UNIQUE (hostel_id, name)
);

CREATE TABLE public.hostel_expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hostel_id UUID NOT NULL REFERENCES public.hostels(id) ON DELETE CASCADE,
  category_id UUID NOT NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  expense_date DATE NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT hostel_expenses_category_same_hostel_fk
    FOREIGN KEY (hostel_id, category_id)
    REFERENCES public.hostel_expense_categories(hostel_id, id)
    ON DELETE RESTRICT
);

CREATE INDEX hostel_expense_categories_hostel_idx ON public.hostel_expense_categories(hostel_id);
CREATE INDEX hostel_expenses_hostel_date_idx ON public.hostel_expenses(hostel_id, expense_date DESC);
CREATE INDEX hostel_expenses_category_idx ON public.hostel_expenses(category_id);

CREATE TRIGGER trg_hostel_expenses_updated_at
  BEFORE UPDATE ON public.hostel_expenses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.seed_hostel_expense_categories(p_hostel_id UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.hostel_expense_categories(hostel_id, name, is_default)
  VALUES
    (p_hostel_id, 'Groceries & Food', true),
    (p_hostel_id, 'Electricity', true),
    (p_hostel_id, 'Water', true),
    (p_hostel_id, 'Gas & Fuel', true),
    (p_hostel_id, 'Internet & Wi-Fi', true),
    (p_hostel_id, 'Furniture & Appliances', true),
    (p_hostel_id, 'Repairs & Maintenance', true),
    (p_hostel_id, 'Cleaning & Housekeeping', true),
    (p_hostel_id, 'Staff Salaries', true),
    (p_hostel_id, 'Rent & Property', true),
    (p_hostel_id, 'Transportation', true),
    (p_hostel_id, 'Licenses & Other Fees', true),
    (p_hostel_id, 'Miscellaneous', true)
  ON CONFLICT (hostel_id, name) DO NOTHING;
$$;

CREATE OR REPLACE FUNCTION public.seed_new_hostel_expense_categories()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.seed_hostel_expense_categories(NEW.id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_seed_hostel_expense_categories
  AFTER INSERT ON public.hostels
  FOR EACH ROW EXECUTE FUNCTION public.seed_new_hostel_expense_categories();

SELECT public.seed_hostel_expense_categories(id) FROM public.hostels;

CREATE OR REPLACE FUNCTION public.protect_default_expense_category()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.is_default THEN
    RAISE EXCEPTION 'Default expense categories cannot be changed';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_protect_default_expense_category
  BEFORE UPDATE OR DELETE ON public.hostel_expense_categories
  FOR EACH ROW EXECUTE FUNCTION public.protect_default_expense_category();

ALTER TABLE public.hostel_expense_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hostel_expenses ENABLE ROW LEVEL SECURITY;

CREATE POLICY hostel_expense_categories_select ON public.hostel_expense_categories
  FOR SELECT TO authenticated USING (public.user_owns_hostel(hostel_id));
CREATE POLICY hostel_expense_categories_insert ON public.hostel_expense_categories
  FOR INSERT TO authenticated WITH CHECK (public.user_owns_hostel(hostel_id) AND NOT is_default);
CREATE POLICY hostel_expense_categories_update ON public.hostel_expense_categories
  FOR UPDATE TO authenticated USING (public.user_owns_hostel(hostel_id) AND NOT is_default)
  WITH CHECK (public.user_owns_hostel(hostel_id) AND NOT is_default);
CREATE POLICY hostel_expense_categories_delete ON public.hostel_expense_categories
  FOR DELETE TO authenticated USING (public.user_owns_hostel(hostel_id) AND NOT is_default);

CREATE POLICY hostel_expenses_select ON public.hostel_expenses
  FOR SELECT TO authenticated USING (public.user_owns_hostel(hostel_id));
CREATE POLICY hostel_expenses_insert ON public.hostel_expenses
  FOR INSERT TO authenticated WITH CHECK (public.user_owns_hostel(hostel_id));
CREATE POLICY hostel_expenses_update ON public.hostel_expenses
  FOR UPDATE TO authenticated USING (public.user_owns_hostel(hostel_id))
  WITH CHECK (public.user_owns_hostel(hostel_id));
CREATE POLICY hostel_expenses_delete ON public.hostel_expenses
  FOR DELETE TO authenticated USING (public.user_owns_hostel(hostel_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.hostel_expense_categories TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.hostel_expenses TO authenticated;
REVOKE ALL ON FUNCTION public.seed_hostel_expense_categories(UUID) FROM PUBLIC, anon, authenticated;
