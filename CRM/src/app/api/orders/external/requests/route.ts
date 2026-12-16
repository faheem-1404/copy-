import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import { createOrderChangeRequest } from '@/lib/sync/enquiry-workflows';

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('viewer');
    const url = new URL(request.url);
    const externalOrderId = url.searchParams.get('external_order_id');
    const contactId = url.searchParams.get('contact_id');

    let q = ctx.supabase
      .from('external_order_requests')
      .select('*')
      .eq('account_id', ctx.accountId)
      .order('created_at', { ascending: false })
      .limit(50);

    if (externalOrderId) {
      if (!isUuid(externalOrderId)) {
        return NextResponse.json({ error: 'Invalid external_order_id' }, { status: 400 });
      }
      q = q.eq('external_order_id', externalOrderId);
    }
    if (contactId) {
      if (!isUuid(contactId)) {
        return NextResponse.json({ error: 'Invalid contact_id' }, { status: 400 });
      }
      q = q.eq('contact_id', contactId);
    }

    const { data, error } = await q;
    if (error) throw error;
    return NextResponse.json({ data: { requests: data ?? [] } }, { status: 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');
    const body = (await request.json().catch(() => null)) as {
      conversation_id?: string | null;
      contact_id?: string | null;
      external_order_id: string;
      request_type: 'modification' | 'cancellation';
      requested_details: string;
    } | null;

    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
    }
    if (!body.external_order_id || !isUuid(body.external_order_id)) {
      return NextResponse.json({ error: 'Valid external_order_id is required' }, { status: 400 });
    }
    if (body.request_type !== 'modification' && body.request_type !== 'cancellation') {
      return NextResponse.json(
        { error: 'request_type must be modification or cancellation' },
        { status: 400 }
      );
    }
    if (typeof body.requested_details !== 'string' || !body.requested_details.trim() || body.requested_details.length > 4000) {
      return NextResponse.json({ error: 'requested_details is required' }, { status: 400 });
    }

    for (const id of [body.conversation_id, body.contact_id]) {
      if (id != null && (typeof id !== 'string' || !isUuid(id))) {
        return NextResponse.json({ error: 'Invalid customer or conversation ID.' }, { status: 400 });
      }
    }
    const created = await createOrderChangeRequest(
      ctx.supabase,
      ctx.accountId,
      ctx.userId,
      {
        conversationId: body.conversation_id ?? null,
        contactId: body.contact_id ?? null,
        externalOrderId: body.external_order_id,
        requestType: body.request_type,
        requestedDetails: body.requested_details,
      }
    );

    return NextResponse.json(
      {
        data: created,
        note: 'Request recorded as pending_review. Firebase order is NOT modified automatically.',
      },
      { status: 201 }
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => null)) as {
      id: string;
      request_status: 'approved_for_firebase' | 'rejected';
    } | null;

    if (!body || !isUuid(body.id)) {
      return NextResponse.json({ error: 'Valid request id is required' }, { status: 400 });
    }
    if (
      body.request_status !== 'approved_for_firebase' &&
      body.request_status !== 'rejected'
    ) {
      return NextResponse.json({ error: 'Invalid request_status' }, { status: 400 });
    }

    const { data, error } = await ctx.supabase
      .from('external_order_requests')
      .update({
        request_status: body.request_status,
        reviewed_by_user_id: ctx.userId,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', body.id)
      .eq('account_id', ctx.accountId)
      .eq('request_status', 'pending_review')
      .select('*')
      .maybeSingle();

    if (error) throw error;
    if (!data) return NextResponse.json({ error: 'No pending order request was found.' }, { status: 409 });
    return NextResponse.json({ data }, { status: 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
