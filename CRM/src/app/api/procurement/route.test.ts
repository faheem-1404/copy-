import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './route'

const h = vi.hoisted(() => ({ requireRole: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/auth/account', () => ({ requireRole: h.requireRole, toErrorResponse: () => new Response(null, { status: 403 }) }))
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({ rpc: h.rpc }) }))
const id = '00000000-0000-4000-8000-000000000001'
const post = (action: string, data: Record<string, unknown>) => POST(new Request('http://localhost/api/procurement', {
  method: 'POST', body: JSON.stringify({ action, requestId: id, data }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  h.requireRole.mockResolvedValue({ accountId: 'account-a', userId: 'actor-a', role: 'agent' })
  h.rpc.mockResolvedValue({ data: { id }, error: null })
})

describe('procurement permissions', () => {
  it('uses only authenticated actor and account IDs', async () => {
    const res = await post('request_purchase', { responseId: id, accountId: 'another-account', actor: 'another-user' })
    expect(res.status).toBe(200)
    expect(h.rpc).toHaveBeenCalledWith('crm_procurement_action', {
      p_account: 'account-a', p_actor: 'actor-a', p_request: id, p_action: 'request_purchase', p_data: { responseId: id },
    })
  })
  it('requires an administrator for approval and recording a supplier order', async () => {
    expect((await post('approve', { purchaseId: id })).status).toBe(403)
    expect((await post('record_order', { purchaseId: id, reference: 'PO evidence' })).status).toBe(403)
    expect(h.rpc).not.toHaveBeenCalled()
  })
  it('returns a conflict when the approved workflow changes', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: '40001' } })
    expect((await post('receive', { purchaseId: id, quantities: { 0: 1 } })).status).toBe(409)
  })
})
