import { beforeEach, describe, expect, it, vi } from 'vitest'
import { seedTemplates } from '@/lib/operational-messages/registry'

const h = vi.hoisted(() => ({ role: 'agent', rows: new Map<string, unknown>(), errors: new Map<string, unknown>(), filters: [] as unknown[][],
  insert: vi.fn(), network: vi.fn() }))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    role: h.role, userId: 'actor', accountId: 'account-a',
    supabase: { from: (table: string) => {
      const result = () => ({ data: h.rows.get(table) ?? null, error: h.errors.get(table) ?? null })
      const query = {
        select: () => query,
        eq: (...args: unknown[]) => { h.filters.push([table, ...args]); return query },
        order: () => query,
        limit: async () => result(),
        maybeSingle: async () => result(),
      }
      return query
    } },
  }),
  toErrorResponse: () => Response.json({ error: 'Unexpected failure' }, { status: 500 }),
}))
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({ from: (table: string) => ({
  insert: (row: unknown) => h.insert(table, row),
}) }) }))

import { GET, POST } from './route'
const send = (input: object) => POST(new Request('https://crm.example.test/api/operational-messages', {
  method: 'POST', body: JSON.stringify(input),
}))
const conversationId = 'b2378974-e064-4f94-8b6c-3e7c21ca259e'
const requestId = '46857465-1c4c-40bb-8878-8ddd78350bb1'
const starter = seedTemplates[0]
const base = { key: starter.key, version: starter.version, conversationId }
beforeEach(() => {
  h.role = 'agent'
  h.rows.clear()
  h.errors.clear()
  h.filters.length = 0
  h.insert.mockReset().mockResolvedValue({ error: null })
  h.rows.set('operational_templates_current', [])
  h.rows.set('conversations', { id: conversationId, contact_id: 'contact-a' })
  h.rows.set('contacts', { name: 'Anu Test' })
})

describe('operational draft API', () => {
  it('resolves scoped data on preview and persists a reviewed snapshot, ignoring browser-supplied facts', async () => {
    const prepared = await send({ ...base, action: 'preview_draft', values: { customer_first_name: 'Other' } })
    expect(prepared.status).toBe(200)
    const { body } = await prepared.json()
    expect(body).toContain('Anu')
    expect(body).not.toContain('Other')
    expect(h.insert).not.toHaveBeenCalled()
    const saved = await send({ ...base, action: 'save_draft', requestId, preview: body })
    expect(saved.status).toBe(201)
    expect(h.filters).toContainEqual(['conversations', 'account_id', 'account-a'])
    expect(h.filters).toContainEqual(['contacts', 'account_id', 'account-a'])
    expect(h.insert).toHaveBeenCalledExactlyOnceWith('operational_message_drafts',
      expect.objectContaining({ request_id: requestId, template_key: starter.key, template_version: 0,
        account_id: 'account-a', body, created_by: 'actor' }))
  })

  it('blocks foreign or unavailable conversation, unsupported events and changed facts', async () => {
    const missing = seedTemplates.find((t) => t.event === 'payment.confirmed')!
    expect((await send({ ...base, action: 'preview_draft', key: missing.key })).status).toBe(422)
    expect((await send({ ...base, action: 'save_draft', requestId, preview: 'Changed' })).status).toBe(409)
    h.rows.delete('conversations')
    expect((await send({ ...base, action: 'preview_draft' })).status).toBe(422)
    expect(h.insert).not.toHaveBeenCalled()
  })

  it('replays an identical duplicate draft and rejects the same ID with a different snapshot', async () => {
    const { body } = await (await send({ ...base, action: 'preview_draft' })).json()
    h.insert.mockResolvedValue({ error: { code: '23505' } })
    const row = { created_by: 'actor', conversation_id: conversationId, source_id: null, template_key: starter.key, template_version: 0, body }
    h.rows.set('operational_message_drafts', row)
    expect((await send({ ...base, action: 'save_draft', requestId, preview: body })).status).toBe(200)
    h.rows.set('operational_message_drafts', { ...row, body: 'Other draft' })
    expect((await send({ ...base, action: 'save_draft', requestId, preview: body })).status).toBe(409)
  })

  it('requires admin to edit templates, checks optimistic versions and archives without mutating prior versions', async () => {
    const edit = { ...starter, action: 'save_template', expectedVersion: 0, active: false }
    expect((await send(edit)).status).toBe(403)
    h.role = 'admin'
    expect((await send({ ...edit, expectedVersion: 2 })).status).toBe(409)
    expect((await send(edit)).status).toBe(201)
    expect(h.insert).toHaveBeenCalledExactlyOnceWith('operational_template_versions',
      expect.objectContaining({ version: 1, definition: expect.objectContaining({ active: false }) }))
    h.rows.set('operational_templates_current', [{ version: 1, definition: edit }])
    expect((await send({ ...base, action: 'preview_draft' })).status).toBe(409)
  })

  it('limits vendor workflow to reviewed RFQ/enquiry drafts and has no dispatch action', async () => {
    const rfq = seedTemplates.find((t) => t.event === 'vendor.rfq_created')!
    const input = { action: 'preview_draft', key: rfq.key, version: 0, vendorName: 'Reviewed example', itemsSummary: '2 specified units' }
    expect((await send(input)).status).toBe(422)
    expect((await send({ ...input, reviewed: true })).status).toBe(200)
    expect((await send({ ...input, reviewed: true, action: 'send' })).status).toBe(400)
    expect(h.insert).not.toHaveBeenCalled()
  })
})

describe('operational draft storage reads', () => {
  const get = () => GET(new Request('https://crm.example.test/api/operational-messages?conversation=' + conversationId))

  it('lists account and conversation scoped drafts when migration 073 is available', async () => {
    h.rows.set('operational_message_drafts', [{ request_id: requestId, body: 'Existing draft' }])
    const response = await get()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ drafts: [{ request_id: requestId, body: 'Existing draft' }] })
    expect(h.filters).toContainEqual(['operational_message_drafts', 'account_id', 'account-a'])
    expect(h.filters).toContainEqual(['operational_message_drafts', 'conversation_id', conversationId])
  })

  it('separates the missing view, denied draft reads, and a missing quote dependency', async () => {
    h.errors.set('operational_templates_current', { code: 'PGRST205', message: 'view operational_templates_current missing' })
    expect(await (await get()).json()).toMatchObject({ code: 'schema_upgrade_required', error: expect.stringContaining('073') })
    h.errors.clear()
    h.errors.set('operational_message_drafts', { code: '42501', message: 'Private DB detail' })
    const denied = await (await get()).json()
    expect(denied.code).toBe('storage_permission_denied')
    expect(denied.error).not.toContain('Private DB detail')
    h.errors.set('crm_quotes', { code: 'PGRST205', message: 'table crm_quotes missing' })
    const quote = seedTemplates.find((template) => template.event === 'quote.ready')!
    const response = await send({ ...base, key: quote.key, version: quote.version, sourceId: requestId, action: 'preview_draft' })
    expect(await response.json()).toMatchObject({ code: 'schema_upgrade_required', error: expect.stringContaining('072') })
  })
})
