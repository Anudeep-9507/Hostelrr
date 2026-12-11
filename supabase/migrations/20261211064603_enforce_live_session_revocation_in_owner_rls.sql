-- Make Auth session revocation effective immediately for owner tenant RLS.
-- Supabase access-token JWTs can remain unexpired after their refresh session is
-- revoked. Requiring the JWT session_id to still exist in auth.sessions closes
-- that window for every policy that uses user_owns_hostel().
CREATE OR REPLACE FUNCTION public.user_owns_hostel(p_hostel_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.hostels h
    JOIN auth.users u ON u.id = h.user_id
    JOIN auth.sessions s ON s.user_id = u.id
    WHERE h.id = p_hostel_id
      AND h.user_id = auth.uid()
      AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND s.id = NULLIF(auth.jwt() ->> 'session_id', '')::uuid
  );
$function$;
