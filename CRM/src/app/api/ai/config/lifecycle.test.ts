import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { __resetRateLimitForTests } from '@/lib/rate-limit'
import { loadAiConfig } from '@/lib/ai/config'
import { validateAiCredentials } from '@/lib/ai/validate'
import { decrypt } from '@/lib/whatsapp/encryption'
import { POST as testConnection } from '../test/route'
import { GET, POST } from './route'

const state = vi.hoisted(() => ({ row: null as Record<string, unknown> | null }))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ accountId: 'account-fixture', userId: 'admin-fixture' }),
  getCurrentAccount: async () => ({ accountId: 'account-fixture' }),
  toErrorResponse: (error: unknown) => { throw error },
}))
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      expect(table).toBe('ai_configs')
      function apply(patch: Record<string, unknown>) {
        state.row = { ...state.row, ...patch }
        return { id: state.row.id }
      }
      return {
        select: () => ({
          eq: (field: string, accountId: string) => {
            expect([field, accountId]).toEqual(['account_id', 'account-fixture'])
            return { maybeSingle: async () => ({ data: state.row, error: null }) }
          },
        }),
        insert: async (row: Record<string, unknown>) => {
          apply({ ...row, id: 'config-fixture', updated_at: 'version-fixture' })
          return { error: null }
        },
        update: (patch: Record<string, unknown>) => ({
          match: (filters: Record<string, unknown>) => {
            expect(filters).toMatchObject({ account_id: 'account-fixture', id: 'config-fixture' })
            const data = apply(patch)
            return { error: null, select: () => ({ maybeSingle: async () => ({ data, error: null }) }) }
          },
        }),
      }
    },
  }),
}))

import { supabaseAdmin } from '@/lib/ai/admin-client'

const key = 'synthetic-test-key'
const requestFields = { provider: 'gemini', model: 'gemini-test-model', operating_mode: 'gemini_ai', is_active: true }
const request = (body: Record<string, unknown>) => new Request('http://localhost/api/ai/config', {
  method: 'POST', body: JSON.stringify(body),
})

const provider = vi.fn()
beforeEach(() => {
  __resetRateLimitForTests()
  state.row = null
  vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32))
  provider.mockReset()
  provider.mockImplementation(async () => Response.json({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }))
  vi.stubGlobal('fetch', provider)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('AI credentials from Settings to provider', () => {
  it('encrypts on save, uses the server key, and updates settings without overwriting it', async () => {
    expect((await POST(request({ ...requestFields, api_key: key }))).status).toBe(200)
    const ciphertext = state.row?.api_key as string
    expect(ciphertext).not.toContain(key)
    expect(ciphertext.split(':')).toHaveLength(3)
    expect(decrypt(ciphertext)).toBe(key)
    const response = await GET()
    const metadata = await response.json()
    expect(metadata).toMatchObject({ has_key: true, operating_mode: 'gemini_ai', last_connected_at: expect.any(String) })
    expect(JSON.stringify(metadata)).not.toContain(key)
    expect(JSON.stringify(metadata)).not.toContain(ciphertext)

    expect((await POST(request({ system_prompt: 'Be brief' }))).status).toBe(200)
    expect((await POST(request({ api_key: '  ' }))).status).toBe(200)
    expect(state.row?.api_key).toBe(ciphertext)
    expect(state.row?.is_active).toBe(true)
    const config = await loadAiConfig(supabaseAdmin() as SupabaseClient, 'account-fixture')
    expect(config?.apiKey).toBe(key)
    await validateAiCredentials(config!)
    expect((await testConnection(request(requestFields))).status).toBe(200)
    for (const [url, options] of provider.mock.calls) {
      expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:generateContent')
      expect(options.headers['x-goog-api-key']).toBe(key)
      expect(options.redirect).toBe('error')
    }

    expect((await POST(request({ api_key: 'replacement-fixture' }))).status).toBe(200)
    expect(decrypt(state.row?.api_key as string)).toBe('replacement-fixture')
  })

  it('reports invalid ciphertext and missing encryption configuration without writing or calling Gemini', async () => {
    vi.stubEnv('ENCRYPTION_KEY', '')
    const missing = await POST(request({ ...requestFields, api_key: key }))
    expect(missing.status).toBe(503)
    expect(await missing.json()).toMatchObject({ code: 'encryption_not_configured' })
    expect(state.row).toBeNull()
    vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32))
    state.row = { ...requestFields, id: 'config-fixture', api_key: 'invalid-fixture', updated_at: 'version-fixture' }
    const corrupt = await POST(request(requestFields))
    expect(await corrupt.json()).toMatchObject({ code: 'key_decrypt_failed' })
    expect(provider).not.toHaveBeenCalled()
  })

  it.each([
    ['invalid_key', () => Response.json({ error: { message: key } }, { status: 401 })],
    ['timeout', () => { throw new DOMException(key, 'TimeoutError') }],
    ['network_error', () => { throw new TypeError(key) }],
  ])('sanitizes Gemini %s and leaves the key unsaved', async (code, failure) => {
    provider.mockImplementationOnce(failure)
    const response = await POST(request({ ...requestFields, api_key: key }))
    expect(response.status).toBe(400)
    const result = await response.json()
    expect(result.code).toBe(code)
    expect(JSON.stringify(result)).not.toContain(key)
    expect(state.row).toBeNull()
  })
})
