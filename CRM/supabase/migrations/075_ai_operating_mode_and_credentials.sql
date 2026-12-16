-- Keep the existing encrypted configuration per account. Only authenticated
-- server routes and background workers may access these rows via service_role.
ALTER TABLE public.ai_configs
  ALTER COLUMN api_key DROP NOT NULL,
  ADD COLUMN operating_mode text NOT NULL DEFAULT 'hybrid'
    CHECK (operating_mode IN ('templates_only', 'gemini_ai', 'hybrid')),
  ADD COLUMN last_connected_at timestamptz,
  ADD COLUMN last_tested_at timestamptz,
  ADD COLUMN last_connection_error text;

-- Migration 046 predates native Gemini and constrains both tables.
ALTER TABLE public.ai_configs
  DROP CONSTRAINT ai_configs_provider_check,
  ADD CONSTRAINT ai_configs_provider_check
    CHECK (provider IN ('openai', 'anthropic', 'openai_compatible', 'gemini')),
  ADD CONSTRAINT ai_configs_gemini_mode_check
    CHECK (operating_mode <> 'gemini_ai' OR provider = 'gemini');

ALTER TABLE public.ai_usage_log
  DROP CONSTRAINT ai_usage_log_provider_check,
  ADD CONSTRAINT ai_usage_log_provider_check
    CHECK (provider IN ('openai', 'anthropic', 'openai_compatible', 'gemini'));

DROP POLICY IF EXISTS ai_configs_select ON public.ai_configs;
DROP POLICY IF EXISTS ai_configs_insert ON public.ai_configs;
DROP POLICY IF EXISTS ai_configs_update ON public.ai_configs;
DROP POLICY IF EXISTS ai_configs_delete ON public.ai_configs;
REVOKE ALL ON public.ai_configs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_configs TO service_role;
