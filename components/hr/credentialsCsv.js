// Downloads one-time temporary credentials as CSV (UTF-8 with BOM so Excel reads Thai correctly).
export function downloadCredentials(list) {
  const quote = (v) => `"${String(v).replaceAll('"', '""')}"`;
  const lines = ['employee_id,username,temporary_password', ...list.map((r) => [r.employeeId, r.username, r.password].map(quote).join(','))];
  const url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'temporary-passwords.csv';
  a.click();
  URL.revokeObjectURL(url);
}
