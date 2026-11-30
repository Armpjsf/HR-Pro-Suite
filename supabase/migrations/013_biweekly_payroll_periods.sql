-- Support biweekly payroll periods (YYYY-MM-1 for days 1-15, YYYY-MM-2 for days 16-end)
-- alongside full-month periods (YYYY-MM).
BEGIN;

CREATE OR REPLACE FUNCTION payroll_period_bounds(p_period text)
RETURNS TABLE(period_start date, period_end date)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_period ~ '^\d{4}-(0[1-9]|1[0-2])-1$' THEN
    RETURN QUERY SELECT
      (left(p_period, 7) || '-01')::date,
      (left(p_period, 7) || '-15')::date;
    RETURN;
  ELSIF p_period ~ '^\d{4}-(0[1-9]|1[0-2])-2$' THEN
    RETURN QUERY SELECT
      (left(p_period, 7) || '-16')::date,
      (((left(p_period, 7) || '-01')::date) + interval '1 month - 1 day')::date;
    RETURN;
  ELSIF p_period ~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RETURN QUERY SELECT
      (p_period || '-01')::date,
      (((p_period || '-01')::date) + interval '1 month - 1 day')::date;
    RETURN;
  END IF;

  RAISE EXCEPTION 'Invalid payroll period: %', p_period;
END $$;

CREATE OR REPLACE FUNCTION save_payroll_draft(p_row jsonb, p_overwrite boolean default false)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  old payroll_slips;
  incoming payroll_slips;
BEGIN
  incoming := jsonb_populate_record(null::payroll_slips, p_row);
  IF incoming.period !~ '^\d{4}-(0[1-9]|1[0-2])(-[12])?$' OR incoming.employee_id IS NULL THEN
    RAISE EXCEPTION 'Invalid payroll period/employee';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('payroll:' || incoming.employee_id || ':' || incoming.period, 0));
  SELECT * INTO old FROM payroll_slips WHERE employee_id = incoming.employee_id AND period = incoming.period FOR UPDATE;
  IF FOUND THEN
    IF old.status <> 'draft' OR NOT p_overwrite THEN RETURN 'skipped'; END IF;
    IF old.calculation_version <> 2 AND (old.bonus <> 0 OR incoming.reimbursements <> 0) THEN
      RAISE EXCEPTION 'Legacy payroll requires reconciliation';
    END IF;
    IF coalesce(incoming.driving_pay, 0) <> old.driving_pay THEN
      RAISE EXCEPTION 'TMS income changed; reload and recalculate';
    END IF;
    UPDATE payroll_slips
    SET base_salary = incoming.base_salary,
        ot_pay = incoming.ot_pay,
        bonus = incoming.bonus,
        driving_pay = old.driving_pay,
        recalculation_required = coalesce(incoming.recalculation_required, old.recalculation_required),
        reimbursements = incoming.reimbursements,
        tax = incoming.tax,
        sso = incoming.sso,
        deduction = incoming.deduction,
        net = incoming.net,
        calculation_version = 2
    WHERE id = old.id;
    RETURN 'updated';
  END IF;
  IF coalesce(incoming.driving_pay, 0) <> 0 THEN
    RAISE EXCEPTION 'TMS income must be posted through import';
  END IF;
  INSERT INTO payroll_slips(employee_id, period, base_salary, ot_pay, bonus, reimbursements, tax, sso, deduction, net, status, calculation_version)
  VALUES(incoming.employee_id, incoming.period, incoming.base_salary, incoming.ot_pay, incoming.bonus,
    incoming.reimbursements, incoming.tax, incoming.sso, incoming.deduction, incoming.net, 'draft', 2);
  RETURN 'created';
END $$;

CREATE OR REPLACE FUNCTION confirm_payroll_payment(p_period text default null, p_slip_id bigint default null)
RETURNS setof payroll_slips
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  s payroll_slips;
  period_start date;
  period_end date;
  approved_ot numeric;
  approved_expenses numeric;
BEGIN
  IF p_slip_id IS NULL AND (p_period IS NULL OR p_period !~ '^\d{4}-(0[1-9]|1[0-2])(-[12])?$') THEN
    RAISE EXCEPTION 'Invalid payment target';
  END IF;
  LOCK TABLE ot_records, expense_claims IN SHARE ROW EXCLUSIVE MODE;
  -- Lock every selected row before checking the batch. Any invalid row aborts all.
  PERFORM 1 FROM payroll_slips
  WHERE (p_slip_id IS NOT NULL AND id = p_slip_id)
     OR (p_slip_id IS NULL AND period = p_period)
  ORDER BY id FOR UPDATE;
  IF EXISTS(
    SELECT 1 FROM payroll_slips
    WHERE ((p_slip_id IS NOT NULL AND id = p_slip_id)
        OR (p_slip_id IS NULL AND period = p_period))
      AND status <> 'paid'
      AND (status <> 'draft' OR calculation_version <> 2)
  ) THEN
    RAISE EXCEPTION 'Reconcile legacy payroll before confirming payment';
  END IF;
  FOR s IN
    SELECT * FROM payroll_slips
    WHERE ((p_slip_id IS NOT NULL AND id = p_slip_id)
        OR (p_slip_id IS NULL AND period = p_period))
      AND status = 'draft'
    ORDER BY id
  LOOP
    SELECT b.period_start, b.period_end INTO period_start, period_end
    FROM payroll_period_bounds(s.period) b;
    SELECT coalesce(sum(amount), 0) INTO approved_ot
    FROM ot_records
    WHERE employee_id = s.employee_id AND status = 'approved' AND ot_date BETWEEN period_start AND period_end;
    SELECT coalesce(sum(amount), 0) INTO approved_expenses
    FROM expense_claims
    WHERE employee_id = s.employee_id AND status = 'approved' AND claim_date BETWEEN period_start AND period_end;
    IF approved_ot <> s.ot_pay OR approved_expenses <> s.reimbursements THEN
      RAISE EXCEPTION 'ยอด OT หรือค่าใช้จ่ายเปลี่ยนหลังคำนวณ กรุณาคำนวณสลิปใหม่ก่อนยืนยันจ่าย';
    END IF;
    UPDATE payroll_slips SET status = 'paid', paid_at = now() WHERE id = s.id RETURNING * INTO s;
    UPDATE ot_records SET status = 'paid' WHERE employee_id = s.employee_id AND status = 'approved' AND ot_date BETWEEN period_start AND period_end;
    UPDATE expense_claims SET status = 'paid' WHERE employee_id = s.employee_id AND status = 'approved' AND claim_date BETWEEN period_start AND period_end;
    RETURN NEXT s;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION protect_closed_payroll_inputs()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  source_date text;
BEGIN
  IF tg_op IN ('UPDATE', 'DELETE') AND old.status = 'paid' THEN
    RAISE EXCEPTION 'รายการนี้อยู่ในงวดที่จ่ายแล้ว กรุณาใช้ขั้นตอนปรับปรุงย้อนหลัง';
  END IF;
  IF tg_op = 'DELETE' THEN RETURN old; END IF;
  source_date := coalesce(to_jsonb(new)->>'ot_date', to_jsonb(new)->>'claim_date');
  IF new.status = 'approved'
     AND source_date ~ '^\d{4}-\d{2}-\d{2}'
     AND EXISTS(
       SELECT 1
       FROM payroll_slips p,
            LATERAL payroll_period_bounds(p.period) b
       WHERE p.employee_id = new.employee_id
         AND p.status = 'paid'
         AND p.period ~ '^\d{4}-(0[1-9]|1[0-2])(-[12])?$'
         AND left(source_date, 10)::date BETWEEN b.period_start AND b.period_end
     ) THEN
    RAISE EXCEPTION 'งวดนี้จ่ายแล้ว ไม่สามารถเพิ่มรายการอนุมัติย้อนหลังได้';
  END IF;
  RETURN new;
END $$;

CREATE OR REPLACE FUNCTION review_leave_request(p_id bigint, p_action text, p_reviewer text)
RETURNS leave_requests
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  r leave_requests;
  b employee_leave_balances;
  t leave_types;
  legacy_col text;
BEGIN
  SELECT * INTO r FROM leave_requests WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบใบลา'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('leave:' || r.employee_id, 0));
  SELECT * INTO r FROM leave_requests WHERE id = p_id FOR UPDATE;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'ใบลานี้ดำเนินการไปแล้ว'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('approve', 'reject') THEN RAISE EXCEPTION 'การดำเนินการไม่ถูกต้อง'; END IF;
  IF p_action = 'approve' THEN
    IF r.work_dates IS NULL THEN RAISE EXCEPTION 'ใบลาเดิมยังไม่มีรายการวันทำงาน กรุณาตรวจและจัดสรรก่อนอนุมัติ'; END IF;
    SELECT * INTO t FROM leave_types WHERE code = r.leave_type;
    IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบประเภทการลา'; END IF;
    IF NOT t.paid AND EXISTS(
      SELECT 1
      FROM payroll_slips p,
           LATERAL payroll_period_bounds(p.period) bnd
      WHERE p.employee_id = r.employee_id
        AND p.status = 'paid'
        AND p.period ~ '^\d{4}-(0[1-9]|1[0-2])(-[12])?$'
        AND EXISTS(SELECT 1 FROM unnest(r.work_dates) d WHERE d BETWEEN bnd.period_start AND bnd.period_end)
    ) THEN
      RAISE EXCEPTION 'ใบลามีผลต่อเงินเดือนในงวดที่จ่ายแล้ว กรุณาใช้ขั้นตอนปรับปรุงย้อนหลัง';
    END IF;
    IF t.deduct_balance THEN
      SELECT * INTO b FROM employee_leave_balances WHERE employee_id = r.employee_id AND leave_type = r.leave_type AND year = extract(year FROM r.start_date)::integer FOR UPDATE;
      IF NOT FOUND OR b.used_days + r.days > b.total_days THEN RAISE EXCEPTION 'สิทธิ์ลาคงเหลือไม่พอ กรุณาตรวจโควตา'; END IF;
      UPDATE employee_leave_balances SET used_days = used_days + r.days, updated_at = now() WHERE id = b.id;
      legacy_col := CASE r.leave_type WHEN 'annual' THEN 'leave_annual_used' WHEN 'sick' THEN 'leave_sick_used' WHEN 'personal' THEN 'leave_personal_used' END;
      IF legacy_col IS NOT NULL THEN
        EXECUTE format('update employee_records set %I=coalesce(%I,0)+$1,updated_at=now() where employee_id=$2', legacy_col, legacy_col) USING r.days, r.employee_id;
      END IF;
    END IF;
    -- A half day is not a full-day absence; retain its session on leave_requests.
    IF r.session = 'full' THEN
      INSERT INTO time_records(employee_id, work_date, status, note, leave_request_id)
      SELECT r.employee_id, d, 'leave', 'ลา (' || r.leave_type || ')', r.id FROM unnest(r.work_dates) d
      ON CONFLICT(employee_id, work_date) DO NOTHING;
    END IF;
  END IF;
  UPDATE leave_requests
  SET status = CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END,
      approved_by = p_reviewer,
      approved_at = now(),
      manager_status = CASE WHEN manager_status = 'pending' THEN CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END ELSE manager_status END,
      manager_approved_by = CASE WHEN manager_status = 'pending' THEN p_reviewer || ' (HR)' ELSE manager_approved_by END,
      manager_approved_at = CASE WHEN manager_status = 'pending' THEN now() ELSE manager_approved_at END
  WHERE id = p_id
  RETURNING * INTO r;
  RETURN r;
END $$;

REVOKE ALL ON FUNCTION payroll_period_bounds(text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION save_payroll_draft(jsonb, boolean) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION confirm_payroll_payment(text, bigint) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION review_leave_request(bigint, text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION payroll_period_bounds(text) TO service_role;
GRANT EXECUTE ON FUNCTION save_payroll_draft(jsonb, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION confirm_payroll_payment(text, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION review_leave_request(bigint, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
