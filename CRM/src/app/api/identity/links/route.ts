/**
 * ============================================================================
 * /api/identity/links — Explicit External Identity Link Management
 * ============================================================================
 *
 * Auth & Trusted Boundary:
 *   - Authenticates via `requireApiKey(request, 'identity:resolve')`.
 *   - Account scope is always `ctx.accountId` (caller-supplied `account_id`
 *     must match or is rejected with 403).
 *   - Firebase project must be active in `account_firebase_projects`.
 *   - Never auto-merges contacts; only creates/verifies/removes explicit
 *     `external_identity_links` rows and writes an audit entry to `sync_audit`.
 */

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import {
  createIdentityLink,
  deleteIdentityLink,
  ExternalProvider,
  getIdentityLinkByKey,
  listIdentityLinks,
  updateIdentityLinkVerification,
  VerificationStatus,
} from '@/lib/identity/external-identity';
import { logSyncAction } from '@/lib/sync/sync-audit';

const REQUIRED_SCOPE = 'identity:resolve' as const;

async function isProjectAuthorized(
  supabase: Parameters<typeof listIdentityLinks>[0],
  accountId: string,
  projectId: string
): Promise<boolean> {
  const { data, error } = await supabase
    .from('account_firebase_projects')
    .select('id')
    .eq('account_id', accountId)
    .eq('firebase_project_id', projectId)
    .eq('is_active', true)
    .maybeSingle();

  if (error) throw error;
  return Boolean(data);
}

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, REQUIRED_SCOPE);
    const url = new URL(request.url);
    const contactId = url.searchParams.get('contact_id');
    const externalUid = url.searchParams.get('external_uid');

    if (contactId && !isUuid(contactId)) {
      return fail('bad_request', 'contact_id must be a valid UUID', 400);
    }

    let links = await listIdentityLinks(ctx.supabase, ctx.accountId);
    if (contactId) {
      links = links.filter((l) => l.contact_id === contactId);
    }
    if (externalUid) {
      links = links.filter((l) => l.external_uid === externalUid);
    }

    return ok({ links }, 200);
  } catch (err) {
    console.error('[api/identity/links] GET error:', err);
    return toApiErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, REQUIRED_SCOPE);

    const body = (await request.json().catch(() => null)) as {
      account_id?: string;
      contact_id: string;
      provider?: string;
      external_project_id: string;
      external_uid: string;
      linking_method?: string;
      verify?: boolean;
    } | null;

    if (!body || typeof body !== 'object') {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    const {
      account_id,
      contact_id,
      provider = ExternalProvider.Firebase,
      external_project_id,
      external_uid,
      linking_method = 'manual_explicit',
      verify = false,
    } = body;

    if (account_id !== undefined && account_id !== ctx.accountId) {
      return fail('forbidden', 'API key is not authorized for the requested account_id', 403);
    }
    if (!contact_id || !isUuid(contact_id)) {
      return fail('bad_request', 'contact_id is required and must be a valid UUID', 400);
    }
    if (provider !== ExternalProvider.Firebase && provider !== ExternalProvider.WhatsApp) {
      return fail('bad_request', 'provider must be firebase or whatsapp', 400);
    }
    if (!external_project_id || typeof external_project_id !== 'string') {
      return fail('bad_request', 'external_project_id is required', 400);
    }
    if (!external_uid || typeof external_uid !== 'string') {
      return fail('bad_request', 'external_uid is required', 400);
    }

    if (provider === ExternalProvider.Firebase) {
      const authorized = await isProjectAuthorized(
        ctx.supabase,
        ctx.accountId,
        external_project_id
      );
      if (!authorized) {
        return fail('forbidden', 'Firebase project is not authorized for this account', 403);
      }
    }

    // Verify contact belongs to ctx.accountId (defense in depth alongside DB trigger)
    const { data: contact, error: contactErr } = await ctx.supabase
      .from('contacts')
      .select('id')
      .eq('id', contact_id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (contactErr) {
      return fail('internal', 'Failed to verify contact ownership', 500);
    }
    if (!contact) {
      return fail('forbidden', 'Contact does not belong to this account', 403);
    }

    const existing = await getIdentityLinkByKey(
      ctx.supabase,
      ctx.accountId,
      provider,
      external_project_id,
      external_uid
    );

    if (existing) {
      if (existing.contact_id !== contact_id) {
        return fail(
          'bad_request',
          'External identity is already linked to a different contact',
          409 as unknown as 400
        );
      }

      if (verify && existing.verification_status !== VerificationStatus.Verified) {
        const updated = await updateIdentityLinkVerification(ctx.supabase, existing.id, {
          verification_status: VerificationStatus.Verified,
          linking_method,
          verified_at: new Date().toISOString(),
        });

        await logSyncAction(ctx.supabase, {
          account_id: ctx.accountId,
          source_provider: provider,
          source_project_id: external_project_id,
          source_document_id: external_uid,
          entity_type: 'identity_link',
          action: 'verify',
          status: 'success',
          attempt_number: 1,
          safe_error_message: '',
        }).catch(() => {});

        return ok({ link: updated, created: false }, 200);
      }

      return ok({ link: existing, created: false }, 200);
    }

    let link = await createIdentityLink(ctx.supabase, {
      account_id: ctx.accountId,
      contact_id,
      provider,
      external_project_id,
      external_uid,
      linking_method,
    });

    if (verify) {
      link = await updateIdentityLinkVerification(ctx.supabase, link.id, {
        verification_status: VerificationStatus.Verified,
        linking_method,
        verified_at: new Date().toISOString(),
      });
    }

    await logSyncAction(ctx.supabase, {
      account_id: ctx.accountId,
      source_provider: provider,
      source_project_id: external_project_id,
      source_document_id: external_uid,
      entity_type: 'identity_link',
      action: verify ? 'verify' : 'create',
      status: 'success',
      attempt_number: 1,
      safe_error_message: '',
    }).catch(() => {});

    return ok({ link, created: true }, 201);
  } catch (err) {
    console.error('[api/identity/links] POST error:', err);
    return toApiErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await requireApiKey(request, REQUIRED_SCOPE);
    const url = new URL(request.url);
    const linkId = url.searchParams.get('id');

    if (!linkId || !isUuid(linkId)) {
      return fail('bad_request', 'Query parameter id (UUID) is required', 400);
    }

    const { data: existing, error: fetchErr } = await ctx.supabase
      .from('external_identity_links')
      .select('id, account_id, provider, external_project_id, external_uid')
      .eq('id', linkId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (fetchErr) {
      return fail('internal', 'Failed to look up identity link', 500);
    }
    if (!existing) {
      return fail('not_found', 'Identity link not found', 404);
    }

    await deleteIdentityLink(ctx.supabase, linkId, ctx.accountId);

    await logSyncAction(ctx.supabase, {
      account_id: ctx.accountId,
      source_provider: existing.provider,
      source_project_id: existing.external_project_id,
      source_document_id: existing.external_uid,
      entity_type: 'identity_link',
      action: 'unlink',
      status: 'success',
      attempt_number: 1,
      safe_error_message: '',
    }).catch(() => {});

    return ok({ unlinked: true, id: linkId }, 200);
  } catch (err) {
    console.error('[api/identity/links] DELETE error:', err);
    return toApiErrorResponse(err);
  }
}
