/**
 * ============================================================================
 * POST /api/sync/orders — Firebase order synchronization endpoint
 * ============================================================================
 *
 * Auth & Trusted Boundary:
 *   - Authenticates caller via `requireApiKey(request, 'orders:sync')`.
 *   - `ctx.accountId` is derived from the verified API key hash lookup.
 *   - Caller-supplied `account_id` (if provided) MUST match `ctx.accountId`;
 *     mismatches are rejected with 403 Forbidden.
 *   - `source_project_id` MUST be active in `account_firebase_projects` for
 *     `ctx.accountId`; unauthorized projects are rejected with 403 Forbidden.
 */

import { isUuid } from '@/lib/api/v1/pagination';
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import {
  isOrderSyncStatus,
  OrderSyncStatus,
  syncOrder,
} from '@/lib/sync/order-sync';

const REQUIRED_SCOPE = 'orders:sync' as const;

interface SyncOrderRequestBody {
  account_id?: string;
  source_provider: string;
  source_project_id: string;
  source_document_id: string;
  source_reference?: string | null;
  firebase_customer_uid?: string | null;
  contact_id?: string | null;
  sync_status?: string | null;
  fulfillment_status?: string | null;
  source_created_at?: string | null;
  source_updated_at: string;
  currency?: string | null;
  subtotal?: number | null;
  discount?: number | null;
  delivery_fee?: number | null;
  grand_total?: number | null;
  payment_method?: string | null;
  payment_status?: string | null;
  delivery_info?: Record<string, unknown> | null;
  line_items?: Array<{
    name: string;
    sku?: string | null;
    qty: number;
    unit_price: number;
    line_total: number;
  }> | null;
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, REQUIRED_SCOPE);

    const body = (await request.json().catch(() => null)) as SyncOrderRequestBody | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    const {
      account_id,
      source_provider,
      source_project_id,
      source_document_id,
      source_reference,
      firebase_customer_uid,
      contact_id,
      sync_status,
      fulfillment_status,
      source_created_at,
      source_updated_at,
      currency,
      subtotal,
      discount,
      delivery_fee,
      grand_total,
      payment_method,
      payment_status,
      delivery_info,
      line_items,
    } = body;

    if (account_id !== undefined) {
      if (typeof account_id !== 'string' || account_id.trim().length === 0) {
        return fail('bad_request', 'account_id must be a non-empty string', 400);
      }
      if (account_id !== ctx.accountId) {
        return fail(
          'forbidden',
          'API key is not authorized for the requested account_id',
          403
        );
      }
    }

    if (source_provider !== 'firebase') {
      return fail('bad_request', 'source_provider must be firebase', 400);
    }
    if (!source_project_id || typeof source_project_id !== 'string') {
      return fail('bad_request', 'source_project_id is required and must be a string', 400);
    }
    if (!source_document_id || typeof source_document_id !== 'string') {
      return fail('bad_request', 'source_document_id is required and must be a string', 400);
    }
    if (!source_updated_at || typeof source_updated_at !== 'string' || Number.isNaN(Date.parse(source_updated_at))) {
      return fail(
        'bad_request',
        'source_updated_at is required and must be a valid ISO date string',
        400
      );
    }
    if (
      source_created_at !== undefined &&
      source_created_at !== null &&
      (typeof source_created_at !== 'string' || Number.isNaN(Date.parse(source_created_at)))
    ) {
      return fail('bad_request', 'source_created_at must be null or a valid ISO date string', 400);
    }

    let resolvedSyncStatus: OrderSyncStatus = OrderSyncStatus.Synced;
    if (sync_status !== undefined && sync_status !== null) {
      if (!isOrderSyncStatus(sync_status)) {
        return fail(
          'bad_request',
          'sync_status must be one of: pending, synced, failed',
          400
        );
      }
      resolvedSyncStatus = sync_status;
    }

    // Verify Firebase project authorization for this verified account
    const { data: projectAuth, error: projectAuthErr } = await ctx.supabase
      .from('account_firebase_projects')
      .select('id')
      .eq('account_id', ctx.accountId)
      .eq('firebase_project_id', source_project_id)
      .eq('is_active', true)
      .maybeSingle();

    if (projectAuthErr) {
      console.error('[api/sync/orders] Firebase project auth lookup error:', projectAuthErr);
      return fail('internal', 'Failed to verify Firebase project authorization', 500);
    }
    if (!projectAuth) {
      return fail(
        'forbidden',
        'Firebase project is not authorized for this account',
        403
      );
    }

    // A contact must be backed by an account/project/customer identity,
    // even when Core includes a suggested CRM contact ID.
    if (contact_id != null && (typeof contact_id !== 'string' || !isUuid(contact_id))) {
      return fail('bad_request', 'contact_id must be a UUID', 400);
    }
    if (firebase_customer_uid != null && (typeof firebase_customer_uid !== 'string' ||
        !firebase_customer_uid.trim() || firebase_customer_uid.length > 128)) {
      return fail('bad_request', 'firebase_customer_uid is invalid', 400);
    }
    let resolvedContactId: string | null = null;
    if (firebase_customer_uid) {
      const { data: identityLink, error: identityError } = await ctx.supabase
        .from('external_identity_links')
        .select('contact_id')
        .eq('account_id', ctx.accountId)
        .eq('provider', 'firebase')
        .eq('external_project_id', source_project_id)
        .eq('external_uid', firebase_customer_uid)
        .eq('verification_status', 'verified')
        .maybeSingle();
      if (identityError) return fail('internal', 'Failed to verify the customer identity', 503);
      resolvedContactId = identityLink?.contact_id ?? null;
    }
    if (contact_id && contact_id !== resolvedContactId) {
      return fail('forbidden', 'contact_id does not match the verified Core customer', 403);
    }

    const result = await syncOrder(ctx.supabase, {
      account_id: ctx.accountId,
      source_provider,
      source_project_id,
      source_document_id,
      source_reference: source_reference ?? null,
      firebase_customer_uid: firebase_customer_uid ?? null,
      contact_id: resolvedContactId,
      sync_status: resolvedSyncStatus,
      fulfillment_status: fulfillment_status ?? null,
      source_created_at: source_created_at ?? null,
      source_updated_at,
      currency: currency ?? 'INR',
      subtotal: typeof subtotal === 'number' ? subtotal : null,
      discount: typeof discount === 'number' ? discount : null,
      delivery_fee: typeof delivery_fee === 'number' ? delivery_fee : null,
      grand_total: typeof grand_total === 'number' ? grand_total : null,
      payment_method: typeof payment_method === 'string' ? payment_method : null,
      payment_status: typeof payment_status === 'string' ? payment_status : null,
      delivery_info: delivery_info && typeof delivery_info === 'object' ? delivery_info : null,
      line_items: Array.isArray(line_items) ? line_items : null,
    });

    if (result.action === 'stale_ignored') {
      const { data, error } = await ctx.supabase.from('external_orders')
        .select('id, source_document_id, source_reference, source_updated_at, sync_status, fulfillment_status, payment_status, contact_id')
        .eq('account_id', ctx.accountId).eq('id', result.id).maybeSingle();
      if (error || !data) return fail('internal', 'Unable to retrieve the current synchronized order', 503);
      return ok({ id: result.id, action: result.action, order: data }, 200);
    }
    return ok({ id: result.id, action: result.action, order: result.order }, 200);
  } catch (err) {
    console.error('[api/sync/orders] Unexpected error:', err);
    return toApiErrorResponse(err);
  }
}
