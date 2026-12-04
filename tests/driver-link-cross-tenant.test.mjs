import test from 'node:test';
import assert from 'node:assert/strict';
import { upsertVerifiedDriverEmployeeLink, CrossTenantLinkError } from '../lib/driver-employee-links.js';

function fakeDb(existingRows) {
  const calls = { upserts: [] };
  return {
    calls,
    from() {
      const q = {
        select: () => q, eq: () => q, neq: () => q,
        limit: async () => ({ data: existingRows, error: null }),
        upsert: async (row) => { calls.upserts.push(row); return { error: null }; },
      };
      return q;
    },
  };
}
const input = { tenantId: 'tenant-b', connectionId: 'conn-x', hrEmployeeId: 'E1', tmsDriverId: 'D1', employmentClassification: 'employee', verifiedBy: 'HR1' };

test('DB path rejects connection already bound to another tenant', async () => {
  const db = fakeDb([{ tenant_id: 'tenant-a' }]);
  await assert.rejects(() => upsertVerifiedDriverEmployeeLink(input, db), CrossTenantLinkError);
  assert.equal(db.calls.upserts.length, 0);
});

test('DB path allows connection with no foreign binding', async () => {
  const db = fakeDb([]);
  await upsertVerifiedDriverEmployeeLink(input, db);
  assert.equal(db.calls.upserts.length, 1);
});
