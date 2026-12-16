import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const count = { count: 'exact', head: true } as const
    const [enquiries, quotes, orders, approvals] = await Promise.all([
      supabase.from('conversations').select('id', count).eq('account_id', accountId).eq('enquiry_issue_flagged', true).neq('status', 'closed'),
      supabase.from('crm_quotes').select('id', count).eq('account_id', accountId).eq('status', 'open').gt('expires_at', new Date().toISOString()),
      supabase.from('external_orders').select('id', count).eq('account_id', accountId).eq('sync_status', 'synced'),
      supabase.from('crm_purchase_requests').select('id', count).eq('account_id', accountId).eq('status', 'pending_approval'),
    ])
    return NextResponse.json({
      decisions: [enquiries, quotes, orders, approvals].map((result) => result.error ? null : result.count),
    })
  } catch (error) {
    return toErrorResponse(error)
  }
}
