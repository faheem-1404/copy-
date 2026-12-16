import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

export async function POST() {
  try {
    await requireRole('agent')
    return NextResponse.json({ error: 'CRM order creation is unavailable. Use the approved Core checkout workflow.', code: 'order_creation_disabled' }, { status: 503 })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const { searchParams } = new URL(request.url)
    const correlationId = searchParams.get('correlationId')
    const orderId = searchParams.get('orderId')
    const value = correlationId ?? orderId
    if (!value?.trim() || value.length > 128 || (correlationId && orderId)) {
      return NextResponse.json({ error: 'Provide one valid orderId or correlationId.' }, { status: 400 })
    }
    const { data, error } = await supabase.from('external_orders')
      .select('*').eq('account_id', accountId)
      .eq(correlationId ? 'source_document_id' : 'source_reference', value).maybeSingle()
    if (error) return NextResponse.json({ error: 'Order lookup failed.' }, { status: 500 })
    return NextResponse.json({ data: correlationId ? { order: data, idempotent: Boolean(data) } : { order: data } })
  } catch (error) {
    return toErrorResponse(error)
  }
}
