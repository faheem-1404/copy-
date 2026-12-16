import { describe, expect, it, beforeEach, vi } from 'vitest'
import { GET, PATCH } from './route'

const h = vi.hoisted(() => ({ auth: vi.fn(), rpc: vi.fn(), selectResult: vi.fn(), filter: vi.fn() }))
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.auth, toErrorResponse: () => new Response(null, { status: 403 }),
}))
const id = '00000000-0000-4000-8000-000000000001'
const patch = (data: Record<string, unknown>) => PATCH(new Request('http://localhost', {
  method: 'PATCH', body: JSON.stringify(data),
}), { params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.resetAllMocks()
  const query = { eq: (...args: unknown[]) => { h.filter(...args); return query }, maybeSingle: h.selectResult }
  h.auth.mockResolvedValue({ accountId: 'account', supabase: { rpc: h.rpc, from: () => ({ select: () => query }) } })
  h.selectResult.mockResolvedValue({ data: { enquiry_type: null, enquiry_issue_flagged: false }, error: null })
  h.rpc.mockResolvedValue({ data: { id }, error: null })
})

describe('conversation enquiry changes', () => {
  it('writes the enquiry and follow-up note in one account-scoped call', async () => {
    const fields = { enquiry_type: 'delivery', enquiry_issue_flagged: true, follow_up_note: 'Check latest dispatch' }
    expect((await patch(fields)).status).toBe(200)
    expect(h.auth).toHaveBeenCalledWith('agent')
    expect(h.rpc).toHaveBeenCalledWith('save_conversation_enquiry', {
      p_account: 'account', p_conversation: id, p_patch: fields,
    })
  })
  it('rejects malformed and privileged fields before querying the database', async () => {
    expect((await patch({ enquiry_issue_flagged: 'true' })).status).toBe(400)
    expect((await patch({ follow_up_note: 1 })).status).toBe(400)
    expect((await patch({ account_id: 'other' })).status).toBe(400)
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

describe('enquiry read diagnostics', () => {
  const get = () => GET(new Request('http://localhost'), { params: Promise.resolve({ id }) })

  it('returns an unclassified existing conversation and scopes the read', async () => {
    const response = await get()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ data: { enquiry_type: null, enquiry_issue_flagged: false } })
    expect(h.filter.mock.calls).toEqual([['account_id', 'account'], ['id', id]])
  })

  it('distinguishes an inaccessible conversation from absent schema', async () => {
    h.selectResult.mockResolvedValue({ data: null, error: null })
    expect((await get()).status).toBe(404)
    h.selectResult.mockResolvedValue({ error: { code: '42703', message: 'column enquiry_type does not exist' } })
    const response = await get()
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ code: 'schema_upgrade_required', error: expect.stringContaining('067') })
  })
})
