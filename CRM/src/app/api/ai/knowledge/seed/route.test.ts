import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  checkRateLimit: vi.fn(),
  loadEmbeddingsKey: vi.fn(),
  seedDefaultKnowledgeForAccount: vi.fn(),
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: mocks.requireRole,
  toErrorResponse: vi.fn((err: unknown) => {
    const status =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status: number }).status)
        : 500
    const message = err instanceof Error ? err.message : 'Internal error'
    return new Response(JSON.stringify({ error: message }), { status })
  }),
}))

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: mocks.checkRateLimit,
  rateLimitResponse: vi.fn(() => new Response('Rate limited', { status: 429 })),
  RATE_LIMITS: { adminAction: {} },
}))

vi.mock('@/lib/ai/config', () => ({
  loadEmbeddingsKey: mocks.loadEmbeddingsKey,
}))

vi.mock('@/lib/ai/default-knowledge', () => ({
  seedDefaultKnowledgeForAccount: mocks.seedDefaultKnowledgeForAccount,
}))

import { POST } from './route'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'

describe('POST /api/ai/knowledge/seed', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.checkRateLimit.mockReturnValue({ success: true })
    mocks.loadEmbeddingsKey.mockResolvedValue({ key: 'sk-embed', corrupt: false })
  })

  it('rejects non-admin callers via requireRole("admin")', async () => {
    mocks.requireRole.mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }))

    const res = await POST()
    expect(res.status).toBe(403)
    expect(mocks.seedDefaultKnowledgeForAccount).not.toHaveBeenCalled()
  })

  it('seeds default knowledge for the authenticated account', async () => {
    const fakeSupabase = {}
    mocks.requireRole.mockResolvedValue({
      supabase: fakeSupabase,
      accountId: ACCOUNT_ID,
      userId: USER_ID,
      role: 'admin',
      account: { id: ACCOUNT_ID, name: 'Electrody' },
    })
    mocks.seedDefaultKnowledgeForAccount.mockResolvedValue({
      seeded: 3,
      skipped: 0,
      documentIds: ['d1', 'd2', 'd3'],
      errors: [],
    })

    const res = await POST()
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.success).toBe(true)
    expect(json.seeded).toBe(3)
    expect(mocks.seedDefaultKnowledgeForAccount).toHaveBeenCalledWith(fakeSupabase, {
      accountId: ACCOUNT_ID,
      userId: USER_ID,
      embeddingsApiKey: 'sk-embed',
    })
  })
})
