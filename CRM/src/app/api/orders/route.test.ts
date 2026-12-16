import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './route'

const h = vi.hoisted(() => ({ role: vi.fn(), filters: [] as [string, string][] }))
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.role,
  toErrorResponse: () => Response.json({ error: 'Forbidden' }, { status: 403 }),
}))

beforeEach(() => { h.role.mockReset(); h.filters = [] })

describe('Core order boundary', () => {
  it('fails closed for agents before fetching Core or writing a CRM order', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    try {
      h.role.mockResolvedValue({ supabase: { from: () => { throw new Error('No writes allowed') } } })
      const result = await POST()
      expect(result.status).toBe(503)
      expect(await result.json()).toMatchObject({ code: 'order_creation_disabled' })
      expect(h.role).toHaveBeenCalledWith('agent')
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })

  it('requires agent access to initiate and scopes read lookups to the authenticated account', async () => {
    h.role.mockRejectedValueOnce(new Error('Permission denied'))
    expect((await POST()).status).toBe(403)
    const query = {
      select: () => query,
      eq: (key: string, value: string) => { h.filters.push([key, value]); return query },
      maybeSingle: async () => ({ data: null, error: null }),
    }
    h.role.mockResolvedValue({ accountId: 'account-a', supabase: { from: () => query } })
    const result = await GET(new Request('http://localhost/api/orders?correlationId=core-a'))
    expect(result.status).toBe(200)
    expect(h.filters).toEqual([['account_id', 'account-a'], ['source_document_id', 'core-a']])
  })
})
