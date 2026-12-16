import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  stored: null as Record<string, unknown> | null,
  validateCalls: [] as { provider: string; apiKey: string; baseUrl: string | null }[],
  updates: [] as Record<string, unknown>[],
  inserts: [] as Record<string, unknown>[],
  matches: [] as Record<string, unknown>[],
  conflict: false,
  legacy: false,
  authenticated: true,
  missingColumns: [] as string[],
  memberId: null as string | null,
  memberFilters: [] as Array<[string, string]>,
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => ({ accountId: 'acc-1' }),
  requireRole: async () => {
    if (!h.authenticated) throw new Error('Forbidden')
    return { accountId: 'acc-1', userId: 'user-1', role: 'admin', supabase: {
      from: () => ({ select: () => ({ eq: (field: string, value: string) => {
        h.memberFilters.push([field, value])
        return { eq: (nextField: string, nextValue: string) => {
          h.memberFilters.push([nextField, nextValue])
          return { maybeSingle: async () => ({ data: h.memberId === nextValue ? { user_id: nextValue } : null, error: null }) }
        } }
      } }) }),
    } }
  },
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: 403,
  }),
}))

vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: (columns: string) => ({
        eq: () => ({
          maybeSingle: async () => {
            const absent = h.legacy
              ? ['operating_mode', 'last_tested_at', 'last_connected_at', 'last_connection_error']
              : h.missingColumns
            const missing = columns.split(',').map((value) => value.trim()).find((value) => absent.includes(value))
            return missing
              ? { data: null, error: { code: '42703', message: `column ai_configs.${missing} does not exist` } }
              : { data: h.stored, error: null }
          },
        }),
      }),
      insert: async (row: Record<string, unknown>) => {
        h.inserts.push(row)
        return { error: null }
      },
      update: (patch: Record<string, unknown>) => ({
        match: (filters: Record<string, unknown>) => ({
          select: () => ({
            maybeSingle: async () => {
              h.matches.push(filters)
              h.updates.push(patch)
              return { data: h.conflict ? null : { id: 'cfg-1' }, error: null }
            },
          }),
        }),
      }),
    }),
  }),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  EncryptionConfigurationError: class extends Error {},
  requireEncryptionKey: () => Buffer.alloc(32),
  decrypt: (value: string) => `plain:${value}`,
  encrypt: (value: string) => `enc:${value}`,
}))

vi.mock('@/lib/ai/validate', () => ({
  validateAiCredentials: async (cfg: { provider: string; apiKey: string; baseUrl: string | null }) => {
    h.validateCalls.push({ provider: cfg.provider, apiKey: cfg.apiKey, baseUrl: cfg.baseUrl })
  },
}))

vi.mock('@/lib/ai/embeddings', () => ({
  embedTexts: async () => [],
}))

import { GET, POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function post(body: Record<string, unknown>) {
  return POST(
    new Request('http://t/api/ai/config', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.validateCalls = []
  h.updates = []
  h.inserts = []
  h.matches = []
  h.conflict = false
  h.legacy = false
  h.authenticated = true
  h.missingColumns = []
  h.memberId = null
  h.memberFilters = []
  h.stored = {
    id: 'cfg-1',
    updated_at: '2026-12-09T00:00:00Z',
    provider: 'openai_compatible',
    model: 'm',
    base_url: 'https://8.8.8.8/v1',
    api_key: 'enc-key',
  }
})

describe('POST /api/ai/config stored key reuse', () => {
  it('accepts a newly configured Gemini key and model', async () => {
    const res = await post({ provider: 'gemini', model: 'gemini-3.8-flash', api_key: 'gemini-test-key' })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toEqual([{ provider: 'gemini', apiKey: 'gemini-test-key', baseUrl: null }])
    expect(h.updates[0]).toMatchObject({ provider: 'gemini', model: 'gemini-3.8-flash', api_key: 'enc:gemini-test-key' })
  })

  it('keeps the stored key when only non-credential fields change', async () => {
    const res = await post({
      provider: 'openai_compatible',
      model: 'm',
      base_url: 'https://8.8.8.8/v1',
      system_prompt: 'Be brief',
    })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toHaveLength(0)
    expect(h.updates).toHaveLength(1)
    expect(h.updates[0]).not.toHaveProperty('api_key')
  })

  it('reuses the stored key when the model changes on the same endpoint', async () => {
    const res = await post({ provider: 'openai_compatible', model: 'm2', base_url: 'https://8.8.8.8/v1/' })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toEqual([
      { provider: 'openai_compatible', apiKey: 'plain:enc-key', baseUrl: 'https://8.8.8.8/v1/' },
    ])
  })

  it('refuses to move the stored key to a new base URL', async () => {
    const res = await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://1.1.1.1/v1' })
    expect(res.status).toBe(400)
    expect(h.validateCalls).toHaveLength(0)
    expect(h.updates).toHaveLength(0)
  })

  it('refuses to move the stored key to a new provider', async () => {
    const res = await post({ provider: 'anthropic', model: 'claude' })
    expect(res.status).toBe(400)
    expect(h.validateCalls).toHaveLength(0)
    expect(h.updates).toHaveLength(0)
  })

  it('saves a new base URL together with a freshly entered key', async () => {
    const res = await post({
      provider: 'openai_compatible',
      model: 'm',
      base_url: 'https://1.1.1.1/v1',
      api_key: 'new-key',
    })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toEqual([
      { provider: 'openai_compatible', apiKey: 'new-key', baseUrl: 'https://1.1.1.1/v1' },
    ])
    expect(h.updates[0]).toMatchObject({ base_url: 'https://1.1.1.1/v1', api_key: 'enc:new-key' })
  })
})

describe('account operating mode', () => {
  it('creates Templates Only settings without an API key or provider request', async () => {
    h.stored = null
    const res = await post({ operating_mode: 'templates_only', is_active: true, auto_reply_enabled: true })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toHaveLength(0)
    expect(h.inserts).toEqual([expect.objectContaining({
      account_id: 'acc-1', provider: 'gemini',
      api_key: null, operating_mode: 'templates_only', is_active: false, auto_reply_enabled: false,
    })])
  })

  it('preserves provider credentials when pausing generation', async () => {
    const res = await post({ operating_mode: 'templates_only', provider: 'gemini' })
    expect(res.status).toBe(200)
    expect(h.updates[0]).toMatchObject({
      provider: 'openai_compatible', base_url: 'https://8.8.8.8/v1',
    })
    expect(h.updates[0]).not.toHaveProperty('api_key')
    expect(h.validateCalls).toHaveLength(0)
  })

  it('rejects a different provider for Gemini AI mode', async () => {
    const res = await post({ operating_mode: 'gemini_ai', provider: 'anthropic', model: 'claude', api_key: 'key' })
    expect(res.status).toBe(400)
    expect(h.validateCalls).toHaveLength(0)
  })

  it('rejects a stale write after checking the saved credential snapshot', async () => {
    h.conflict = true
    const res = await post({ operating_mode: 'templates_only' })
    expect(res.status).toBe(409)
    expect(h.matches).toEqual([{ account_id: 'acc-1', id: 'cfg-1', updated_at: h.stored?.updated_at }])
  })

  it('returns key presence flags to members without returning either encrypted key', async () => {
    h.stored = { provider: 'gemini', api_key: 'encrypted-gemini', embeddings_api_key: 'encrypted-embeddings' }
    const res = await GET() as unknown as { status: number; body: Record<string, unknown> }
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ configured: true, provider: 'gemini', has_key: true, has_embeddings_key: true, operating_mode: 'hybrid', supports_operating_modes: true })
  })
})

describe('migration 075 compatibility', () => {
  it('reads and updates legacy providers without writing mode columns', async () => {
    h.legacy = true
    const response = await GET() as unknown as { body: Record<string, unknown> }
    expect(response.body).toMatchObject({ supports_operating_modes: false, has_key: true })
    const save = await post({ system_prompt: 'Brief', api_key: '  ' })
    expect(save.status).toBe(200)
    expect(h.updates[0]).not.toHaveProperty('operating_mode')
    expect(h.updates[0]).not.toHaveProperty('api_key')
  })

  it('reports the schema requirement before Gemini validation or writes', async () => {
    h.legacy = true
    const save = await post({ provider: 'gemini', operating_mode: 'gemini_ai', model: 'gemini-test', api_key: 'key' })
    expect(save).toMatchObject({ status: 503, body: { code: 'ai_schema_upgrade_required' } })
    expect(h.validateCalls).toHaveLength(0)
    expect(h.updates).toHaveLength(0)
  })

  it('rejects unauthorized saves and unsupported providers before any write', async () => {
    h.authenticated = false
    expect((await post({})).status).toBe(403)
    h.authenticated = true
    expect((await post({ provider: 'unsupported' })).status).toBe(400)
    expect(h.updates).toHaveLength(0)
  })

  it('reports partial schema drift without saving', async () => {
    h.missingColumns = ['operating_mode']
    const response = await GET() as unknown as { status: number; body: Record<string, unknown> }
    expect(response).toMatchObject({ status: 503, body: { code: 'ai_schema_drift' } })
    expect((await post({ system_prompt: 'Brief' })).status).toBe(503)
    expect(h.updates).toHaveLength(0)
  })
})

describe('persisted operating modes and handoff target', () => {
  it.each(['templates_only', 'gemini_ai', 'hybrid'])('reads and writes %s', async (mode) => {
    h.stored = { ...h.stored, provider: 'gemini', model: 'gemini-test', base_url: null,
      operating_mode: mode, api_key: 'encrypted-key' }
    const read = await GET() as unknown as { body: Record<string, unknown> }
    expect(read.body).toMatchObject({ operating_mode: mode, has_key: true })
    expect(JSON.stringify(read.body)).not.toContain('encrypted-key')
    const saved = await post({ operating_mode: mode })
    expect(saved.status).toBe(200)
    expect(h.updates[0]).toMatchObject({ operating_mode: mode })
    expect(h.updates[0]).not.toHaveProperty('api_key')
    expect(h.updates[0]).not.toHaveProperty('handoff_agent_id')
  })

  it('sets and clears a same-account handoff target, preserving it when omitted', async () => {
    h.memberId = 'agent-1'
    expect((await post({ operating_mode: 'templates_only', handoff_agent_id: 'agent-1' })).status).toBe(200)
    expect(h.memberFilters).toEqual([['account_id', 'acc-1'], ['user_id', 'agent-1']])
    expect(h.updates[0]).toMatchObject({ handoff_agent_id: 'agent-1' })
    expect((await post({ operating_mode: 'templates_only', handoff_agent_id: null })).status).toBe(200)
    expect(h.updates[1]).toMatchObject({ handoff_agent_id: null })
    expect((await post({ operating_mode: 'templates_only' })).status).toBe(200)
    expect(h.updates[2]).not.toHaveProperty('handoff_agent_id')
  })

  it('rejects a cross-account handoff target before writing', async () => {
    expect((await post({ operating_mode: 'templates_only', handoff_agent_id: 'other-account-agent' })).status).toBe(400)
    expect(h.updates).toHaveLength(0)
  })
})
