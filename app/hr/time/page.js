'use client';

import ResourceTable from '@/components/hr/ResourceTable';

export default function TimePage() {
  return (
    <ResourceTable
      config={{
        resource: 'time',
        exportName: 'time_records',
        searchPlaceholder: 'ค้นหารหัสพนักงาน...',
        dateField: 'work_date',
        summaryBuilder: (rows) => {
          const normal = rows.filter((r) => r.status === 'normal' || r.status === 'present').length;
          const late = rows.filter((r) => r.status === 'late').length;
          const absent = rows.filter((r) => r.status === 'absent').length;
          const leave = rows.filter((r) => r.status === 'leave' || r.status === 'half_leave').length;
          return [
            { label: 'ทั้งหมด', value: `${rows.length.toLocaleString('th-TH')} รายการ` },
            { label: 'ปกติ', value: `${normal.toLocaleString('th-TH')} รายการ`, tone: 'green' },
            { label: 'สาย', value: `${late.toLocaleString('th-TH')} รายการ`, tone: 'amber' },
            { label: 'ขาด', value: `${absent.toLocaleString('th-TH')} รายการ`, tone: 'red' },
            { label: 'ลา', value: `${leave.toLocaleString('th-TH')} รายการ`, tone: 'blue' },
          ];
        },
        columns: [
          { key: 'employee_id', label: 'พนักงาน' },
          { key: 'work_date', label: 'วันที่' },
          { key: 'clock_in', label: 'เข้า' },
          { key: 'clock_out', label: 'ออก' },
          {
            key: 'status', label: 'สถานะ',
            badge: { normal: 'green', late: 'yellow', absent: 'red', leave: 'blue', half_leave: 'purple' },
            badgeLabels: { normal: 'ปกติ', late: 'สาย', absent: 'ขาด', leave: 'ลา', half_leave: 'ลาครึ่งวัน' },
          },
          { key: 'note', label: 'หมายเหตุ' },
        ],
        fields: [
          { key: 'employee_id', label: 'พนักงาน', type: 'employee', required: true },
          { key: 'work_date', label: 'วันที่', type: 'date', required: true },
          { key: 'clock_in', label: 'เวลาเข้า', type: 'time' },
          { key: 'clock_out', label: 'เวลาออก', type: 'time' },
          {
            key: 'status', label: 'สถานะ', type: 'select', default: 'normal',
            options: [
              { value: 'normal', label: 'ปกติ' },
              { value: 'late', label: 'สาย' },
              { value: 'absent', label: 'ขาด' },
              { value: 'leave', label: 'ลา' },
              { value: 'half_leave', label: 'ลาครึ่งวัน' },
            ],
          },
          { key: 'note', label: 'หมายเหตุ', type: 'text' },
        ],
      }}
    />
  );
}
