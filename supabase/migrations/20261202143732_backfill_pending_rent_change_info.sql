WITH local_today AS (
  SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS date_value
), current_cycles AS (
  SELECT DISTINCT ON (pc.resident_id)
    pc.resident_id,
    pc.cycle_start,
    pc.cycle_end,
    pc.total_amount
  FROM public.payment_cycles pc
  CROSS JOIN local_today d
  WHERE pc.cycle_start <= d.date_value
    AND pc.cycle_end >= d.date_value
  ORDER BY pc.resident_id, pc.cycle_start DESC
), next_cycles AS (
  SELECT DISTINCT ON (pc.resident_id)
    pc.resident_id,
    pc.cycle_start,
    pc.total_amount
  FROM public.payment_cycles pc
  CROSS JOIN local_today d
  WHERE pc.cycle_start > d.date_value
    AND pc.status = 'pending'
    AND pc.paid_amount = 0
  ORDER BY pc.resident_id, pc.cycle_start ASC
)
UPDATE public.residents r
SET rent_change_previous_amount = current_cycle.total_amount,
    rent_change_effective_date = next_cycle.cycle_start
FROM current_cycles current_cycle
JOIN next_cycles next_cycle ON next_cycle.resident_id = current_cycle.resident_id
WHERE r.id = current_cycle.resident_id
  AND r.status = 'active'
  AND r.monthly_rent <> current_cycle.total_amount
  AND next_cycle.total_amount = r.monthly_rent
  AND NOT (r.join_date BETWEEN current_cycle.cycle_start AND current_cycle.cycle_end)
  AND r.rent_change_effective_date IS NULL;
