-- Extended company_profiles columns to match lib/company.js and Settings UI
-- Additive & idempotent; safe to run after 005_company_profiles_and_snapshots.sql.

ALTER TABLE IF EXISTS company_profiles
  ADD COLUMN IF NOT EXISTS legal_entity_id TEXT,
  ADD COLUMN IF NOT EXISTS brand_name TEXT,
  ADD COLUMN IF NOT EXISTS display_name TEXT,
  ADD COLUMN IF NOT EXISTS legal_name TEXT,
  ADD COLUMN IF NOT EXISTS name_en TEXT,
  ADD COLUMN IF NOT EXISTS tax_id TEXT,
  ADD COLUMN IF NOT EXISTS tax_branch_code TEXT DEFAULT '00000',
  ADD COLUMN IF NOT EXISTS address TEXT,
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS website TEXT,
  ADD COLUMN IF NOT EXISTS primary_color TEXT DEFAULT '#0284C7',
  ADD COLUMN IF NOT EXISTS accent_color TEXT DEFAULT '#0F2942',
  ADD COLUMN IF NOT EXISTS logo_light_url TEXT,
  ADD COLUMN IF NOT EXISTS logo_dark_url TEXT,
  ADD COLUMN IF NOT EXISTS logo_document_url TEXT,
  ADD COLUMN IF NOT EXISTS signature_url TEXT,
  ADD COLUMN IF NOT EXISTS stamp_url TEXT,
  ADD COLUMN IF NOT EXISTS product_label TEXT,
  ADD COLUMN IF NOT EXISTS bank_name TEXT,
  ADD COLUMN IF NOT EXISTS bank_account_no TEXT,
  ADD COLUMN IF NOT EXISTS bank_account_name TEXT,
  ADD COLUMN IF NOT EXISTS signatory_name TEXT,
  ADD COLUMN IF NOT EXISTS signatory_title TEXT,
  ADD COLUMN IF NOT EXISTS doc_prefix_payslip TEXT DEFAULT 'SLIP-',
  ADD COLUMN IF NOT EXISTS doc_prefix_cert TEXT DEFAULT 'CERT-',
  ADD COLUMN IF NOT EXISTS doc_footer_note TEXT,
  ADD COLUMN IF NOT EXISTS employee_id_prefix TEXT DEFAULT 'EMP-',
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF to_regclass('public.company_profiles') IS NOT NULL THEN
    UPDATE company_profiles
    SET
      display_name = COALESCE(NULLIF(display_name, ''), brand_name),
      logo_light_url = COALESCE(NULLIF(logo_light_url, ''), logo_url),
      legal_entity_id = COALESCE(NULLIF(legal_entity_id, ''), 'le-' || tenant_id)
    WHERE display_name IS NULL
       OR logo_light_url IS NULL
       OR legal_entity_id IS NULL;
  END IF;
END $$;
