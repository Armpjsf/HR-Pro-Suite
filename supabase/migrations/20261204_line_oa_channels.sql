-- Wave 4: Multi-tenant LINE OA self-service channel credentials & tenant-scoped line_mappings
-- Additive & idempotent.

CREATE TABLE IF NOT EXISTS public.line_oa_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  bot_slot SMALLINT NOT NULL DEFAULT 1 CHECK (bot_slot IN (1, 2)),
  bot_name TEXT,
  bot_picture_url TEXT,
  bot_basic_id TEXT,
  channel_secret_enc TEXT NOT NULL,
  channel_access_token_enc TEXT NOT NULL,
  secret_hint TEXT,
  token_hint TEXT,
  webhook_token TEXT NOT NULL UNIQUE,
  default_target_id TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_tested_at TIMESTAMPTZ,
  last_test_status TEXT,
  last_test_error TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (tenant_id, bot_slot)
);

ALTER TABLE public.line_oa_channels ENABLE ROW LEVEL SECURITY;

ALTER TABLE IF EXISTS public.line_mappings
  ADD COLUMN IF NOT EXISTS tenant_id TEXT DEFAULT 'default-tenant';

DO $$
BEGIN
  IF to_regclass('public.line_mappings') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_line_mappings_tenant_id
      ON public.line_mappings (tenant_id);
  END IF;
END $$;
