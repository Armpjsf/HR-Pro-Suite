/**
 * เครื่องคำนวณเงินเดือนไทย — ประกันสังคม + ภาษีเงินได้บุคคลธรรมดา (หัก ณ ที่จ่าย)
 * เป็นการประมาณการตามหลักเกณฑ์มาตรฐาน ใช้เป็นค่าตั้งต้น HR ปรับได้
 */

const THAI_MONTHS_FULL = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

// Use the slip period, never today's date when recalculating historical payroll.
export function ssoWageCap(period = new Date().toISOString().slice(0, 7)) {
  const year = Number(String(period).slice(0, 4));
  return year >= 2032 ? 23000 : year >= 2029 ? 20000 : year >= 2026 ? 17500 : 15000;
}

export function isValidPeriod(period) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(period || ''));
}

export function isValidPayrollPeriod(period) {
  return /^\d{4}-(0[1-9]|1[0-2])(-[12])?$/.test(String(period || ''));
}

export function parsePayrollPeriod(period) {
  const raw = String(period || '');
  if (!isValidPayrollPeriod(raw)) return null;
  const month = raw.slice(0, 7);
  const year = Number(month.slice(0, 4));
  const monthNum = Number(month.slice(5, 7));
  const yearBE = year + 543;
  const lastDay = String(new Date(year, monthNum, 0).getDate()).padStart(2, '0');
  const half = raw.endsWith('-1') ? 1 : raw.endsWith('-2') ? 2 : null;
  const periodStart = half === 2 ? `${month}-16` : `${month}-01`;
  const periodEnd = half === 1 ? `${month}-15` : `${month}-${lastDay}`;
  return {
    period: raw,
    month,
    year,
    monthNum,
    yearBE,
    half,
    isBiweekly: half !== null,
    periodStart,
    periodEnd,
  };
}

export function formatPayrollPeriodLabel(period) {
  const parsed = parsePayrollPeriod(period);
  if (!parsed) return String(period || '-');
  const monthName = THAI_MONTHS_FULL[parsed.monthNum - 1] || '';
  const base = `${monthName} ${parsed.yearBE}`.trim();
  if (parsed.half === 1) return `${base} (งวด 1: 1–15)`;
  if (parsed.half === 2) return `${base} (งวด 2: 16–สิ้นเดือน)`;
  return base;
}

export function calcSso(monthlySalary, period, options = {}) {
  const monthlyCapSso = Math.round(ssoWageCap(period) * 0.05);
  const remainingCap = Math.max(0, monthlyCapSso - Math.max(0, Number(options?.priorMonthSso) || 0));
  const rawSso = Math.round(Math.max(Number(monthlySalary) || 0, 0) * 0.05);
  return Math.min(rawSso, remainingCap);
}

// ขั้นบันไดภาษีเงินได้บุคคลธรรมดา (ต่อปี)
const TAX_BRACKETS = [
  { upTo: 150000, rate: 0 },
  { upTo: 300000, rate: 0.05 },
  { upTo: 500000, rate: 0.10 },
  { upTo: 750000, rate: 0.15 },
  { upTo: 1000000, rate: 0.20 },
  { upTo: 2000000, rate: 0.25 },
  { upTo: 5000000, rate: 0.30 },
  { upTo: Infinity, rate: 0.35 },
];

export function progressiveTax(netIncome) {
  let tax = 0;
  let lower = 0;
  for (const b of TAX_BRACKETS) {
    if (netIncome > b.upTo) {
      tax += (b.upTo - lower) * b.rate;
      lower = b.upTo;
    } else {
      tax += (netIncome - lower) * b.rate;
      break;
    }
  }
  return Math.max(0, tax);
}

// รายการลดหย่อนแบบมีป้ายกำกับ (ใช้แสดงในสลิป/50ทวิ)
export function deductionBreakdown(annualIncome, ssoAnnual, a = {}) {
  const items = [
    { label: 'ค่าใช้จ่าย', amount: Math.min(annualIncome * 0.5, 100000) },
    { label: 'ค่าลดหย่อนส่วนตัวของผู้มีเงินได้', amount: 60000 },
  ];
  if (a.spouse) items.push({ label: 'ค่าลดหย่อนคู่สมรส', amount: 60000 });
  const children = Number(a.children) || 0;
  if (children) items.push({ label: `ค่าลดหย่อนบุตร (${children} คน)`, amount: children * 30000 });
  const parents = Number(a.parents) || 0;
  if (parents) items.push({ label: `ค่าเลี้ยงดูบิดามารดา (${parents} คน)`, amount: parents * 30000 });
  const life = Math.min(Number(a.life_insurance) || 0, 100000);
  if (life) items.push({ label: 'เบี้ยประกันชีวิต', amount: life });
  const health = Math.min(Number(a.health_insurance) || 0, 25000);
  if (health) items.push({ label: 'เบี้ยประกันสุขภาพ', amount: health });
  const pvd = Math.min(Number(a.provident_fund) || 0, 500000);
  if (pvd) items.push({ label: 'กองทุนสำรองเลี้ยงชีพ', amount: pvd });
  const mortgage = Math.min(Number(a.mortgage) || 0, 100000);
  if (mortgage) items.push({ label: 'ดอกเบี้ยกู้ซื้อบ้าน', amount: mortgage });
  const sso = Math.max(0, Number(ssoAnnual) || 0);
  if (sso) items.push({ label: 'เงินสะสมกองทุนประกันสังคม', amount: sso });
  const donation = Math.min(Number(a.donation) || 0, annualIncome * 0.1);
  if (donation) items.push({ label: 'เงินบริจาค', amount: donation });
  return items;
}

// รวมค่าลดหย่อนรายปี จากแบบ ลย.01 + ค่าใช้จ่าย/ส่วนตัว/ปกส.
export function annualDeductions(annualIncome, ssoAnnual, a = {}) {
  const expense = Math.min(annualIncome * 0.5, 100000); // ค่าใช้จ่าย 50% สูงสุด 100,000
  const personal = 60000;                                // ลดหย่อนส่วนตัว
  const spouse = a.spouse ? 60000 : 0;
  const children = (Number(a.children) || 0) * 30000;
  const parents = (Number(a.parents) || 0) * 30000;
  const life = Math.min(Number(a.life_insurance) || 0, 100000);
  const health = Math.min(Number(a.health_insurance) || 0, 25000);
  const pvd = Math.min(Number(a.provident_fund) || 0, 500000);
  const mortgage = Math.min(Number(a.mortgage) || 0, 100000);
  const sso = Math.max(0, Number(ssoAnnual) || 0);
  const donation = Math.min(Number(a.donation) || 0, annualIncome * 0.1);
  return expense + personal + spouse + children + parents + life + health + pvd + mortgage + sso + donation;
}

/**
 * คำนวณภาษีหัก ณ ที่จ่ายรายงวด (ประมาณการ)
 * @param {object} p { monthlySalary, otMonthly, bonusMonthly, ssoMonthly, allowances, periodsPerYear }
 */
export function calcMonthlyTax({ monthlySalary = 0, otMonthly = 0, bonusMonthly = 0, ssoMonthly = 0, allowances = {}, periodsPerYear = 12 }) {
  const factor = Number(periodsPerYear) > 0 ? Number(periodsPerYear) : 12;
  const annualIncome = Number(monthlySalary) * factor + Number(otMonthly) + Number(bonusMonthly);
  const ssoAnnual = Number(ssoMonthly) * factor;
  const deductions = annualDeductions(annualIncome, ssoAnnual, allowances);
  const netIncome = Math.max(0, annualIncome - deductions);
  const annualTax = progressiveTax(netIncome);
  return Math.round(annualTax / factor);
}

/**
 * คำนวณสลิปทั้งใบจากเงินเดือนฐาน + OT + โบนัส + เงินเบิกจ่าย + ลดหย่อน
 * หมายเหตุ: reimbursements (เงินเบิกจ่าย เช่น ค่าน้ำมัน/ทางด่วน) จะไม่ถูกนำไปคำนวณภาษีและ ปกส.
 * แยกเก็บใน reimbursements และรวมเข้ายอดรับสุทธิเท่านั้น
 */
export function computeSlip({ monthlySalary = 0, otMonthly = 0, bonusMonthly = 0, drivingPay = 0, reimbursements = 0, otherDeduction = 0, allowances = {}, ssoCustom = null, period, priorMonthSso = 0 }) {
  const parsed = parsePayrollPeriod(period);
  const isBiweekly = Boolean(parsed?.isBiweekly);
  const periodsPerYear = isBiweekly ? 24 : 12;
  const monthlyCapSso = Math.round(ssoWageCap(period) * 0.05);
  const remainingSsoCap = Math.max(0, monthlyCapSso - Math.max(0, Number(priorMonthSso) || 0));

  let sso;
  if (ssoCustom !== null) {
    if (!isBiweekly) {
      sso = Number(ssoCustom);
    } else {
      sso = Number(ssoCustom) === 0 ? 0 : Math.min(Math.round(Number(ssoCustom) / 2), remainingSsoCap);
    }
  } else {
    sso = calcSso(monthlySalary, period, { priorMonthSso });
  }

  const tax = calcMonthlyTax({ monthlySalary, otMonthly, bonusMonthly: Number(bonusMonthly) + Number(drivingPay), ssoMonthly: sso, allowances, periodsPerYear });
  const base = Number(monthlySalary) || 0;
  const ot = Number(otMonthly) || 0;
  const bonus = Number(bonusMonthly) || 0;
  const reimbursement = Number(reimbursements) || 0;
  const other = Number(otherDeduction) || 0;
  const net = base + ot + bonus + Number(drivingPay) + reimbursement - tax - sso - other;
  return { base_salary: base, ot_pay: ot, bonus, driving_pay: Number(drivingPay), reimbursements: reimbursement, tax, sso, deduction: other, net };
}

export function isFinalPayroll(status) {
  // Legacy notified slips must be reconciled before any further edits.
  return status === 'paid' || status === 'notified';
}

export function preparePayrollDraft(input) {
  if (!input.employee_id || !isValidPayrollPeriod(input.period)) throw new Error('กรุณาระบุพนักงานและงวด YYYY-MM (หรือ YYYY-MM-1 / YYYY-MM-2) ให้ถูกต้อง');
  const row = { employee_id: input.employee_id, period: input.period, status: 'draft', calculation_version: 2 };
  for (const key of ['base_salary', 'ot_pay', 'bonus', 'driving_pay', 'reimbursements', 'tax', 'sso', 'deduction']) {
    const value = Number(input[key] ?? 0);
    if (!Number.isFinite(value) || value < 0) throw new Error('ยอดเงินต้องเป็นตัวเลขตั้งแต่ศูนย์ขึ้นไป');
    row[key] = value;
  }
  row.net = row.base_salary + row.ot_pay + row.bonus + row.driving_pay + row.reimbursements - row.tax - row.sso - row.deduction;
  if (row.net < 0) throw new Error('ยอดรับสุทธิติดลบ กรุณาตรวจรายการหัก');
  return row;
}
