-- One shift per employee per day. Duplicates previously made the clock-in lookup
-- (maybeSingle) error out silently and fall back to the default start time.
-- Additive & idempotent: keeps the most recent row (highest id) of each duplicate set.

BEGIN;

DELETE FROM public.shifts s
USING public.shifts newer
WHERE s.employee_id = newer.employee_id
  AND s.shift_date = newer.shift_date
  AND s.id < newer.id;

CREATE UNIQUE INDEX IF NOT EXISTS uq_shifts_employee_date
  ON public.shifts (employee_id, shift_date);

COMMIT;
