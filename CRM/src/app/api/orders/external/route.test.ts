import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

const h = vi.hoisted(() => ({ auth: vi.fn(), search: vi.fn() }))
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.auth,
  toErrorResponse: () => Response.json({ error: 'Unauthorized' }, { status: 401 }),
}))
vi.mock('@/lib/sync/crm-integration', () => ({ searchExternalOrders: h.search }))

const get = (query = '') => GET(new Request('https://fixture.invalid/api/orders/external' + query))

beforeEach(() => {
  vi.resetAllMocks()
  h.auth.mockResolvedValue({ accountId: 'account-fixture', supabase: 'db-fixture' })
  h.search.mockResolvedValue([])
})

describe('Core orders read', () => {
  it('scopes the query to the current account and responds with the real empty result', async () => {
    const response = await get('?q=Core-A&limit=5')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ data: { orders: [] } })
    expect(h.auth).toHaveBeenCalledWith('viewer')
    expect(h.search).toHaveBeenCalledWith('db-fixture', 'account-fixture', expect.objectContaining({ query: 'Core-A', limit: 5 }))
  })

  it('reports the deployed missing external_orders error as a schema dependency', async () => {
    h.search.mockRejectedValue({ code: 'PGRST205', message: "Could not find the table 'public.external_orders' in the schema cache" })
    const response = await get()
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ code: 'schema_upgrade_required', error: expect.stringContaining('063') })
  })

  it('requires an authenticated account and distinguishes permission failures', async () => {
    h.auth.mockRejectedValueOnce(new Error('unauthorized'))
    expect((await get()).status).toBe(401)
    expect(h.search).not.toHaveBeenCalled()
    h.search.mockRejectedValue({ code: '42501', message: 'private fixture' })
    expect(await (await get()).json()).toMatchObject({ code: 'storage_permission_denied' })
  })
})
