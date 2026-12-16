import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AI_SCHEMA_DRIFT, readAiConfig } from './config-schema'

const modeColumns = ['operating_mode', 'last_tested_at', 'last_connected_at', 'last_connection_error']
const row = { id: 'config-id', provider: 'gemini', operating_mode: 'gemini_ai', api_key: 'ciphertext' }

function database(present: string[], failure?: { code: string; message: string }) {
  const selections: string[] = []
  const db = { from: () => ({ select: (columns: string) => {
    selections.push(columns)
    return { eq: () => ({ maybeSingle: async () => {
      if (failure) return { data: null, error: failure }
      const missing = columns.split(',').map((part) => part.trim()).find((column) => !present.includes(column))
      return missing
        ? { data: null, error: { code: '42703', message: `column ai_configs.${missing} does not exist` } }
        : { data: row, error: null }
    } }) }
  } }) } as unknown as SupabaseClient
  return { db, selections }
}

const base = ['id', 'updated_at', 'provider', 'model', 'base_url', 'api_key', 'embeddings_api_key', 'system_prompt', 'is_active', 'auto_reply_enabled', 'auto_reply_max_per_conversation', 'handoff_agent_id']

describe('AI configuration schema detection', () => {
  it('reads all columns on a complete post-075 schema', async () => {
    const { db, selections } = database([...base, ...modeColumns])
    const result = await readAiConfig(db, 'account-id')
    expect(result).toMatchObject({ data: row, error: null, supportsOperatingModes: true })
    expect(selections).toHaveLength(1)
  })

  it('uses the legacy path only when every 075 column is missing', async () => {
    const { db, selections } = database(base)
    const result = await readAiConfig(db, 'account-id')
    expect(result).toMatchObject({ error: null, supportsOperatingModes: false })
    expect(selections).toHaveLength(6)
  })

  it.each([
    ['operating_mode only', [...base, ...modeColumns.filter((column) => column !== 'operating_mode')]],
    ['handoff_agent_id only', [...base.filter((column) => column !== 'handoff_agent_id'), ...modeColumns]],
    ['operating_mode and handoff_agent_id', [...base.filter((column) => column !== 'handoff_agent_id'), ...modeColumns.filter((column) => column !== 'operating_mode')]],
  ])('reports drift when missing %s', async (_label, columns) => {
    const result = await readAiConfig(database(columns).db, 'account-id')
    expect(result.error?.code).toBe(AI_SCHEMA_DRIFT)
    expect(result.data).toBeNull()
  })

  it.each([
    ['database', { code: 'XX000', message: 'database unavailable' }],
    ['permission', { code: '42501', message: 'permission denied' }],
  ])('preserves %s errors without a legacy retry', async (_label, failure) => {
    const { db, selections } = database([...base, ...modeColumns], failure)
    const result = await readAiConfig(db, 'account-id')
    expect(result.error).toEqual(failure)
    expect(selections).toHaveLength(1)
  })
})
