import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import { storageError } from '@/lib/supabase/storage-error';
import { searchExternalOrders } from '@/lib/sync/crm-integration';

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('viewer');
    const url = new URL(request.url);
    const query = url.searchParams.get('q') ?? undefined;
    const contactId = url.searchParams.get('contact_id') ?? undefined;
    const firebaseUid = url.searchParams.get('firebase_uid') ?? undefined;
    const limit = Number(url.searchParams.get('limit') || 20);

    if (contactId && !isUuid(contactId)) {
      return NextResponse.json({ error: 'Invalid contact_id' }, { status: 400 });
    }

    if (query && query.length > 160) {
      return NextResponse.json({ error: 'Enter an order reference or Core document ID up to 160 characters.' }, { status: 400 });
    }

    try {
      const orders = await searchExternalOrders(ctx.supabase, ctx.accountId, { query, contactId, firebaseUid, limit });
      return NextResponse.json({ data: { orders } });
    } catch (error) {
      return storageError('orders/external', error, { feature: 'Core orders', migration: '063', objects: ['external_orders'] });
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}
