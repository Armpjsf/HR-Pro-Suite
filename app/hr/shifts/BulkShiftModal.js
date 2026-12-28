'use client';

import { useMemo, useState } from 'react';
import { authHeaders } from '@/components/hr/exportUtils';
import { planDates, validatePlan, buildRequests, findOverwrites, matchesEmploymentGroup } from '@/lib/bulk-shift';

const DOW_SHORT = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const GROUPS = { all: 'ทุกประเภท', daily: 'รายวัน', monthly: 'รายเดือน', contract: 'สัญญาจ้าง', parttime: 'พาร์ตไทม์' };

const thaiDate = (d) => new Date(d).toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
const rowStyle = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' };

export default function BulkShiftModal({ employees, branches, patterns, shiftLabels, activeBranch, onClose, onSaved }) {
  const [branch, setBranch] = useState(activeBranch || 'all');
  const [group, setGroup] = useState('all');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [mode, setMode] = useState('range');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offDays, setOffDays] = useState([0]);
  const [dateInput, setDateInput] = useState('');
  const [dates, setDates] = useState([]);
  const [shiftType, setShiftType] = useState('morning');
  const [patternId, setPatternId] = useState('');
  const [startTime, setStartTime] = useState('08:30');
  const [endTime, setEndTime] = useState('17:30');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((e) => (e.status || 'active') === 'active'
      && (branch === 'all' || String(e.branchId || '') === String(branch))
      && matchesEmploymentGroup(e.employmentType, group)
      && (!q || `${e.employeeId} ${e.name}`.toLowerCase().includes(q)));
  }, [employees, branch, group, search]);

  const nameOf = useMemo(() => new Map(employees.map((e) => [e.employeeId, e.name])), [employees]);
  const allVisiblePicked = visible.length > 0 && visible.every((e) => picked.has(e.employeeId));
  const plan = { mode, from, to, offDays, dates, employeeIds: [...picked], shiftType, startTime, endTime };

  function toggle(id) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleVisible() {
    setPicked((prev) => {
      const next = new Set(prev);
      for (const e of visible) {
        if (allVisiblePicked) next.delete(e.employeeId); else next.add(e.employeeId);
      }
      return next;
    });
  }

  function applyPattern(id) {
    setPatternId(id);
    const p = patterns.find((x) => String(x.id) === String(id));
    if (!p) return;
    setShiftType(p.shift_type);
    if (p.start_time) setStartTime(p.start_time.slice(0, 5));
    if (p.end_time) setEndTime(p.end_time.slice(0, 5));
  }

  function addDate() {
    if (!dateInput) return;
    setDates((prev) => [...new Set([...prev, dateInput])].sort());
    setDateInput('');
  }

  // อ่านกะเดิมทีละวัน เพื่อไม่ให้โดนเพดานจำนวนแถวต่อคำขอจนนับไม่ครบ
  async function check() {
    const problem = validatePlan(plan);
    setError(problem || '');
    if (problem) return;
    setBusy(true);
    try {
      const days = planDates(plan);
      const existing = [];
      for (let i = 0; i < days.length; i += 8) {
        const chunk = await Promise.all(days.slice(i, i + 8).map(async (d) => {
          const res = await fetch(`/api/hr/shifts?dateCol=shift_date&from=${d}&to=${d}&limit=10000`, { headers: authHeaders() });
          if (!res.ok) throw new Error('read failed');
          return (await res.json()).items || [];
        }));
        existing.push(...chunk.flat());
      }
      setPreview({ plan, days, overwrites: findOverwrites(existing, plan.employeeIds, days) });
    } catch {
      setError('อ่านกะเดิมไม่สำเร็จ จึงยังบันทึกไม่ได้ กรุณาลองใหม่');
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError('');
    const requests = buildRequests(preview.plan);
    let done = 0;
    let rows = 0;
    try {
      for (const body of requests) {
        const res = await fetch('/api/hr/shifts/bulk', { method: 'POST', headers: authHeaders(true), body: JSON.stringify(body) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'บันทึกไม่สำเร็จ');
        done += 1;
        rows += data.count || 0;
      }
      onSaved(`จัดกะแล้ว ${rows} รายการ`);
    } catch (err) {
      const saved = requests.slice(0, done).map((r) => thaiDate(r.start_date)).join(', ');
      setError(`${err.message}${preview.plan.mode === 'dates' ? ` · บันทึกแล้ว: ${saved || 'ยังไม่มีวันใด'} · ที่เหลือยังไม่ได้บันทึก` : ''}`);
      setBusy(false);
    }
  }

  const shiftText = (p) => (p.shiftType === 'off' ? shiftLabels.off : `${shiftLabels[p.shiftType]} ${p.startTime}–${p.endTime}`);

  return (
    <div className="hr-modal-overlay">
      <div className="hr-modal" style={{ maxWidth: 640 }}>
        <div className="hr-modal-header">
          <div className="hr-modal-title">{preview ? 'ตรวจสอบก่อนบันทึก' : 'จัดกะกลุ่ม'}</div>
          <button type="button" className="hr-modal-close" onClick={onClose} disabled={busy}>✕</button>
        </div>

        {!preview ? (
          <>
            <div className="hr-field">
              <label>พนักงาน * (เลือกแล้ว {picked.size} คน)</label>
              <div style={rowStyle}>
                <select aria-label="สาขา" value={branch} onChange={(e) => setBranch(e.target.value)} style={{ flex: 1, minWidth: 140 }}>
                  <option value="all">ทุกสาขา</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}
                </select>
                <select aria-label="ประเภทการจ้าง" value={group} onChange={(e) => setGroup(e.target.value)} style={{ flex: 1, minWidth: 130 }}>
                  {Object.entries(GROUPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <input className="hr-input" placeholder="ค้นหาชื่อหรือรหัส" value={search} onChange={(e) => setSearch(e.target.value)} style={{ marginTop: 8 }} />
              <div style={{ ...rowStyle, marginTop: 8 }}>
                <button type="button" className="hr-btn" onClick={toggleVisible} disabled={!visible.length}>
                  {allVisiblePicked ? 'ยกเลิกที่แสดงอยู่' : `เลือกทั้งหมดที่แสดง (${visible.length})`}
                </button>
                {picked.size > 0 && <button type="button" className="hr-btn" onClick={() => setPicked(new Set())}>ล้างที่เลือก</button>}
              </div>
              <div style={{ maxHeight: 170, overflowY: 'auto', border: '1px solid var(--hr-border)', borderRadius: 10, marginTop: 8, padding: '6px 10px' }}>
                {visible.length === 0 && <div style={{ fontSize: 12.5 }}>ไม่พบพนักงานตามตัวกรอง</div>}
                {visible.map((e) => (
                  <label key={e.employeeId} style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 400, margin: '4px 0' }}>
                    <input type="checkbox" checked={picked.has(e.employeeId)} onChange={() => toggle(e.employeeId)} />
                    {e.employeeId} · {e.name}
                  </label>
                ))}
              </div>
            </div>

            <div className="hr-field">
              <label>วันที่ *</label>
              <div style={rowStyle}>
                <button type="button" className={`hr-tab${mode === 'range' ? ' active' : ''}`} onClick={() => setMode('range')}>ช่วงวันที่</button>
                <button type="button" className={`hr-tab${mode === 'dates' ? ' active' : ''}`} onClick={() => setMode('dates')}>เลือกหลายวัน</button>
              </div>
              {mode === 'range' ? (
                <>
                  <div style={{ ...rowStyle, marginTop: 8 }}>
                    <input aria-label="ตั้งแต่วันที่" className="hr-input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ flex: 1 }} />
                    <span>ถึง</span>
                    <input aria-label="ถึงวันที่" className="hr-input" type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ flex: 1 }} />
                  </div>
                  <div style={{ ...rowStyle, marginTop: 8, fontSize: 12.5 }}>
                    <span>หยุดประจำสัปดาห์:</span>
                    {DOW_SHORT.map((d, i) => (
                      <label key={d} style={{ display: 'flex', gap: 3, alignItems: 'center', fontWeight: 400, margin: 0 }}>
                        <input type="checkbox" checked={offDays.includes(i)} onChange={() => setOffDays((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]))} />
                        {d}
                      </label>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div style={{ ...rowStyle, marginTop: 8 }}>
                    <input aria-label="วันที่ที่ต้องการเพิ่ม" className="hr-input" type="date" value={dateInput} onChange={(e) => setDateInput(e.target.value)} style={{ flex: 1 }} />
                    <button type="button" className="hr-btn" onClick={addDate} disabled={!dateInput}>+ เพิ่มวัน</button>
                  </div>
                  <div style={{ ...rowStyle, marginTop: 8 }}>
                    {dates.map((d) => (
                      <button key={d} type="button" className="hr-btn" onClick={() => setDates((prev) => prev.filter((x) => x !== d))} title="เอาออก">
                        {thaiDate(d)} ✕
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="hr-field">
              <label>รูปแบบกะ</label>
              <select value={patternId} onChange={(e) => applyPattern(e.target.value)}>
                <option value="">— กำหนดเอง —</option>
                {patterns.filter((p) => !p.branch_id || branch === 'all' || String(p.branch_id) === String(branch)).map((p) => (
                  <option key={p.id} value={p.id}>{p.name} · {shiftLabels[p.shift_type] || p.shift_type}</option>
                ))}
              </select>
            </div>
            <div className="hr-field">
              <label>กะ *</label>
              <select value={shiftType} onChange={(e) => { setShiftType(e.target.value); setPatternId(''); }}>
                {Object.entries(shiftLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            {shiftType !== 'off' && (
              <div style={rowStyle}>
                <div className="hr-field" style={{ flex: 1 }}><label>เวลาเริ่ม</label><input className="hr-input" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></div>
                <div className="hr-field" style={{ flex: 1 }}><label>เวลาสิ้นสุด</label><input className="hr-input" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} /></div>
              </div>
            )}
          </>
        ) : (
          <div style={{ fontSize: 13.5, lineHeight: 1.7 }}>
            <div><strong>{preview.plan.employeeIds.length} คน × {preview.days.length} วัน = {preview.plan.employeeIds.length * preview.days.length} กะ</strong> · {shiftText(preview.plan)}</div>
            <div>{preview.plan.employeeIds.slice(0, 8).map((id) => nameOf.get(id) || id).join(', ')}{preview.plan.employeeIds.length > 8 && ` และอีก ${preview.plan.employeeIds.length - 8} คน`}</div>
            <div>{preview.plan.mode === 'dates' ? preview.days.map(thaiDate).join(', ') : `${thaiDate(preview.days[0])}${preview.days.length > 1 ? ` … ${thaiDate(preview.days.at(-1))}` : ''}`}</div>
            {preview.plan.mode === 'range' && preview.plan.offDays.length > 0 && (
              <div>วัน{preview.plan.offDays.map((i) => DOW_SHORT[i]).join(', ')} จะบันทึกเป็นกะ “{shiftLabels.off}”</div>
            )}
            {preview.overwrites.length > 0 ? (
              <div role="alert" style={{ marginTop: 10, padding: '10px 14px', borderRadius: 12, background: '#FFF7ED', border: '1px solid #FED7AA', color: '#9A3412' }}>
                <strong>จะเขียนทับกะเดิม {preview.overwrites.length} รายการ และย้อนกลับไม่ได้</strong>
                <div style={{ maxHeight: 150, overflowY: 'auto' }}>
                  {preview.overwrites.slice(0, 100).map((s) => (
                    <div key={s.id}>{nameOf.get(s.employee_id) || s.employee_id} · {thaiDate(s.shift_date)} · {shiftLabels[s.shift_type] || s.shift_type}</div>
                  ))}
                  {preview.overwrites.length > 100 && <div>และอีก {preview.overwrites.length - 100} รายการ</div>}
                </div>
              </div>
            ) : (
              <div style={{ marginTop: 10, color: '#15803D' }}>ไม่มีกะเดิมที่จะถูกเขียนทับ</div>
            )}
          </div>
        )}

        {error && <div role="alert" style={{ marginTop: 10, color: 'var(--hr-red)', fontSize: 13 }}>{error}</div>}

        <div className="hr-modal-actions" style={{ marginTop: 16 }}>
          {preview ? (
            <>
              <button type="button" className="hr-btn" onClick={() => { setPreview(null); setError(''); }} disabled={busy}>กลับไปแก้</button>
              <button type="button" className="hr-btn hr-btn-primary" onClick={save} disabled={busy}>
                {busy ? 'กำลังบันทึก...' : preview.overwrites.length ? 'ยืนยันเขียนทับและบันทึก' : 'ยืนยันบันทึก'}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="hr-btn" onClick={onClose} disabled={busy}>ยกเลิก</button>
              <button type="button" className="hr-btn hr-btn-primary" onClick={check} disabled={busy}>
                {busy ? 'กำลังตรวจกะเดิม...' : 'ตรวจสอบก่อนบันทึก'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
