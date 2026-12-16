import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  requireRole: vi.fn(),
  rpc: vi.fn(),
}))

vi.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) =>
    ({ body, status: init?.status ?? 200 }) },
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.requireRole,
  toErrorResponse: (error: { status?: number }) =>
    ({ body: { error: 'forbidden' }, status: error.status ?? 500 }),
}))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => ({ status: 429 }),
  RATE_LIMITS: { send: {} },
}))
vi.mock('@/lib/i18n/translate', () => ({ getT: () => (key: string) => key }))

import { POST } from './route'

function resumeRequest() {
  return new Request('http://localhost/api/ai/autoreply/thread-1', {
    method: 'POST', body: JSON.stringify({ paused: false, p_caller_user_id: 'spoofed-owner' }),
  })
}
const context = { params: Promise.resolve({ conversationId: 'thread-1' }) }

beforeEach(() => {
  vi.clearAllMocks()
  h.requireRole.mockResolvedValue({ supabase: { rpc: h.rpc }, accountId: 'account-1', userId: 'owner-1' })
  h.rpc.mockResolvedValue({ data: { resumed: true }, error: null })
})

describe('owner-only AI resume route', () => {
  it('uses the database RPC with account and conversation, never a supplied caller ID', async () => {
    const response = await POST(resumeRequest(), context)
    expect(response).toMatchObject({ status: 200, body: { success: true, paused: false } })
    expect(h.requireRole).toHaveBeenCalledWith('owner')
    expect(h.rpc).toHaveBeenCalledWith('electrody_resume_ai_after_handoff', {
      p_conversation_id: 'thread-1', p_account_id: 'account-1',
    })
  })

  it('rejects an agent before making a database call', async () => {
    h.requireRole.mockRejectedValue({ status: 403 })
    expect(await POST(resumeRequest(), context)).toMatchObject({ status: 403 })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('does not expose a conversation from another account', async () => {
    h.rpc.mockResolvedValue({ data: { resumed: false, error: 'conversation_not_found' }, error: null })
    expect(await POST(resumeRequest(), context)).toMatchObject({ status: 404 })
  })

  it('requires active handoff state', async () => {
    h.rpc.mockResolvedValue({ data: { resumed: false, error: 'not_handed_off' }, error: null })
    expect(await POST(resumeRequest(), context)).toMatchObject({ status: 409 })
  })
})
