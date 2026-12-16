import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './route'
import { AiError } from '@/lib/ai/types'
import { __resetRateLimitForTests } from '@/lib/rate-limit'
import type { ChatMessage } from '@/lib/ai/types'

const h = vi.hoisted(() => ({
  found: true,
  filters: [] as Array<[string, string]>,
  messages: [] as ChatMessage[],
  load: vi.fn(),
  generate: vi.fn(),
  knowledge: vi.fn(),
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => {
    const query = {
      select: () => query,
      eq: (key: string, value: string) => {
        h.filters.push([key, value])
        return query
      },
      maybeSingle: async () => ({ data: h.found ? { id: 'thread' } : null }),
    }
    return { accountId: 'account', userId: 'agent', supabase: { from: () => query } }
  },
  toErrorResponse: () => Response.json({ error: 'Unexpected error' }, { status: 500 }),
}))
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: h.load }))
vi.mock('@/lib/ai/context', () => ({ buildConversationContext: async () => h.messages }))
vi.mock('@/lib/ai/generate', () => ({ generateReply: h.generate }))
vi.mock('@/lib/ai/knowledge', () => ({ retrieveKnowledge: h.knowledge }))
vi.mock('@/lib/ai/usage', () => ({ logAiUsage: vi.fn() }))

function suggest() {
  return POST(new Request('http://localhost/api/ai/draft', {
    method: 'POST', body: JSON.stringify({ conversation_id: 'thread' }),
  }))
}

beforeEach(() => {
  vi.resetAllMocks()
  __resetRateLimitForTests()
  h.found = true
  h.filters = []
  h.messages = [{ role: 'user', content: 'Help me choose a microcontroller' }]
  h.knowledge.mockResolvedValue([])
  h.generate.mockResolvedValue({ text: 'Which sensors do you plan to use?' })
})

describe('Inbox reply suggestions', () => {
  it('returns a template with no key and makes no provider request', async () => {
    h.load.mockResolvedValue(null)
    const response = await suggest()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ source: 'template', draft: expect.stringContaining('follow up') })
    expect(h.knowledge).not.toHaveBeenCalled()
    expect(h.generate).not.toHaveBeenCalled()
  })

  it('routes a routine tracking request to templates in Hybrid', async () => {
    h.load.mockResolvedValue({ operatingMode: 'hybrid', provider: 'gemini' })
    h.messages = [{ role: 'user', content: 'Can you track my order?' }]
    expect(await (await suggest()).json()).toMatchObject({ source: 'template' })
    expect(h.generate).not.toHaveBeenCalled()
  })

  it.each(['gemini_ai', 'hybrid'])('generates a draft for technical enquiries in %s', async (operatingMode) => {
    h.load.mockResolvedValue({ operatingMode, provider: 'gemini' })
    expect(await (await suggest()).json()).toEqual({ draft: 'Which sensors do you plan to use?', source: 'ai' })
    expect(h.generate).toHaveBeenCalledOnce()
  })

  it('uses a template and safe diagnostic when the provider fails', async () => {
    h.load.mockResolvedValue({ operatingMode: 'gemini_ai', provider: 'gemini' })
    h.generate.mockRejectedValue(new AiError('private-provider-detail', { code: 'rate_limited' }))
    const result = await (await suggest()).json()
    expect(result).toMatchObject({ source: 'template', code: 'rate_limited' })
    expect(JSON.stringify(result)).not.toContain('private-provider-detail')
  })

  it('checks tenant ownership before using credentials', async () => {
    h.found = false
    expect((await suggest()).status).toBe(404)
    expect(h.filters).toContainEqual(['account_id', 'account'])
    expect(h.load).not.toHaveBeenCalled()
  })
})
