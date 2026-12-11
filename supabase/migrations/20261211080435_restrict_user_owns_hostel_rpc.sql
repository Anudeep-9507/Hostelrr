REVOKE ALL ON FUNCTION public.user_owns_hostel(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_owns_hostel(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.user_owns_hostel(uuid) TO authenticated;
