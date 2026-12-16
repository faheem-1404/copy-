import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse, type AccountContext } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { storageError } from '@/lib/supabase/storage-error'
import { isUuid } from '@/lib/api/v1/pagination'
import { currentTemplates, parseTemplate, renderTemplate } from '@/lib/operational-messages/render'
import { type Template } from '@/lib/operational-messages/registry'

const empty = (status: number, error: string) => NextResponse.json({ error }, { status })
function unavailable(error: unknown, table: string, migration = '073') {
  return storageError(`operational-messages/${table}`, error, {
    feature: 'Operational draft', migration, objects: [table, 'ai_autoreply_disabled'],
  })
}

class DraftStorageError extends Error {
  constructor(readonly failure: unknown, readonly table: string, readonly migration = '073') {
    super('Operational draft query failed')
  }
}

function draftStorageFailure(error: unknown) {
  return error instanceof DraftStorageError
    ? unavailable(error.failure, error.table, error.migration)
    : unavailable(error, 'operational_templates_current')
}
const validId = (value: unknown): value is string => typeof value === 'string' && isUuid(value)
const draftsSelect = 'request_id,conversation_id,template_key,template_version,event_key,audience,body,source_id,created_by,created_at'

async function templatesFor(ctx: AccountContext) {
  const { data, error } = await ctx.supabase.from('operational_templates_current')
    .select('version,definition').eq('account_id', ctx.accountId).limit(501)
  if (error || !data || data.length > 500) {
    throw new DraftStorageError(error, 'operational_templates_current')
  }
  return currentTemplates(data.map((row) => ({ ...parseTemplate(row.definition), version: row.version })))
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('agent')
    const url = new URL(request.url)
    const key = url.searchParams.get('history')
    const conversation = url.searchParams.get('conversation')
    try {
      if (key) {
        const { data, error } = await ctx.supabase.from('operational_template_versions')
          .select('version,definition,created_at,created_by').eq('account_id', ctx.accountId)
          .eq('template_key', key).order('version', { ascending: false }).limit(50)
        if (error) return unavailable(error, 'operational_template_versions')
        return NextResponse.json({ history: data })
      }
      if (conversation && !validId(conversation)) return empty(400, 'Invalid conversation.')
      const templates = await templatesFor(ctx)
      let drafts: unknown[] = []
      if (conversation || url.searchParams.has('vendorDrafts')) {
        const query = ctx.supabase.from('operational_message_drafts').select(draftsSelect).eq('account_id', ctx.accountId)
        const { data, error } = await (conversation ? query.eq('conversation_id', conversation) : query.eq('audience', 'vendor'))
          .order('created_at', { ascending: false }).limit(25)
        if (error) return unavailable(error, 'operational_message_drafts')
        drafts = data ?? []
      }
      return NextResponse.json({ templates, drafts, canEdit: hasMinRole(ctx.role, 'admin') })
    } catch (error) {
      return draftStorageFailure(error)
    }
  } catch (error) {
    return error instanceof DraftStorageError ? draftStorageFailure(error) : toErrorResponse(error)
  }
}

class DraftInputError extends Error {}

async function draftContext(ctx: AccountContext, template: Template, input: Record<string, unknown>) {
  if (template.audience === 'vendor') {
    if (template.event !== 'vendor.rfq_created' && template.event !== 'vendor.enquiry') {
      throw new DraftInputError('Vendor status and purchase messages require a verified procurement record.')
    }
    if (input.conversationId != null || input.sourceId != null || input.reviewed !== true) {
      throw new DraftInputError('Confirm that the manually entered vendor and item details were checked.')
    }
    return { values: { vendor_name: input.vendorName, items_summary: input.itemsSummary }, conversationId: null, sourceId: null }
  }
  if (!validId(input.conversationId)) throw new DraftInputError('Select a conversation.')
  const conversationId = input.conversationId
  const { data: conversation, error } = await ctx.supabase.from('conversations')
    .select('id,contact_id,ai_autoreply_disabled').eq('account_id', ctx.accountId).eq('id', conversationId).maybeSingle()
  if (error) throw new DraftStorageError(error, 'conversations', '029')
  if (!conversation) throw new DraftInputError('Conversation was not found in this account.')
  const { data: contact, error: contactError } = await ctx.supabase.from('contacts').select('name')
    .eq('account_id', ctx.accountId).eq('id', conversation.contact_id).maybeSingle()
  if (contactError) throw new DraftStorageError(contactError, 'contacts', '001 and 017')
  if (!contact) throw new DraftInputError('Conversation contact is unavailable.')
  const values: Record<string, unknown> = { customer_name: contact.name, customer_first_name: contact.name?.trim().split(/\s+/)[0] }
  if (template.event === 'customer.enquiry_received' || template.event === 'conversation.handoff_required') {
    if (template.event === 'conversation.handoff_required' && !conversation.ai_autoreply_disabled) {
      throw new DraftInputError('Pause or hand off the conversation before saving a handoff draft.')
    }
    return { values, conversationId, sourceId: null }
  }
  if (template.event !== 'quote.ready' && template.event !== 'quote.confirmed') {
    throw new DraftInputError('This event requires an authoritative source that is not connected to the draft workflow.')
  }
  if (!validId(input.sourceId)) throw new DraftInputError('Enter the quote ID from this conversation.')
  const { data: quote, error: quoteError } = await ctx.supabase.from('crm_quotes')
    .select('id,quote_version,status,expires_at,confirmed_at,currency,quote_data')
    .eq('account_id', ctx.accountId).eq('conversation_id', conversationId).eq('id', input.sourceId).maybeSingle()
  if (quoteError) throw new DraftStorageError(quoteError, 'crm_quotes', '072')
  const expected = template.event === 'quote.ready' ? 'open' : 'confirmed'
  if (!quote || quote.status !== expected || !(Date.parse(quote.expires_at) > Date.now())
    || (expected === 'confirmed' && !quote.confirmed_at)) throw new DraftInputError('A matching current quote is required.')
  Object.assign(values, { quote_id: quote.id, quote_version: quote.quote_version,
    currency: quote.currency, quote_total: quote.quote_data?.subtotal })
  return { values, conversationId, sourceId: quote.id as string }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent')
    const raw = await request.text()
    if (raw.length > 24_000) return empty(413, 'Request is too large.')
    let input: Record<string, unknown>
    try {
      input = JSON.parse(raw)
      if (!input || typeof input !== 'object' || Array.isArray(input)) return empty(400, 'Invalid request.')
    } catch { return empty(400, 'Invalid JSON.') }

    if (input.action === 'save_template') {
      if (!hasMinRole(ctx.role, 'admin')) return empty(403, 'Only administrators can edit templates.')
      let definition
      try { definition = parseTemplate(input) }
      catch (error) { return empty(400, (error as Error).message) }
      const templates = await templatesFor(ctx)
      const previous = templates.find((item) => item.key === definition.key)
      if ((previous?.version ?? null) !== input.expectedVersion) return empty(409, 'Template changed. Reload before editing.')
      if (previous && (previous.event !== definition.event || previous.language !== definition.language)) {
        return empty(400, 'A template key cannot change its event or language. Duplicate it with a new key.')
      }
      if (!previous && templates.length >= 500) return empty(409, 'Template limit reached.')
      const version = (previous?.version ?? 0) + 1
      const { error } = await supabaseAdmin().from('operational_template_versions')
        .insert({ account_id: ctx.accountId, template_key: definition.key, version, definition, created_by: ctx.userId })
      if (error?.code === '23505') return empty(409, 'Template changed. Reload before editing.')
      if (error) return unavailable(error, 'operational_template_versions')
      return NextResponse.json({ template: { ...definition, version } }, { status: 201 })
    }

    if (!['preview_draft', 'save_draft'].includes(String(input.action))) return empty(400, 'Unknown action.')
    const saving = input.action === 'save_draft'
    if (saving && !validId(input.requestId)) return empty(400, 'A valid draft request ID is required.')
    const templates = await templatesFor(ctx)
    const template = templates.find((item) => item.key === input.key && item.version === input.version)
    if (!template?.active) return empty(409, 'The template changed or was archived. Refresh and preview again.')
    let draft
    try {
      const { values, sourceId, conversationId } = await draftContext(ctx, template, input)
      let body
      try { body = renderTemplate(template, values) }
      catch (error) { throw new DraftInputError((error as Error).message) }
      draft = { account_id: ctx.accountId, request_id: input.requestId, conversation_id: conversationId,
        source_id: sourceId, template_key: template.key, template_version: template.version,
        event_key: template.event, audience: template.audience, channel: template.channel,
        language: template.language, body, created_by: ctx.userId }
    } catch (error) {
      return error instanceof DraftInputError ? empty(422, error.message) : draftStorageFailure(error)
    }
    if (!saving) return NextResponse.json({ body: draft.body })
    if (input.preview !== draft.body) return empty(409, 'The source data changed. Preview the draft again.')
    const admin = supabaseAdmin()
    const { error } = await admin.from('operational_message_drafts').insert(draft)
    if (error?.code === '23505') {
      const previous = await ctx.supabase.from('operational_message_drafts').select(draftsSelect)
        .eq('account_id', ctx.accountId).eq('request_id', input.requestId).maybeSingle()
      if (previous.error) return unavailable(previous.error, 'operational_message_drafts')
      const row = previous.data
      if (!row || row.created_by !== draft.created_by || row.conversation_id !== draft.conversation_id
        || row.source_id !== draft.source_id || row.template_key !== draft.template_key
        || row.template_version !== draft.template_version || row.body !== draft.body) {
        return empty(409, 'This draft request ID was already used for different content.')
      }
      return NextResponse.json({ status: 'draft', requestId: input.requestId })
    }
    if (error) return unavailable(error, 'operational_message_drafts')
    return NextResponse.json({ status: 'draft', requestId: input.requestId }, { status: 201 })
  } catch (error) {
    return error instanceof DraftStorageError ? draftStorageFailure(error) : toErrorResponse(error)
  }
}
