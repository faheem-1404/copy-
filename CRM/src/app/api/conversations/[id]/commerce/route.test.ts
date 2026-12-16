import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './route'

const h = vi.hoisted(() => ({
  owned: true, legacy: false, filters: [] as [string, string][],
  load: vi.fn(), save: vi.fn(), aiConfig: vi.fn(), context: vi.fn(), search: vi.fn(), live: vi.fn(), confirm: vi.fn(), admin: vi.fn(),
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'account', supabase: { from: (name: string) => {
      let selected = ''
      const query = {
        select: (fields: string) => {
          selected = fields
          return query
        },
        eq: (key: string, value: string) => { h.filters.push([key, value]); return query },
        not: () => query, order: () => query, limit: () => query,
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(resolve(
          h.legacy && name === 'crm_bom_revisions'
            ? { error: { code: 'PGRST205', message: 'Table public.crm_bom_revisions is missing' } }
            : h.legacy && name === 'crm_quotes' && selected.includes('confirmation_message_id')
              ? { error: { code: '42703', message: 'column confirmation_message_id does not exist' } }
              : { data: name === 'crm_quotes' && h.legacy ? [{ id, quote_version: 1 }] : [], error: null },
        )),
        maybeSingle: async () => ({ data: name === 'messages'
          ? { id: 'signed-message', content_text: 'Confirm quote version 2' }
          : h.owned ? { id } : null }),
      }
      return query
    } },
  }),
  toErrorResponse: () => new Response(null, { status: 500 }),
}))
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: h.aiConfig }))
vi.mock('@/lib/ai/context', () => ({ buildConversationContext: h.context }))
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: h.admin }))
vi.mock('@/lib/ai/conversation-state', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/ai/conversation-state')>(),
  loadConversationAiState: h.load, saveConversationAiState: h.save,
}))
vi.mock('@/lib/catalog/search', () => ({ searchWorkbookCatalog: h.search }))
vi.mock('@/lib/catalog/core-live', () => ({ getCoreLiveProducts: h.live }))
vi.mock('@/lib/ai/tools/confirm-quote', () => ({ executeConfirmQuote: h.confirm }))

const id = '00000000-0000-4000-8000-000000000001'
const post = (data: Record<string, unknown>) => POST(new Request('http://localhost', {
  method: 'POST', body: JSON.stringify(data),
}), { params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.resetAllMocks()
  h.owned = true
  h.legacy = false
  h.filters = []
  h.load.mockResolvedValue({ version: 1, tableAvailable: true, state: {
    draftBomItems: [], selectedProducts: [], pendingQuestions: [],
  } })
  h.search.mockResolvedValue({ matches: [{ masterProductId: 'master-part', websiteProductId: 'core-part', name: 'Part', reviewRequired: false }] })
  h.live.mockResolvedValue(new Map([['core-part', { enabled: true, sku: 'SKU', name: 'Core verified part' }]]))
  h.save.mockResolvedValue({ ok: true, version: 2 })
})

describe('Inbox commerce actions', () => {
  it('scopes the conversation before constructing the service client', async () => {
    h.owned = false
    expect((await post({ action: 'add' })).status).toBe(404)
    expect(h.filters).toContainEqual(['account_id', 'account'])
    expect(h.admin).not.toHaveBeenCalled()
  })
  it('adds only the confirmed Core mapping to an unchanged BOM', async () => {
    expect((await post({ action: 'add', productId: 'master-part', quantity: 2, version: 1 })).status).toBe(200)
    expect(h.live).toHaveBeenCalledWith(['core-part'])
    expect(h.save.mock.calls[0]?.[4]).toMatchObject({ draftBomItems: [{
      matchedProductId: 'master-part', websiteProductId: 'core-part', quantity: 2, name: 'Core verified part',
    }] })
  })
  it('rejects stale versions and unverified Core products without writing', async () => {
    expect((await post({ action: 'add', productId: 'master-part', quantity: 2, version: 0 })).status).toBe(409)
    h.live.mockResolvedValue(new Map())
    expect((await post({ action: 'add', productId: 'master-part', quantity: 2, version: 1 })).status).toBe(422)
    expect(h.save).not.toHaveBeenCalled()
  })
  it('replaces a missing requirement in one save with the originally requested quantity', async () => {
    h.load.mockResolvedValue({ version: 1, tableAvailable: true, state: {
      draftBomItems: [{ matchedProductId: null, name: 'Unknown part', quantity: 8 }], selectedProducts: [],
    } })
    expect((await post({ action: 'replace', itemIndex: 0, productId: 'master-part', version: 1 })).status).toBe(200)
    expect(h.save.mock.calls[0]?.[4]).toMatchObject({ draftBomItems: [{
      matchedProductId: 'master-part', quantity: 8,
    }] })
  })
  it('provides customer excerpts when template-only mode has no Gemini configuration', async () => {
    h.aiConfig.mockResolvedValue(null)
    h.context.mockResolvedValue([{ role: 'user', content: 'I need an outdoor temperature sensor.' }])
    const response = await post({ action: 'summarize' })
    expect(await response.json()).toMatchObject({ data: {
      source: 'customer_excerpts', summary: '• I need an outdoor temperature sensor.',
    } })
  })
  it('passes only stored customer evidence to the confirmation tool', async () => {
    h.confirm.mockResolvedValue({ ok: true, data: { status: 'confirmed' } })
    const response = await post({ action: 'confirm_quote', quoteId: id, quoteVersion: 2, latestCustomerMessage: 'browser text' })
    expect(response.status).toBe(200)
    expect(h.confirm).toHaveBeenCalledWith({ quoteId: id, quoteVersion: 2 }, expect.objectContaining({
      confirmationMessageId: 'signed-message', latestCustomerMessage: 'Confirm quote version 2',
    }))
  })
})

describe('Inbox commerce reads', () => {
  const get = () => GET(new Request('http://localhost'), { params: Promise.resolve({ id }) })

  it('returns a true empty state for an owned conversation with available storage', async () => {
    const response = await get()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ data: { version: 1, items: [], questions: [], quotes: [], history: [], readOnly: false } })
  })

  it('retains legacy quotations while refusing BOM edits until revisions are available', async () => {
    h.legacy = true
    const response = await get()
    expect(await response.json()).toMatchObject({ data: { history: null, readOnly: true, quotes: [{ id, quote_version: 1 }] } })
    const write = await post({ action: 'add_requirement', version: 1, name: 'Part', quantity: 1 })
    expect(write.status).toBe(503)
    expect(await write.json()).toMatchObject({ code: 'schema_upgrade_required' })
    expect(h.admin).not.toHaveBeenCalled()
    expect(h.save).not.toHaveBeenCalled()
  })

  it('does not present a denied BOM read as an empty BOM', async () => {
    h.load.mockResolvedValue({ tableAvailable: false })
    expect((await get()).status).toBe(503)
  })
})
