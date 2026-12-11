-- LINE one-time link codes: employees generate a short-lived code in the web app
-- and send "ผูก <code>" to the LINE OA, so passwords never travel through chat.
-- Additive & idempotent. Only a keyed hash of the code is stored.

CREATE TABLE IF NOT EXISTS public.line_link_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_line_link_codes_hash
  ON public.line_link_codes (tenant_id, code_hash);

CREATE INDEX IF NOT EXISTS idx_line_link_codes_employee
  ON public.line_link_codes (tenant_id, employee_id)
  WHERE used_at IS NULL;

ALTER TABLE public.line_link_codes ENABLE ROW LEVEL SECURITY;
