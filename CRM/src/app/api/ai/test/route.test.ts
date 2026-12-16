import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  stored: null as Record<string, unknown> | null,
  updates: [] as Array<{ patch: Record<string, unknown>; filters: Record<string, unknown> }>,
  validateCalls: [] as { provider: string; apiKey: string; baseUrl: string | null }[],
  missingColumns: [] as string[],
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
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    role: 'admin',
  }),
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: 403,
  }),
}))

vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: (columns: string) => ({
        eq: () => ({ maybeSingle: async () => {
          const missing = columns.split(',').map((value) => value.trim()).find((value) => h.missingColumns.includes(value))
          return missing
            ? { data: null, error: { code: '42703', message: `column ai_configs.${missing} does not exist` } }
            : { data: h.stored, error: null }
        } }),
      }),
      update: (patch: Record<string, unknown>) => ({
        match: async (filters: Record<string, unknown>) => {
          h.updates.push({ patch, filters })
          return { error: null }
        },
      }),
    }),
  }),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (value: string) => `plain:${value}`,
}))

vi.mock('@/lib/ai/validate', () => ({
  validateAiCredentials: async (cfg: { provider: string; apiKey: string; baseUrl: string | null }) => {
    h.validateCalls.push({ provider: cfg.provider, apiKey: cfg.apiKey, baseUrl: cfg.baseUrl })
    if (cfg.apiKey === 'reject-me' || cfg.apiKey === 'plain:reject-me') throw new AiError('secret echoed here: reject-me', { code: 'invalid_key' })
  },
}))

import { AiError } from '@/lib/ai/types'
import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function post(body: Record<string, unknown>) {
  return POST(
    new Request('http://t/api/ai/test', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.validateCalls = []
  h.updates = []
  h.missingColumns = []
  h.stored = {
    api_key: 'enc-key',
    provider: 'openai_compatible',
    base_url: 'https://8.8.8.8/v1',
  }
})

describe('POST /api/ai/test stored key reuse', () => {
  it('reuses the stored key against the stored endpoint', async () => {
    const res = await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://8.8.8.8/v1/' })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toEqual([
      { provider: 'openai_compatible', apiKey: 'plain:enc-key', baseUrl: 'https://8.8.8.8/v1/' },
    ])
  })

  it('never sends the stored key to a different base URL', async () => {
    const res = await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://1.1.1.1/v1' })
    expect(res.status).toBe(400)
    expect(h.validateCalls).toHaveLength(0)
  })

  it('never sends the stored key to a different provider', async () => {
    const res = await post({ provider: 'openai', model: 'gpt-4o-mini' })
    expect(res.status).toBe(400)
    expect(h.validateCalls).toHaveLength(0)
  })

  it('accepts a freshly entered key for a new base URL', async () => {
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
  })
})

describe('Gemini connection testing', () => {
  it('uses the saved Gemini key and records the outcome for that configuration version', async () => {
    h.stored = { id: 'cfg', updated_at: 'version', provider: 'gemini', model: 'gemini-test', api_key: 'stored', operating_mode: 'gemini_ai' }
    const res = await post({ operating_mode: 'gemini_ai', provider: 'gemini', model: 'gemini-test' })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toEqual([{ provider: 'gemini', apiKey: 'plain:stored', baseUrl: null }])
    expect(h.updates).toEqual([{
      filters: { account_id: 'acc-1', id: 'cfg', updated_at: 'version' },
      patch: { last_connection_error: null, last_connected_at: res.body.tested_at, last_tested_at: res.body.tested_at },
    }])
  })

  it('redacts provider errors and leaves saved status alone for a candidate key', async () => {
    const res = await post({ operating_mode: 'gemini_ai', provider: 'gemini', model: 'gemini-test', api_key: 'reject-me' })
    expect(res.status).toBe(400)
    expect(res.body.code).toBe('invalid_key')
    expect(JSON.stringify(res.body)).not.toContain('reject-me')
    expect(h.updates).toHaveLength(0)
  })

  it('rejects a connection test in Templates Only before calling a provider', async () => {
    const res = await post({ operating_mode: 'templates_only', provider: 'gemini', model: 'gemini-test', api_key: 'candidate' })
    expect(res.status).toBe(400)
    expect(h.validateCalls).toHaveLength(0)
  })

  it('reports a rejected stored key without exposing it in the response', async () => {
    h.stored = { id: 'cfg', updated_at: 'version', provider: 'gemini', model: 'gemini-test', api_key: 'reject-me', operating_mode: 'gemini_ai' }
    const res = await post({ operating_mode: 'gemini_ai', provider: 'gemini', model: 'gemini-test' })
    expect(res).toMatchObject({ status: 400, body: { code: 'invalid_key' } })
    expect(JSON.stringify(res.body)).not.toContain('reject-me')
  })

  it('tests a stored legacy key without writing 075 status fields', async () => {
    h.missingColumns = ['operating_mode', 'last_tested_at', 'last_connected_at', 'last_connection_error']
    h.stored = { ...h.stored, id: 'cfg', updated_at: 'version', model: 'm' }
    const res = await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://8.8.8.8/v1' })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toHaveLength(1)
    expect(h.updates).toHaveLength(0)
  })

  it.each([['operating_mode'], ['handoff_agent_id']])('reports partial schema drift with %s missing', async (column) => {
    h.missingColumns = [column]
    const res = await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://8.8.8.8/v1' })
    expect(res).toMatchObject({ status: 503, body: { code: 'ai_schema_drift' } })
    expect(h.validateCalls).toHaveLength(0)
    expect(h.updates).toHaveLength(0)
  })
})
