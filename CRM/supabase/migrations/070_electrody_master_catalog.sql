-- Account-isolated identity catalog imported from the approved workbook.
-- Historical/supplier prices remain inside source_record and are never used
-- as customer quotation prices.
CREATE TABLE IF NOT EXISTS public.crm_master_products (
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  master_product_id TEXT NOT NULL,
  standardised_name TEXT NOT NULL,
  source_reference TEXT,
  source_record JSONB NOT NULL,
  workbook_version TEXT NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, master_product_id)
);

CREATE TABLE IF NOT EXISTS public.crm_product_aliases (
  account_id UUID NOT NULL,
  master_product_id TEXT NOT NULL,
  alias TEXT NOT NULL,
  alias_type TEXT,
  approval_status TEXT,
  source_reference TEXT NOT NULL DEFAULT '',
  source_row_number INTEGER NOT NULL,
  source_record JSONB NOT NULL,
  workbook_version TEXT NOT NULL,
  PRIMARY KEY (account_id, master_product_id, alias, source_reference, source_row_number),
  FOREIGN KEY (account_id, master_product_id)
    REFERENCES public.crm_master_products(account_id, master_product_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.crm_website_product_mappings (
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  website_product_id TEXT NOT NULL,
  candidate_master_product_id TEXT,
  approved_master_product_id TEXT,
  mapping_classification TEXT,
  manual_approval_status TEXT,
  is_approved BOOLEAN NOT NULL DEFAULT FALSE,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  source_reference TEXT,
  source_record JSONB NOT NULL,
  workbook_version TEXT NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, website_product_id),
  FOREIGN KEY (account_id, candidate_master_product_id)
    REFERENCES public.crm_master_products(account_id, master_product_id),
  FOREIGN KEY (account_id, approved_master_product_id)
    REFERENCES public.crm_master_products(account_id, master_product_id)
);

CREATE TABLE IF NOT EXISTS public.crm_product_sku_mappings (
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  master_product_id TEXT NOT NULL,
  original_sku TEXT NOT NULL,
  sku_source TEXT,
  mapping_status TEXT,
  source_reference TEXT NOT NULL DEFAULT '',
  source_row_number INTEGER NOT NULL,
  source_record JSONB NOT NULL,
  workbook_version TEXT NOT NULL,
  PRIMARY KEY (account_id, master_product_id, original_sku, source_reference, source_row_number),
  FOREIGN KEY (account_id, master_product_id)
    REFERENCES public.crm_master_products(account_id, master_product_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.crm_product_variants (
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  master_product_id TEXT NOT NULL,
  variant TEXT NOT NULL,
  review_status TEXT,
  source_reference TEXT,
  source_row_number INTEGER NOT NULL,
  source_record JSONB NOT NULL,
  workbook_version TEXT NOT NULL,
  PRIMARY KEY (account_id, master_product_id, source_row_number),
  FOREIGN KEY (account_id, master_product_id)
    REFERENCES public.crm_master_products(account_id, master_product_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_crm_master_products_name
  ON public.crm_master_products(account_id, standardised_name);
CREATE INDEX IF NOT EXISTS idx_crm_product_aliases_lookup
  ON public.crm_product_aliases(account_id, alias);
CREATE INDEX IF NOT EXISTS idx_crm_website_mapping_master
  ON public.crm_website_product_mappings(account_id, approved_master_product_id)
  WHERE is_approved AND is_enabled;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_master_products','crm_product_aliases','crm_website_product_mappings','crm_product_sku_mappings','crm_product_variants'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I_select ON public.%I FOR SELECT USING (public.is_account_member(account_id))', t, t);
    EXECUTE format(
      'CREATE POLICY %I_write ON public.%I FOR ALL USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.account_id = %I.account_id AND p.account_role IN (''owner'',''admin''))) WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.account_id = %I.account_id AND p.account_role IN (''owner'',''admin'')))',
      t, t, t, t
    );
  END LOOP;
END $$;
