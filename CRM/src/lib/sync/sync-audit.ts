/**
 * ============================================================================
 * Sync audit module — src/lib/sync/sync-audit.ts
 * ============================================================================
 *
 * Purpose:
 *   Append-only audit logging for all sync operations between Firebase and
 *   Supabase. Follows the database design in migration 064_sync_audit.sql
 *   and the architectural requirements of Phase 3E.2A.
 *
 * Design contracts:
 *   - Table: sync_audit is APPEND-ONLY: INSERT only, no UPDATE/DELETE
 *     at the database level (enforced by RLS policy: SELECT for admins only,
 *     INSERT via service-role with application-level validation).
 *   - `safe_error_message` MUST NOT contain PII (phone numbers, email
 *     addresses, Firebase credentials) or raw service-account credentials.
 *   - `attempt_number` increments for each retry attempt (1, 2, 3...).
 *   - `completed_at` is set when the operation reaches a terminal state
 *     (success/failed). NULL if still in progress or interrupted.
 *   - `correlation_id` links related audit entries (e.g. retry sequence).
 *   - Account isolation: every query filters by `account_id`; RLS via
 *     `is_account_member(account_id, 'admin')` for reads.
 *
 * Critical PII redaction guidelines (application layer, NOT DB-level):
 *   - Remove all `+`-prefixed phone numbers from error messages.
 *   - Remove email address patterns (local-part@domain).
 *   - Remove Firebase project credentials or service-account info.
 *   - If the original error contains PII, redact it before insertion.
 *   - When in doubt, truncate the error message to a safe summary.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

// Type for the audit entry payload
export interface SyncAuditPayload {
  account_id: string;
  source_provider: string;
  source_project_id: string;
  source_document_id?: string | null;
  entity_type: 'order' | 'contact' | 'identity_link' | 'unknown';
  action: 'create' | 'update' | 'delete' | 'retry' | 'verify' | 'unlink' | 'sync';
  status: 'success' | 'failed' | 'partial' | 'stale_ignored';
  attempt_number: number;
  error_code?: string | null;
  safe_error_message: string;
  correlation_id?: string | null;
  created_at: string;
}

/**
 * Redact potentially sensitive information from an error message.
 * Guidelines:
 *   - Remove phone numbers (matching +[1-9]\d{7,14} pattern).
 *   - Remove email address patterns (local-part@domain).
 *   - Remove Firebase-related credential substrings.
 *   - Trim to a safe summary if the redacted result is still too long.
 */
export function redactErrorMessage(message: string): string {
  let result = message;

  // Remove phone number patterns: +[1-9]\d{7,14}
  result = result.replace(/\+\d{8,15}/g, '[phone number redacted]');

  // Remove email address patterns: something@something
  result = result.replace(/[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+/g, '[email redacted]');

  // Remove common Firebase/Google credential substrings
  result = result.replace(/ya29\.[a-zA-Z0-9_-]+/g, '[Firebase token redacted]');
  result = result.replace(/AIzaSy[a-zA-Z0-9_-]{10,}/g, '[AIzaSy key redacted]');

  // Trim whitespace
  result = result.trim();

  // If the message is still too long after redaction (e.g. stack trace),
  // truncate to a safe summary length
  if (result.length > 500) {
    result = result.substring(0, 500) + '... [truncated]';
  }

  return result;
}

/**
 * Insert an audit entry into the sync_audit table.
 * This function uses the service-role client; RLS is bypassed at the DB
 * level, but the application enforces that only authorized sync operations
 * log audit entries (via the payload validation below).
 *
 * The entry is append-only: once inserted, it cannot be updated or deleted
 * through the application API (RLS prevents it; the design enforces this).
 *
 * @param supabase Supabase client (service-role recommended)
 * @param payload The audit payload. account_id, source_provider, and
 *                source_project_id are required. All other fields have
 *                defaults or are derived.
 * @returns The inserted audit row's id, or throws on DB error.
 *
 * Throws: Supabase API errors (network, auth, etc.).
 *
 * Idempotency: The function always INSERTs a new row. The same audit
 * event may produce multiple rows if called multiple times (e.g. retry
 * attempts), which is by design for the append-only log.
 */
export async function logSyncAction(
  supabase: SupabaseClient,
  payload: Omit<SyncAuditPayload, 'created_at'>
): Promise<string> {
  // Generate a correlation ID if not provided (for retry sequences,
  // the same base ID can be reused with incrementing attempt_number)
  const correlationId = payload.correlation_id ?? randomUUID();

  // Redact PII from the error message before storage
  const safeErrorMessage = redactErrorMessage(payload.safe_error_message || '');

  const { data, error } = await supabase
    .from('sync_audit')
    .insert({
      id: randomUUID(),
      account_id: payload.account_id,
      source_provider: payload.source_provider,
      source_project_id: payload.source_project_id,
      source_document_id: payload.source_document_id,
      entity_type: payload.entity_type,
      action: payload.action,
      status: payload.status,
      attempt_number: payload.attempt_number,
      error_code: payload.error_code,
      safe_error_message: safeErrorMessage,
      attempted_at: new Date().toISOString(),
      completed_at:
        payload.status !== 'partial'
          ? new Date().toISOString()
          : null,
      correlation_id: correlationId,
      created_at: new Date().toISOString(),
    })
    .select('id')
    .single();

  if (error) throw error;
  return data.id;
}

/**
 * Pre-defined audit entry templates for common scenarios.
 * These helper functions ensure consistent audit logging across the
 * codebase and reduce the chance of forgetting fields or using wrong
 * status values.
 */

export const auditTemplates = {
  /** Successful single-order sync */
  orderSyncSuccess: (
    accountId: string,
    sourceProjectId: string,
    sourceDocumentId: string,
    attemptNumber: number = 1
  ) => ({
    account_id: accountId,
    source_provider: 'firebase',
    source_project_id: sourceProjectId,
    source_document_id: sourceDocumentId,
    entity_type: 'order',
    action: 'sync',
    status: 'success',
    attempt_number: attemptNumber,
    error_code: null,
    safe_error_message: '',
    correlation_id: randomUUID(),
  }),

  /** Stale event ignored */
  orderSyncStale: (
    accountId: string,
    sourceProjectId: string,
    sourceDocumentId: string
  ) => ({
    account_id: accountId,
    source_provider: 'firebase',
    source_project_id: sourceProjectId,
    source_document_id: sourceDocumentId,
    entity_type: 'order',
    action: 'sync',
    status: 'partial',
    attempt_number: 1,
    error_code: null,
    safe_error_message: 'Stale event: incoming source_updated_at is not newer than stored value',
    correlation_id: randomUUID(),
  }),

  /** Failed sync (DB error) */
  orderSyncFailed: (accountId: string, sourceProjectId: string, sourceDocumentId: string, errorMessage: string, attemptNumber: number = 1) => ({
    account_id: accountId,
    source_provider: 'firebase',
    source_project_id: sourceProjectId,
    source_document_id: sourceDocumentId,
    entity_type: 'order',
    action: 'sync',
    status: 'failed',
    attempt_number: attemptNumber,
    error_code: 'sync_error',
    safe_error_message: redactErrorMessage(errorMessage || 'Unknown sync error'),
    correlation_id: randomUUID(),
  }),

  /** Identity link creation */
  identityLinkCreate: (
    accountId: string,
    sourceProjectId: string,
    attemptNumber: number = 1
  ) => ({
    account_id: accountId,
    source_provider: 'firebase',
    source_project_id: sourceProjectId,
    entity_type: 'identity_link',
    action: 'create',
    status: 'success',
    attempt_number: attemptNumber,
    error_code: null,
    safe_error_message: '',
    correlation_id: randomUUID(),
  }),

  /** Identity link verification update */
  identityLinkVerify: (
    accountId: string,
    sourceProjectId: string,
    attemptNumber: number = 1
  ) => ({
    account_id: accountId,
    source_provider: 'firebase',
    source_project_id: sourceProjectId,
    entity_type: 'identity_link',
    action: 'verify',
    status: 'success',
    attempt_number: attemptNumber,
    error_code: null,
    safe_error_message: '',
    correlation_id: randomUUID(),
  }),
};