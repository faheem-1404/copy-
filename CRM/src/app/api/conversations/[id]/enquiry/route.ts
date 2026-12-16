import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { isUuid } from '@/lib/api/v1/pagination'
import { storageError } from '@/lib/supabase/storage-error'
import { isEnquiryType } from '@/lib/sync/enquiry-workflows'

const fields = 'enquiry_type, enquiry_issue_flagged, linked_external_order_id'

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Invalid conversation ID.' }, { status: 400 })
    const { data, error } = await supabase.from('conversations')
      .select(fields).eq('account_id', accountId).eq('id', id).maybeSingle()
    if (error) return storageError('enquiry/read', error, {
      feature: 'Enquiry', migration: '067',
      objects: ['enquiry_type', 'enquiry_issue_flagged', 'linked_external_order_id'],
    })
    if (!data) return NextResponse.json({ error: 'Conversation not found.' }, { status: 404 })
    return NextResponse.json({ data })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Invalid conversation ID.' }, { status: 400 })
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Expected a JSON object.' }, { status: 400 })
    }
    const patch: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(body)) {
      const valid = key === 'enquiry_type' ? value === null || isEnquiryType(value)
        : key === 'enquiry_issue_flagged' ? typeof value === 'boolean'
        : key === 'status' ? value === 'open' || value === 'pending' || value === 'closed'
        : key === 'follow_up_note' ? value === null || (typeof value === 'string' && value.trim().length <= 4000)
        : (key === 'linked_external_order_id' || key === 'assigned_agent_id')
          && (value === null || (typeof value === 'string' && isUuid(value)))
      if (!valid) return NextResponse.json({ error: `Invalid field: ${key}.` }, { status: 400 })
      patch[key] = value
    }
    if (!Object.keys(patch).length) return NextResponse.json({ error: 'Provide a change to save.' }, { status: 400 })
    const { data, error } = await supabase.rpc('save_conversation_enquiry', {
      p_account: accountId, p_conversation: id, p_patch: patch,
    })
    if (error?.code === 'P0002') return NextResponse.json({ error: 'Conversation not found.' }, { status: 404 })
    if (error?.code === '23514') {
      return NextResponse.json({ error: 'Select an order verified for this customer and an agent in this account.' }, { status: 422 })
    }
    if (error) return storageError('enquiry/save', error, {
      feature: 'Enquiry', migration: '067 and 076',
      objects: ['save_conversation_enquiry', 'enquiry_type', 'enquiry_issue_flagged', 'linked_external_order_id'],
    })
    return NextResponse.json({ data })
  } catch (error) {
    return toErrorResponse(error)
  }
}
