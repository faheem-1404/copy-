/**
 * ============================================================================
 * Order sync module — src/lib/sync/order-sync.ts
 * ============================================================================
 *
 * Purpose:
 *   Idempotent Firebase order synchronization into the CRM's `external_orders`
 *   table via the atomic `upsert_external_order` PostgreSQL RPC.
 *   Firebase remains the source of truth; this table is the CRM's cached
 *   mirror for dashboard order history and contact order views.
 *
 * Hardened in Phase 3E.2D.6:
 *   - Uses atomic `upsert_external_order` RPC (eliminates SELECT-before-INSERT
 *     race condition).
 *   - Removes `'delivered'` from `OrderSyncStatus` (fulfillment status is
 *     stored separately in `fulfillment_status`).
 *   - Enforces deterministic NULL timestamp policy: `source_updated_at` is
 *     required and validated; `source_created_at` is preserved as NULL when
 *     unavailable and never fabricated.
 *   - Uses `crypto.randomUUID()` instead of an uninstalled `uuid` package.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { logSyncAction } from './sync-audit';

export enum OrderSyncStatus {
  Pending = 'pending',
  Synced = 'synced',
  Failed = 'failed',
}

export function isOrderSyncStatus(value: unknown): value is OrderSyncStatus {
  return (
    value === OrderSyncStatus.Pending ||
    value === OrderSyncStatus.Synced ||
    value === OrderSyncStatus.Failed
  );
}

export interface ExternalOrderLineItem {
  name: string;
  sku?: string | null;
  qty: number;
  unit_price: number;
  line_total: number;
}

export interface ExternalOrder {
  id: string;
  account_id: string;
  source_provider: string;
  source_project_id: string;
  source_document_id: string;
  source_reference?: string | null;
  firebase_customer_uid?: string | null;
  contact_id?: string | null;
  sync_status: OrderSyncStatus;
  fulfillment_status?: string | null;
  currency?: string | null;
  subtotal?: number | null;
  discount?: number | null;
  delivery_fee?: number | null;
  grand_total?: number | null;
  payment_method?: string | null;
  payment_status?: string | null;
  delivery_info?: Record<string, unknown> | null;
  line_items?: ExternalOrderLineItem[] | null;
  synced_at?: string | null;
  source_created_at: string | null;
  source_updated_at: string;
  sync_error_message?: string | null;
  created_at?: string;
  updated_at?: string;
}

export type OrderSyncAction = 'inserted' | 'updated' | 'stale_ignored' | 'error';

export interface OrderSyncResult {
  id: string;
  action: OrderSyncAction;
  order: ExternalOrder;
}

export interface SyncOrderInput {
  account_id: string;
  source_provider: string;
  source_project_id: string;
  source_document_id: string;
  source_reference?: string | null;
  firebase_customer_uid?: string | null;
  contact_id?: string | null;
  sync_status?: OrderSyncStatus;
  fulfillment_status?: string | null;
  source_created_at?: string | null;
  source_updated_at: string;
  sync_error_message?: string | null;
  currency?: string | null;
  subtotal?: number | null;
  discount?: number | null;
  delivery_fee?: number | null;
  grand_total?: number | null;
  payment_method?: string | null;
  payment_status?: string | null;
  delivery_info?: Record<string, unknown> | null;
  line_items?: ExternalOrderLineItem[] | null;
}

interface UpsertExternalOrderRpcRow {
  result_action: 'inserted' | 'updated' | 'stale_ignored';
  order_id: string;
  sync_status: OrderSyncStatus;
  source_updated_at: string;
  synced_at: string;
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0) return false;
  return !Number.isNaN(Date.parse(value));
}

/**
 * Sync a single Firebase order into `external_orders` via the atomic
 * `upsert_external_order` RPC.
 */
export async function syncOrder(
  supabase: SupabaseClient,
  orderData: SyncOrderInput
): Promise<OrderSyncResult> {
  const {
    account_id,
    source_provider,
    source_project_id,
    source_document_id,
    source_reference = null,
    firebase_customer_uid = null,
    contact_id = null,
    sync_status = OrderSyncStatus.Synced,
    fulfillment_status = null,
    source_created_at = null,
    source_updated_at,
    sync_error_message = null,
    currency = 'INR',
    subtotal = null,
    discount = null,
    delivery_fee = null,
    grand_total = null,
    payment_method = null,
    payment_status = null,
    delivery_info = null,
    line_items = null,
  } = orderData;

  if (!isValidIsoTimestamp(source_updated_at)) {
    throw new Error(
      'source_updated_at is required and must be a valid ISO timestamp; source timestamps are never fabricated'
    );
  }

  if (
    source_created_at !== null &&
    source_created_at !== undefined &&
    !isValidIsoTimestamp(source_created_at)
  ) {
    throw new Error('source_created_at must be null or a valid ISO timestamp');
  }

  if (!isOrderSyncStatus(sync_status)) {
    throw new Error(
      `Invalid sync_status "${String(sync_status)}". Expected one of: pending, synced, failed`
    );
  }

  const correlationId = randomUUID();

  const { data, error } = await supabase.rpc('upsert_external_order', {
    p_account_id: account_id,
    p_source_provider: source_provider,
    p_source_project_id: source_project_id,
    p_source_document_id: source_document_id,
    p_source_reference: source_reference,
    p_firebase_customer_uid: firebase_customer_uid,
    p_contact_id: contact_id,
    p_sync_status: sync_status,
    p_fulfillment_status: fulfillment_status,
    p_source_created_at: source_created_at ?? null,
    p_source_updated_at: source_updated_at,
    p_sync_error_message: sync_error_message,
    ...(currency !== undefined ? { p_currency: currency ?? 'INR' } : {}),
    ...(subtotal !== null && subtotal !== undefined ? { p_subtotal: subtotal } : {}),
    ...(discount !== null && discount !== undefined ? { p_discount: discount } : {}),
    ...(delivery_fee !== null && delivery_fee !== undefined ? { p_delivery_fee: delivery_fee } : {}),
    ...(grand_total !== null && grand_total !== undefined ? { p_grand_total: grand_total } : {}),
    ...(payment_method !== null && payment_method !== undefined ? { p_payment_method: payment_method } : {}),
    ...(payment_status !== null && payment_status !== undefined ? { p_payment_status: payment_status } : {}),
    ...(delivery_info !== null && delivery_info !== undefined ? { p_delivery_info: delivery_info } : {}),
    ...(line_items !== null && line_items !== undefined ? { p_line_items: line_items } : {}),
  });

  if (error) {
    await logSyncAction(supabase, {
      account_id,
      source_provider,
      source_project_id,
      source_document_id,
      entity_type: 'order',
      action: 'sync',
      status: 'failed',
      attempt_number: 1,
      error_code: error.code ?? 'rpc_error',
      safe_error_message: `upsert_external_order failed: ${error.message}`,
      correlation_id: correlationId,
    }).catch(() => {});

    throw new Error(`Failed to upsert external order: ${error.message}`);
  }

  const row: UpsertExternalOrderRpcRow | undefined = Array.isArray(data)
    ? (data[0] as UpsertExternalOrderRpcRow | undefined)
    : (data as UpsertExternalOrderRpcRow | null) ?? undefined;

  if (!row || !row.order_id || !row.result_action) {
    throw new Error('upsert_external_order RPC returned an empty or malformed response');
  }

  await logSyncAction(supabase, {
    account_id,
    source_provider,
    source_project_id,
    source_document_id,
    entity_type: 'order',
    action: 'sync',
    status: row.result_action === 'stale_ignored' ? 'stale_ignored' : 'success',
    attempt_number: 1,
    safe_error_message:
      row.result_action === 'stale_ignored'
        ? 'Stale event ignored: incoming source_updated_at is not newer than stored value'
        : '',
    correlation_id: correlationId,
  }).catch(() => {});

  return {
    id: row.order_id,
    action: row.result_action,
    order: {
      id: row.order_id,
      account_id,
      source_provider,
      source_project_id,
      source_document_id,
      source_reference,
      firebase_customer_uid,
      contact_id,
      sync_status: row.sync_status,
      fulfillment_status,
      synced_at: row.synced_at,
      source_created_at: source_created_at ?? null,
      source_updated_at: row.source_updated_at,
      sync_error_message,
    },
  };
}

/**
 * Batch sync multiple orders. Individual order failures are captured per item
 * without aborting the rest of the batch.
 */
export async function syncOrdersBatch(
  supabase: SupabaseClient,
  orders: SyncOrderInput[]
): Promise<OrderSyncResult[]> {
  const results: OrderSyncResult[] = [];

  for (const order of orders) {
    try {
      const result = await syncOrder(supabase, order);
      results.push(result);
    } catch (err) {
      results.push({
        id: randomUUID(),
        action: 'error',
        order: {
          id: randomUUID(),
          account_id: order.account_id,
          source_provider: order.source_provider,
          source_project_id: order.source_project_id,
          source_document_id: order.source_document_id,
          source_reference: order.source_reference ?? null,
          firebase_customer_uid: order.firebase_customer_uid ?? null,
          contact_id: order.contact_id ?? null,
          sync_status: OrderSyncStatus.Failed,
          fulfillment_status: order.fulfillment_status ?? null,
          synced_at: new Date().toISOString(),
          source_created_at: order.source_created_at ?? null,
          source_updated_at: order.source_updated_at,
          sync_error_message: err instanceof Error ? err.message : String(err),
        },
      });
    }
  }

  return results;
}
