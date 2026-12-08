-- Owners may rename and remove seeded defaults, but cannot change which
-- categories are marked as defaults. Existing expense references still block deletion.
CREATE OR REPLACE FUNCTION public.protect_default_expense_category()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.is_default IS DISTINCT FROM OLD.is_default THEN
    RAISE EXCEPTION 'Expense category default status cannot be changed';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS hostel_expense_categories_update ON public.hostel_expense_categories;
CREATE POLICY hostel_expense_categories_update ON public.hostel_expense_categories
  FOR UPDATE TO authenticated
  USING (public.user_owns_hostel(hostel_id))
  WITH CHECK (public.user_owns_hostel(hostel_id));

DROP POLICY IF EXISTS hostel_expense_categories_delete ON public.hostel_expense_categories;
CREATE POLICY hostel_expense_categories_delete ON public.hostel_expense_categories
  FOR DELETE TO authenticated
  USING (public.user_owns_hostel(hostel_id));
