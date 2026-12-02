CREATE OR REPLACE FUNCTION public.hostel_upi_accounts_valid(p_accounts jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $function$
  SELECT CASE
    WHEN jsonb_typeof(p_accounts) IS DISTINCT FROM 'array' THEN false
    ELSE (
      SELECT
        COALESCE(bool_and(
          jsonb_typeof(value) = 'object'
          AND jsonb_typeof(value->'upiId') = 'string'
          AND length(split_part(btrim(value->>'upiId'), '@', 1)) BETWEEN 2 AND 256
          AND length(split_part(btrim(value->>'upiId'), '@', 2)) BETWEEN 2 AND 64
          AND btrim(value->>'upiId') ~ '^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$'
          AND (
            value->'displayName' IS NULL
            OR value->'displayName' = 'null'::jsonb
            OR (
              jsonb_typeof(value->'displayName') = 'string'
              AND length(value->>'displayName') <= 60
              AND value->>'displayName' !~ '[[:cntrl:]]'
            )
          )
          AND jsonb_typeof(value->'isPrimary') = 'boolean'
        ), true)
        AND count(*) = count(DISTINCT lower(btrim(value->>'upiId')))
        AND (count(*) = 0 OR count(*) FILTER (WHERE value->'isPrimary' = 'true'::jsonb) = 1)
      FROM jsonb_array_elements(p_accounts) AS entry(value)
    )
  END;
$function$;
