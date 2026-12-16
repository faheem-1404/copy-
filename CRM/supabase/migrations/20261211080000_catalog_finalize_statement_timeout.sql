-- The authenticated role has an 8s default statement_timeout in Supabase.
-- Catalogue promotion is deliberately one transaction across five datasets;
-- give this specific, owner/admin-guarded RPC enough time to complete while
-- staying below the Vercel route's 60s execution ceiling.
ALTER FUNCTION public.finalize_electrody_catalog_import(UUID)
  SET statement_timeout = '55s';
