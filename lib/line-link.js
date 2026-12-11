import { createHmac, randomInt } from 'node:crypto';
import { supabase } from './supabase.js';

// No I/L/O/0/1 so codes survive being read aloud or retyped.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const LINK_CODE_LENGTH = 8;
export const LINK_CODE_TTL_MS = 10 * 60_000;

export function generateLinkCode() {
  let code = '';
  for (let i = 0; i < LINK_CODE_LENGTH; i += 1) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

export function formatLinkCode(code) {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** Accepts "abcd-efgh", "ABCD EFGH", etc. Returns null when it cannot be a valid code. */
export function normalizeLinkCode(input) {
  const code = String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== LINK_CODE_LENGTH) return null;
  for (const ch of code) if (!ALPHABET.includes(ch)) return null;
  return code;
}

function hashCode(tenantId, code) {
  const key = process.env.JWT_SECRET || 'hr-line-link-code';
  return createHmac('sha256', key).update(`${tenantId}:${code}`).digest('hex');
}

function throwIfError(error, label) {
  if (error) throw new Error(`${label}: ${error.message || error}`);
}

/** Replaces any unused code of the employee with a fresh one. */
export async function createLineLinkCode({ tenantId, employeeId, now = Date.now() }, db = supabase) {
  if (!tenantId || !employeeId) throw new Error('createLineLinkCode: tenantId and employeeId are required');
  const { error: delError } = await db
    .from('line_link_codes')
    .delete()
    .eq('tenant_id', tenantId)
    .eq('employee_id', employeeId)
    .is('used_at', null);
  throwIfError(delError, 'createLineLinkCode (invalidate)');

  const code = generateLinkCode();
  const expiresAt = new Date(now + LINK_CODE_TTL_MS).toISOString();
  const { error } = await db.from('line_link_codes').insert({
    tenant_id: tenantId,
    employee_id: employeeId,
    code_hash: hashCode(tenantId, code),
    expires_at: expiresAt,
  });
  throwIfError(error, 'createLineLinkCode');
  return { code, display: formatLinkCode(code), expiresAt };
}

/**
 * Atomically marks a matching, unexpired, unused code as used and returns its employee id.
 * The single conditional UPDATE guarantees one code can only be redeemed once.
 */
export async function consumeLineLinkCode({ tenantId, code, now = Date.now() }, db = supabase) {
  const normalized = normalizeLinkCode(code);
  if (!normalized) return null;
  const nowIso = new Date(now).toISOString();
  const { data, error } = await db
    .from('line_link_codes')
    .update({ used_at: nowIso })
    .eq('tenant_id', tenantId)
    .eq('code_hash', hashCode(tenantId, normalized))
    .is('used_at', null)
    .gt('expires_at', nowIso)
    .select('employee_id');
  throwIfError(error, 'consumeLineLinkCode');
  return data?.[0]?.employee_id ?? null;
}
