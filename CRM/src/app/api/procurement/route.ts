import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { hasMinRole } from '@/lib/auth/roles'
import { adminActions, parseProcurementCommand } from '@/lib/procurement/input'

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const [vendors, rfqs, purchases] = await Promise.all([
      supabase.from('crm_vendors').select('id,name,contact_name,email,phone').eq('account_id', accountId)
        .order('name').limit(200),
      supabase.from('crm_rfqs').select('id,title,vendor_id,conversation_id,created_at, revisions:crm_rfq_revisions(version,items,created_at,sent_at,responses:crm_vendor_responses(id,evidence,lines,created_at))')
        .eq('account_id', accountId).order('created_at', { ascending: false }).limit(100),
      supabase.from('crm_purchase_requests').select('id,response_id,lines,status,created_at,reviewed_at,supplier_reference,ordered_at, receipts:crm_purchase_receipts(quantities,created_at)')
        .eq('account_id', accountId).order('created_at', { ascending: false }).limit(100),
    ])
    if (vendors.error || rfqs.error || purchases.error) return fail('Procurement storage is unavailable.', 503)
    return NextResponse.json({ data: { vendors: vendors.data, rfqs: rfqs.data, purchases: purchases.data } })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId, role } = await requireRole('agent')
    const command = parseProcurementCommand(await request.json().catch(() => null))
    if (!command) return fail('Check the required procurement fields and try again.', 400)
    if (adminActions.has(command.action) && !hasMinRole(role, 'admin')) return fail('Administrator approval is required.', 403)
    const { data, error } = await supabaseAdmin().rpc('crm_procurement_action', {
      p_account: accountId, p_actor: userId, p_request: command.requestId,
      p_action: command.action, p_data: command.data,
    })
    if (error?.code === '42501') return fail('You are not authorized for this action.', 403)
    if (error?.code === 'P0002' || error?.code === '23503') return fail('The selected record is unavailable in this account.', 404)
    if (error?.code === '23505') return fail('A matching record already exists.', 409)
    if (error?.code === '40001') return fail('This workflow changed. Refresh before trying again.', 409)
    if (error?.code === '23514') return fail('This action does not match the RFQ or approved quantities.', 422)
    if (error) return fail('Procurement changes could not be saved.', 503)
    return NextResponse.json({ data })
  } catch (error) {
    return toErrorResponse(error)
  }
}
