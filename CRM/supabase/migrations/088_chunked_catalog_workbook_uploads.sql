-- Chunked upload storage for workbooks larger than the Vercel function body limit.
CREATE TABLE IF NOT EXISTS public.crm_catalog_import_uploads (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  file_name TEXT NOT NULL,
  file_size BIGINT NOT NULL CHECK (file_size > 0 AND file_size <= 12582912),
  total_chunks INTEGER NOT NULL CHECK (total_chunks > 0 AND total_chunks <= 32),
  status TEXT NOT NULL DEFAULT 'uploading'
    CHECK (status IN ('uploading', 'completed', 'failed')),
  import_run_id UUID REFERENCES public.crm_catalog_import_runs(id),
  result_report JSONB,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  UNIQUE (id, account_id)
);

CREATE TABLE IF NOT EXISTS public.crm_catalog_import_upload_chunks (
  upload_id UUID NOT NULL,
  account_id UUID NOT NULL,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  chunk_base64 TEXT NOT NULL,
  chunk_size INTEGER NOT NULL CHECK (chunk_size > 0 AND chunk_size <= 524288),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (upload_id, chunk_index),
  FOREIGN KEY (upload_id, account_id)
    REFERENCES public.crm_catalog_import_uploads(id, account_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_crm_catalog_uploads_account_created
  ON public.crm_catalog_import_uploads(account_id, created_at DESC);

ALTER TABLE public.crm_catalog_import_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_catalog_import_upload_chunks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_catalog_import_uploads_admin_access ON public.crm_catalog_import_uploads;
CREATE POLICY crm_catalog_import_uploads_admin_access
  ON public.crm_catalog_import_uploads
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = crm_catalog_import_uploads.account_id
      AND p.account_role IN ('owner', 'admin')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = crm_catalog_import_uploads.account_id
      AND p.account_role IN ('owner', 'admin')
  ));

DROP POLICY IF EXISTS crm_catalog_import_upload_chunks_admin_access ON public.crm_catalog_import_upload_chunks;
CREATE POLICY crm_catalog_import_upload_chunks_admin_access
  ON public.crm_catalog_import_upload_chunks
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = crm_catalog_import_upload_chunks.account_id
      AND p.account_role IN ('owner', 'admin')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = crm_catalog_import_upload_chunks.account_id
      AND p.account_role IN ('owner', 'admin')
  ));

GRANT SELECT, INSERT, UPDATE ON public.crm_catalog_import_uploads TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_catalog_import_upload_chunks TO authenticated;

CREATE OR REPLACE FUNCTION public.cleanup_stale_catalog_uploads()
RETURNS INTEGER
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_deleted INTEGER;
BEGIN
  DELETE FROM public.crm_catalog_import_uploads
  WHERE status IN ('uploading', 'failed')
    AND created_at < now() - interval '24 hours';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_stale_catalog_uploads() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_stale_catalog_uploads() TO service_role;

DO $$
DECLARE
  v_job_id BIGINT;
BEGIN
  FOR v_job_id IN
    SELECT jobid FROM cron.job WHERE jobname = 'electrody-catalog-upload-cleanup'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
  PERFORM cron.schedule(
    'electrody-catalog-upload-cleanup',
    '15 * * * *',
    'SELECT public.cleanup_stale_catalog_uploads();'
  );
END;
$$;
