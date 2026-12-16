'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  exportExcel,
  exportCSV,
  buildExportFilename,
  buildFilterSubtitle,
  authHeaders,
} from '@/components/hr/exportUtils';
import { AppIcon } from '@/components/ui/Icons';
import { confirmDialog } from '@/components/ui/ConfirmDialog';

const ROLE_BADGES = {
  admin: 'red',
  hr: 'purple',
  employee: 'gray',
  accounting: 'blue',
  manager: 'green',
};

const ROLE_LABELS = {
  employee: 'พนักงานทั่วไป (employee)',
  hr: 'ฝ่ายบุคคล (hr)',
  manager: 'ผู้จัดการ / หัวหน้างาน (manager)',
  accounting: 'ฝ่ายบัญชี / การเงิน (accounting)',
  admin: 'ผู้ดูแลระบบ (admin)',
};

const STATUS_LABELS = {
  active: 'ใช้งานอยู่',
  resigned: 'พ้นสภาพ',
  suspended: 'ระงับ',
};

function badgeColor(role) {
  return ROLE_BADGES[role] || 'gray';
}

export default function UsersPage() {
  const router = useRouter();
  const [currentUser] = useState(() => {
    if (typeof window === 'undefined') return null;
    try {
      const stored = localStorage.getItem('hr-user');
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });
  const [activeTab, setActiveTab] = useState('users');
  const [users, setUsers] = useState([]);
  const [lineMappings, setLineMappings] = useState({});
  const [showModal, setShowModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);

  const [formName, setFormName] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formRole, setFormRole] = useState('employee');
  const [formDepartment, setFormDepartment] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formEmployeeId, setFormEmployeeId] = useState('');
  const [formBranchId, setFormBranchId] = useState('');
  const [departments, setDepartments] = useState([]);
  const [branches, setBranches] = useState([]);
  const [userSearch, setUserSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [lineSearch, setLineSearch] = useState('');
  const [exporting, setExporting] = useState(false);

  const loadData = useCallback(async () => {
    const [usersRes, lineRes, depRes, branchRes] = await Promise.all([
      fetch('/api/users', { headers: authHeaders() }),
      fetch('/api/line/mappings', { headers: authHeaders() }),
      fetch('/api/hr/departments', { headers: authHeaders() }).catch(() => null),
      fetch('/api/hr/branches', { headers: authHeaders() }).catch(() => null),
    ]);
    if (usersRes.ok) {
      const data = await usersRes.json();
      setUsers(data.users || []);
    }
    if (lineRes.ok) {
      const data = await lineRes.json();
      setLineMappings(data.mappings || {});
    }
    if (depRes && depRes.ok) {
      const depData = await depRes.json();
      setDepartments(depData.items || []);
    }
    if (branchRes && branchRes.ok) {
      const branchData = await branchRes.json();
      setBranches(branchData.items || []);
    }
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem('hr-user');
    if (!stored) { router.push('/'); return; }
    let parsed;
    try {
      parsed = JSON.parse(stored);
    } catch {
      router.push('/');
      return;
    }
    if (parsed.role !== 'admin') { router.push('/hr'); return; }
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) loadData().catch(() => {});
    });
    return () => {
      cancelled = true;
    };
  }, [loadData, router]);

  function showToast(message, type = 'success') {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  }

  function openAdd() {
    setEditingUser(null);
    setFormName('');
    setFormUsername('');
    setFormPassword('');
    setFormRole('employee');
    setFormDepartment('');
    setFormEmail('');
    setFormEmployeeId('');
    setFormBranchId('');
    setShowModal(true);
  }

  function openEdit(user) {
    setEditingUser(user);
    setFormName(user.name || '');
    setFormUsername(user.username || '');
    setFormPassword('');
    setFormRole(user.role || 'employee');
    setFormDepartment(user.department || '');
    setFormEmail(user.email || '');
    setFormEmployeeId(user.employeeId || '');
    setFormBranchId(user.branchId ? String(user.branchId) : '');
    setShowModal(true);
  }

  async function saveUser() {
    if (!formName || !formUsername) {
      showToast('กรุณากรอกชื่อและ username', 'error');
      return;
    }
    if (!editingUser && !formPassword) {
      showToast('กรุณากำหนดรหัสผ่าน', 'error');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: formName,
        username: formUsername,
        role: formRole,
        department: formDepartment,
        branchId: formBranchId ? Number(formBranchId) : null,
        email: formEmail,
      };
      if (formPassword) payload.password = formPassword;
      if (!editingUser && formEmployeeId) payload.employeeId = formEmployeeId;

      const res = await fetch(editingUser ? `/api/users/${editingUser.id}` : '/api/users', {
        method: editingUser ? 'PUT' : 'POST',
        headers: authHeaders(true),
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'บันทึกไม่สำเร็จ', 'error');
        return;
      }
      setShowModal(false);
      showToast(editingUser ? 'แก้ไขผู้ใช้แล้ว' : 'เพิ่มผู้ใช้แล้ว');
      await loadData();
    } catch {
      showToast('เชื่อมต่อไม่สำเร็จ', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function deleteUser(user) {
    const ok = await confirmDialog({
      title: 'ยืนยันการลบผู้ใช้?',
      message: `คุณต้องการลบผู้ใช้ "${user.name}" (${user.username || user.employeeId || ''}) หรือไม่ การดำเนินการนี้ไม่สามารถเรียกคืนได้`,
      confirmLabel: 'ลบผู้ใช้',
      destructive: true,
    });
    if (!ok) return;
    const res = await fetch(`/api/users/${user.id}`, { method: 'DELETE', headers: authHeaders() });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'ลบไม่สำเร็จ', 'error');
      return;
    }
    showToast('ลบผู้ใช้แล้ว');
    await loadData();
  }

  async function unlinkLine(lineId) {
    const ok = await confirmDialog({
      title: 'ยกเลิกการผูกบัญชี LINE?',
      message: 'ต้องการยกเลิกการผูกบัญชี LINE นี้หรือไม่ การแจ้งเตือนผ่าน LINE ของพนักงานจะหยุดทำงาน',
      confirmLabel: 'ยกเลิกการผูก',
      destructive: true,
    });
    if (!ok) return;
    const res = await fetch(`/api/line/mappings/${encodeURIComponent(lineId)}`, { method: 'DELETE', headers: authHeaders() });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'ยกเลิกไม่สำเร็จ', 'error');
      return;
    }
    showToast('ยกเลิกการผูก LINE แล้ว');
    await loadData();
  }

  const lineEntries = useMemo(() => Object.entries(lineMappings), [lineMappings]);

  const roleOptions = useMemo(() => {
    const roles = new Set(['employee', 'hr', 'manager', 'accounting', 'admin']);
    for (const u of users) {
      if (u.role) roles.add(u.role);
    }
    return [...roles];
  }, [users]);

  const branchName = useCallback((id) => {
    if (!id) return '-';
    const b = branches.find((x) => String(x.id) === String(id));
    return b ? `${b.code} · ${b.name}` : String(id);
  }, [branches]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (!q) return true;
      return [u.username, u.name, u.employeeId, u.email, u.department]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [users, roleFilter, userSearch]);

  const filteredLineEntries = useMemo(() => {
    const q = lineSearch.trim().toLowerCase();
    if (!q) return lineEntries;
    return lineEntries.filter(([lineId, info]) =>
      [lineId, info?.name, info?.employeeId, info?.role]
        .some((v) => String(v || '').toLowerCase().includes(q))
    );
  }, [lineEntries, lineSearch]);

  // NEVER export passwords or password hashes
  const userExportCols = useMemo(() => [
    { key: 'username', label: 'Username' },
    { key: 'name', label: 'ชื่อ-นามสกุล' },
    { key: 'role', label: 'บทบาท' },
    { key: 'employeeId', label: 'รหัสพนักงาน' },
    {
      key: 'branchId',
      label: 'สาขา',
      format: (v) => branchName(v),
      exportValue: (row) => branchName(row.branchId),
    },
    {
      key: 'status',
      label: 'สถานะ',
      format: (v) => STATUS_LABELS[v || 'active'] || v || 'ใช้งานอยู่',
      exportValue: (row) => STATUS_LABELS[row.status || 'active'] || row.status || 'ใช้งานอยู่',
    },
  ], [branchName]);

  function getExportMeta() {
    const filterState = {
      search: userSearch,
      status: roleFilter,
      statusLabel: roleFilter !== 'all' ? `บทบาท: ${roleFilter}` : undefined,
    };
    const filename = buildExportFilename('users', { search: userSearch });
    const subParts = [];
    if (roleFilter !== 'all') subParts.push(`บทบาท: ${roleFilter}`);
    if (userSearch.trim()) subParts.push(`ค้นหา: ${userSearch.trim()}`);
    return {
      filename: roleFilter !== 'all' ? `${filename}_${roleFilter}` : filename,
      subtitle: subParts.join(' | ') || buildFilterSubtitle(filterState),
    };
  }

  async function handleExportExcel() {
    if (filteredUsers.length === 0 || exporting) return;
    setExporting(true);
    try {
      const { filename, subtitle } = getExportMeta();
      await exportExcel(filteredUsers, userExportCols, filename, { subtitle });
    } catch {
      showToast('ส่งออก Excel ไม่สำเร็จ', 'error');
    } finally {
      setExporting(false);
    }
  }

  function handleExportCsv() {
    if (filteredUsers.length === 0) return;
    const { filename } = getExportMeta();
    exportCSV(filteredUsers, userExportCols, filename);
  }

  if (!currentUser) return null;

  return (
    <div>
      <div className="hr-stat-row">
        <div className="hr-stat-card">
          <div className="hr-stat-icon">👥</div>
          <div><div className="hr-stat-value">{users.length}</div><div className="hr-stat-label">ผู้ใช้ระบบ</div></div>
        </div>
        <div className="hr-stat-card">
          <div className="hr-stat-icon">🛡️</div>
          <div><div className="hr-stat-value">{users.filter((u) => u.role !== 'employee').length}</div><div className="hr-stat-label">Admin / HR / Role พิเศษ</div></div>
        </div>
        <div className="hr-stat-card">
          <div className="hr-stat-icon">📱</div>
          <div><div className="hr-stat-value">{lineEntries.length}</div><div className="hr-stat-label">ผูก LINE แล้ว</div></div>
        </div>
      </div>

      <div className="hr-card" style={{ marginBottom: 14 }}>
        <div className="hr-section-title">ตั้งค่าผู้ใช้งานระบบ</div>
        <div style={{ color: '#5b6478', fontSize: 13, lineHeight: 1.6 }}>
          หน้านี้ใช้สำหรับ username, password และ role สิทธิ์ระบบเท่านั้น ส่วนข้อมูลพนักงานจริง เช่น สาขา ตำแหน่ง หัวหน้า และข้อมูลเงินเดือน ให้แก้ที่หน้า <Link href="/hr/employees">พนักงาน</Link>
        </div>
      </div>

      <div className="hr-toolbar">
        <button className={`hr-tab${activeTab === 'users' ? ' active' : ''}`} onClick={() => setActiveTab('users')}>👥 ผู้ใช้ระบบ</button>
        <button className={`hr-tab${activeTab === 'line' ? ' active' : ''}`} onClick={() => setActiveTab('line')}>📱 LINE Mapping</button>
        <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
          {activeTab === 'users' && (
            <>
              <button
                type="button"
                className="hr-btn"
                onClick={handleExportExcel}
                disabled={filteredUsers.length === 0 || exporting}
              >
                <AppIcon name="download" size={14} /> {exporting ? 'กำลังส่งออก...' : 'ส่งออก Excel'}
              </button>
              <button
                type="button"
                className="hr-btn"
                onClick={handleExportCsv}
                disabled={filteredUsers.length === 0}
              >
                <AppIcon name="download" size={14} /> CSV
              </button>
            </>
          )}
          <button className="hr-btn hr-btn-primary" onClick={openAdd}>+ เพิ่มผู้ใช้</button>
        </div>
      </div>

      {activeTab === 'users' && (
        <>
          <div
            className="hr-no-print"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 8,
              padding: '10px 14px',
              marginBottom: 14,
              background: '#FFFFFF',
              border: '1px solid var(--hr-border)',
              borderRadius: 14,
              boxShadow: 'var(--hr-shadow)',
            }}
          >
            <div className="hr-search-box" style={{ minWidth: 220 }}>
              <span className="hr-search-icon" aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center' }}>
                <AppIcon name="search" size={15} />
              </span>
              <input
                className="hr-search"
                placeholder="ค้นหา username/ชื่อ/รหัสพนักงาน..."
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
              />
              {userSearch && (
                <button
                  type="button"
                  className="hr-search-clear"
                  onClick={() => setUserSearch('')}
                  aria-label="ล้างคำค้นหา"
                >
                  ✕
                </button>
              )}
            </div>

            <select
              aria-label="กรองตามบทบาท"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              style={{
                padding: '6px 10px',
                borderRadius: 9,
                border: '1px solid var(--hr-border-solid)',
                background: '#F9F9FB',
                fontSize: 12.5,
                fontFamily: 'inherit',
                color: 'var(--hr-text)',
              }}
            >
              <option value="all">ทุกบทบาท</option>
              {roleOptions.map((r) => (
                <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>
              ))}
            </select>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
              <span className="hr-badge hr-badge-blue">
                แสดง {filteredUsers.length.toLocaleString('th-TH')} / {users.length.toLocaleString('th-TH')} รายการ
              </span>
              {(userSearch || roleFilter !== 'all') && (
                <button
                  type="button"
                  className="hr-btn"
                  onClick={() => { setUserSearch(''); setRoleFilter('all'); }}
                  style={{ padding: '5px 10px', fontSize: 12 }}
                >
                  <AppIcon name="x" size={13} /> ล้างตัวกรอง
                </button>
              )}
            </div>
          </div>

          <div className="hr-table-wrap">
            <table className="hr-table">
              <thead>
                <tr>
                  <th>ผู้ใช้</th>
                  <th>Username</th>
                  <th>บทบาท</th>
                  <th>แผนก</th>
                  <th>รหัสพนักงาน</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontSize: 20 }}>{user.avatar || '👤'}</span>
                        <div>
                          <div style={{ fontWeight: 700 }}>{user.name}</div>
                          <div style={{ fontSize: 12, color: '#9aa1b5' }}>{user.email || '-'}</div>
                        </div>
                      </div>
                    </td>
                    <td><code>{user.username}</code></td>
                    <td><span className={`hr-badge hr-badge-${badgeColor(user.role)}`}>{user.role}</span></td>
                    <td>{user.department || '-'}</td>
                    <td>{user.employeeId || '-'}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="hr-btn hr-btn-icon" title="แก้ไข" onClick={() => openEdit(user)}>✏️</button>
                      <button className="hr-btn hr-btn-icon hr-btn-danger" title="ลบ" disabled={user.id === currentUser.id} onClick={() => deleteUser(user)} style={{ marginLeft: 6 }}>🗑️</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filteredUsers.length === 0 && <div className="hr-empty">{users.length === 0 ? 'ยังไม่มีข้อมูล' : 'ไม่พบผู้ใช้ตามตัวกรอง'}</div>}
          </div>
        </>
      )}

      {activeTab === 'line' && (
        <>
          <div
            className="hr-no-print"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 8,
              padding: '10px 14px',
              marginBottom: 14,
              background: '#FFFFFF',
              border: '1px solid var(--hr-border)',
              borderRadius: 14,
              boxShadow: 'var(--hr-shadow)',
            }}
          >
            <div className="hr-search-box" style={{ minWidth: 220 }}>
              <span className="hr-search-icon" aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center' }}>
                <AppIcon name="search" size={15} />
              </span>
              <input
                className="hr-search"
                placeholder="ค้นหาชื่อ/รหัสพนักงาน/LINE User ID..."
                value={lineSearch}
                onChange={(e) => setLineSearch(e.target.value)}
              />
              {lineSearch && (
                <button
                  type="button"
                  className="hr-search-clear"
                  onClick={() => setLineSearch('')}
                  aria-label="ล้างคำค้นหา"
                >
                  ✕
                </button>
              )}
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
              <span className="hr-badge hr-badge-blue">
                แสดง {filteredLineEntries.length.toLocaleString('th-TH')} / {lineEntries.length.toLocaleString('th-TH')} รายการ
              </span>
              {lineSearch && (
                <button
                  type="button"
                  className="hr-btn"
                  onClick={() => setLineSearch('')}
                  style={{ padding: '5px 10px', fontSize: 12 }}
                >
                  <AppIcon name="x" size={13} /> ล้างตัวกรอง
                </button>
              )}
            </div>
          </div>

          <div className="hr-table-wrap">
            <table className="hr-table">
              <thead>
                <tr>
                  <th>LINE User ID</th>
                  <th>พนักงาน</th>
                  <th>บทบาท</th>
                  <th>วันที่ลงทะเบียน</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filteredLineEntries.map(([lineId, info]) => (
                  <tr key={lineId}>
                    <td><code>{lineId.slice(0, 16)}...</code></td>
                    <td>
                      <div style={{ fontWeight: 700 }}>{info.name}</div>
                      <div style={{ fontSize: 12, color: '#9aa1b5' }}>{info.employeeId}</div>
                    </td>
                    <td><span className={`hr-badge hr-badge-${badgeColor(info.role)}`}>{info.role}</span></td>
                    <td>{info.registeredAt ? new Date(info.registeredAt).toLocaleDateString('th-TH') : '-'}</td>
                    <td style={{ textAlign: 'right' }}><button className="hr-btn hr-btn-danger" onClick={() => unlinkLine(lineId)}>ยกเลิก</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filteredLineEntries.length === 0 && <div className="hr-empty">{lineEntries.length === 0 ? 'ยังไม่มีพนักงานผูกบัญชี LINE' : 'ไม่พบข้อมูลตามคำค้นหา'}</div>}
          </div>
        </>
      )}

      {showModal && (
        <div className="hr-modal-overlay">
          <div className="hr-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hr-modal-header">
              <div className="hr-modal-title">{editingUser ? 'แก้ไขผู้ใช้' : 'เพิ่มผู้ใช้'}</div>
              <button className="hr-modal-close" onClick={() => setShowModal(false)}>✕</button>
            </div>
            <div className="hr-field"><label>ชื่อ-นามสกุล *</label><input className="hr-input" value={formName} onChange={(e) => setFormName(e.target.value)} /></div>
            <div className="hr-field"><label>Username *</label><input className="hr-input" value={formUsername} onChange={(e) => setFormUsername(e.target.value)} /></div>
            <div className="hr-field"><label>{editingUser ? 'รหัสผ่านใหม่ (เว้นว่างถ้าไม่เปลี่ยน)' : 'รหัสผ่าน *'}</label><input className="hr-input" type="password" value={formPassword} onChange={(e) => setFormPassword(e.target.value)} /></div>
            {!editingUser && <div className="hr-field"><label>รหัสพนักงาน (เว้นว่างให้ระบบสร้าง)</label><input className="hr-input" value={formEmployeeId} onChange={(e) => setFormEmployeeId(e.target.value)} /></div>}
            <div className="hr-field">
              <label>บทบาท *</label>
              <select className="hr-input" value={formRole} onChange={(e) => setFormRole(e.target.value)}>
                <option value="employee">พนักงานทั่วไป (employee)</option>
                <option value="hr">ฝ่ายบุคคล (hr)</option>
                <option value="manager">ผู้จัดการ / หัวหน้างาน (manager)</option>
                <option value="accounting">ฝ่ายบัญชี / การเงิน (accounting)</option>
                <option value="admin">ผู้ดูแลระบบ (admin)</option>
              </select>
            </div>
            <div className="hr-field">
              <label>แผนก</label>
              <select className="hr-input" value={formDepartment} onChange={(e) => setFormDepartment(e.target.value)}>
                <option value="">— ไม่ระบุ —</option>
                {departments.map((d) => (
                  <option key={d.code || d.name} value={d.name}>{d.name} {d.code ? `(${d.code})` : ''}</option>
                ))}
                {formDepartment && !departments.some((d) => d.name === formDepartment) && (
                  <option value={formDepartment}>{formDepartment} (เดิม)</option>
                )}
              </select>
            </div>
            <div className="hr-field">
              <label>สาขา</label>
              <select className="hr-input" value={formBranchId} onChange={(e) => setFormBranchId(e.target.value)}>
                <option value="">— ไม่ระบุ —</option>
                {branches.map((b) => (
                  <option key={b.id} value={String(b.id)}>{b.code} · {b.name}</option>
                ))}
              </select>
            </div>
            <div className="hr-field"><label>Email</label><input className="hr-input" type="email" value={formEmail} onChange={(e) => setFormEmail(e.target.value)} /></div>
            <div className="hr-modal-actions">
              <button className="hr-btn" onClick={() => setShowModal(false)}>ยกเลิก</button>
              <button className="hr-btn hr-btn-primary" onClick={saveUser} disabled={saving}>{saving ? 'กำลังบันทึก...' : 'บันทึก'}</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`hr-toast ${toast.type}`}>{toast.message}</div>}
    </div>
  );
}
