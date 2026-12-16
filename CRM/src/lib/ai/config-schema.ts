import type { SupabaseClient } from '@supabase/supabase-js'
import type { OperatingMode } from './operating-mode'
import type { AiProvider } from './types'

interface AiConfigRow {
  id: string
  updated_at: string
  provider: AiProvider
  model: string
  base_url: string | null
  api_key: string | null
  embeddings_api_key: string | null
  system_prompt: string | null
  is_active: boolean
  auto_reply_enabled: boolean
  auto_reply_max_per_conversation: number
  handoff_agent_id: string | null
  operating_mode?: OperatingMode
  last_tested_at?: string | null
  last_connected_at?: string | null
  last_connection_error?: string | null
  target_margin_pct?: number | null
  min_margin_pct?: number | null
  max_markup_pct?: number | null
}

const baseColumns = 'id, updated_at, provider, model, base_url, api_key, embeddings_api_key, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id'
const modeColumns = ['operating_mode', 'last_tested_at', 'last_connected_at', 'last_connection_error'] as const

export const AI_SCHEMA_DRIFT = 'AI_SCHEMA_DRIFT'

function missingColumn(error: { code?: string; message?: string } | null, column: string): boolean {
  return !!error && (error.code === '42703' || error.code === 'PGRST204') &&
    new RegExp(`\\b${column}\\b`).test(error.message ?? '')
}

function drift() {
  return {
    data: null,
    error: { code: AI_SCHEMA_DRIFT, message: 'AI configuration schema is incomplete.' },
    supportsOperatingModes: false,
  }
}

export async function readAiConfig(db: SupabaseClient, accountId: string) {
  const select = (columns: string) => db.from('ai_configs').select(columns)
    .eq('account_id', accountId).maybeSingle<AiConfigRow>()
  const current = await select(`${baseColumns}, ${modeColumns.join(', ')}`)
  if (!current.error) return { ...current, supportsOperatingModes: true }
  if (missingColumn(current.error, 'handoff_agent_id')) return drift()
  if (!modeColumns.some((column) => missingColumn(current.error, column))) {
    return { ...current, supportsOperatingModes: false }
  }

  // Migration 075 adds all four columns atomically. A legacy database lacks
  // every one of them; a subset indicates schema drift, not a legacy schema.
  const legacy = await select(baseColumns)
  if (legacy.error) {
    return missingColumn(legacy.error, 'handoff_agent_id')
      ? drift()
      : { ...legacy, supportsOperatingModes: false }
  }
  for (const column of modeColumns) {
    const probe = await select(column)
    if (!missingColumn(probe.error, column)) {
      return probe.error ? { ...probe, supportsOperatingModes: false } : drift()
    }
  }
  return { ...legacy, supportsOperatingModes: false }
}
