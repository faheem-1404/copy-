import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import {
  getContactExternalContext,
  getContactTimeline,
} from '@/lib/sync/crm-integration';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('viewer');
    const { id: contactId } = await params;

    if (!isUuid(contactId)) {
      return NextResponse.json({ error: 'Invalid contact id' }, { status: 400 });
    }

    const url = new URL(request.url);
    const page = Number(url.searchParams.get('page') || 1);
    const limit = Number(url.searchParams.get('limit') || 10);
    const include = url.searchParams.get('include');

    const context = await getContactExternalContext(
      ctx.supabase,
      ctx.accountId,
      contactId,
      { page, limit }
    );

    if (!context) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }

    const timeline =
      include === 'timeline'
        ? await getContactTimeline(ctx.supabase, ctx.accountId, contactId)
        : undefined;

    return NextResponse.json(
      {
        data: {
          ...context,
          ...(timeline !== undefined ? { timeline } : {}),
        },
      },
      { status: 200 }
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
