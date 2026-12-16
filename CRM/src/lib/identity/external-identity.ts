/**
 * ============================================================================
 * External identity link CRUD — src/lib/identity/external-identity.ts
 * ============================================================================
 *
 * Purpose:
 *   Type-safe CRUD and query helpers for the `external_identity_links` table.
 *   Follows the existing CRM conventions (supabase client, RLS via
 *   `is_account_member`, service-role for admin operations).
 *
 * Design contracts (per Phase 3E.2A DATABASE_DESIGN.md):
 *   - Table: external_identity_links
 *   - RLS: SELECT via is_account_member(account_id)
 *           INSERT/UPDATE/DELETE via is_account_member(account_id, 'admin')
 *           Service-role bypass with explicit account_id filtering
 *   - Unique constraint: (account_id, provider, external_project_id, external_uid)
 *   - Verification lifecycle: unverified → verified → pending (re-verification)
 *   - Identity linking is distinct from contact core fields (phone/email/wa_user_id)
 *
 * Key behaviours enforced at the application level:
 *   - The unique constraint prevents the same external identity from being
 *     linked to multiple contacts within the same CRM account.
 *   - A contact may have multiple external identity links (e.g. one from
 *     Firebase, one from WhatsApp BSUID).
 *   - `verified_at` is set only when the integration backend confirms the
 *     identity is legitimate; it remains NULL when unverified/pending.
 *   - `linking_method` records how the match was determined (email, phone,
 *     BSUID) for audit transparency.
 *   - FIREBASE IDENTITIES AND WHATSAPP BSUID IDENTITIES ARE LOGICALLY
 *     DISTINCT (architectural Correction 9). The `provider` column separates
 *     them; the resolution flow chooses the appropriate path.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

// Re-export the verified types from the database design
export enum ExternalProvider {
  Firebase = 'firebase',
  WhatsApp = 'whatsapp',
}

export enum VerificationStatus {
  Unverified = 'unverified',
  Verified = 'verified',
  Pending = 'pending',
}

export interface ExternalIdentityLink {
  id: string;
  account_id: string;
  contact_id: string;
  provider: ExternalProvider;
  external_project_id: string;
  external_uid: string;
  verification_status: VerificationStatus;
  linking_method?: string | null;
  verified_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface IdentityLinkCreate {
  account_id: string;
  contact_id: string;
  provider: ExternalProvider;
  external_project_id: string;
  external_uid: string;
  linking_method?: string;
}

export interface IdentityLinkUpdate {
  verification_status?: VerificationStatus;
  linking_method?: string;
  verified_at?: string;
}

/**
 * Query external identity links for a given account.
 * Returns all links; the caller filters by provider/uid if needed.
 */
export async function listIdentityLinks(
  supabase: SupabaseClient,
  accountId: string
): Promise<ExternalIdentityLink[]> {
  const { data, error } = await supabase
    .from('external_identity_links')
    .select('*')
    .eq('account_id', accountId);

  if (error) throw error;
  return data as ExternalIdentityLink[];
}

/**
 * Query a single external identity link by the canonical key.
 * Used by the resolution flow to check if an identity is already linked.
 */
export async function getIdentityLinkByKey(
  supabase: SupabaseClient,
  accountId: string,
  provider: ExternalProvider,
  externalProjectId: string,
  externalUid: string
): Promise<ExternalIdentityLink | null> {
  const { data, error } = await supabase
    .from('external_identity_links')
    .select('*')
    .eq('account_id', accountId)
    .eq('provider', provider)
    .eq('external_project_id', externalProjectId)
    .eq('external_uid', externalUid)
    .maybeSingle();

  if (error) throw error;
  return data || null;
}

/**
 * Insert a new external identity link.
 * Returns the inserted link, or throws if the unique constraint is
 * violated (duplicate link for same account/provider/uid).
 * 
 * Caller must ensure the account membership check has been performed
 * before calling this function, or use the service-role client with
 * explicit account_id filtering.
 */
export async function createIdentityLink(
  supabase: SupabaseClient,
  link: IdentityLinkCreate
): Promise<ExternalIdentityLink> {
  const { data, error } = await supabase
    .from('external_identity_links')
    .insert([{
      account_id: link.account_id,
      contact_id: link.contact_id,
      provider: link.provider,
      external_project_id: link.external_project_id,
      external_uid: link.external_uid,
      linking_method: link.linking_method,
      verification_status: 'unverified',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }])
    .select()
    .single();

  if (error) throw error;
  return data as ExternalIdentityLink;
}

/**
 * Update an external identity link's verification status.
 * Only admins+ may change the verification status; the caller must
 * verify account membership before calling this.
 */
export async function updateIdentityLinkVerification(
  supabase: SupabaseClient,
  linkId: string,
  update: IdentityLinkUpdate
): Promise<ExternalIdentityLink> {
  const { data, error } = await supabase
    .from('external_identity_links')
    .update({
      verification_status: update.verification_status,
      linking_method: update.linking_method,
      verified_at: update.verified_at,
      updated_at: new Date().toISOString(),
    })
    .eq('id', linkId)
    .select()
    .single();

  if (error) throw error;
  return data as ExternalIdentityLink;
}

/**
 * Soft-delete / unlink an external identity link.
 * The contact's core identity fields (phone, email, wa_user_id) are
 * NOT modified — only the link row is removed.
 * Only admins+ may unlink.
 */
export async function deleteIdentityLink(
  supabase: SupabaseClient,
  linkId: string,
  accountId: string
): Promise<void> {
  // Explicit account_id filter + RLS policy; only admins+ may unlink.
  const { error } = await supabase
    .from('external_identity_links')
    .delete()
    .eq('id', linkId)
    .eq('account_id', accountId);

  if (error) throw error;
}