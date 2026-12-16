/**
 * ============================================================================
 * POST /api/identity/resolve — Firebase external identity resolution
 * ============================================================================
 *
 * Auth & Trusted Boundary:
 *   - Authenticates caller via `requireApiKey(request, 'identity:resolve')`.
 *   - `ctx.accountId` is derived from the verified API key hash lookup.
 *   - Caller-supplied `account_id` (if provided) MUST match `ctx.accountId`;
 *     mismatches are rejected with 403 Forbidden.
 *   - `firebase_project_id` MUST be active in `account_firebase_projects` for
 *     `ctx.accountId`; unauthorized projects are rejected with 403 Forbidden.
 */

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import {
  resolveFirebaseIdentity,
  type IdentityResolutionResult,
  type ResolveApiResponse,
} from '@/lib/identity/identity-resolution';
import { VerificationStatus } from '@/lib/identity/external-identity';

const REQUIRED_SCOPE = 'identity:resolve' as const;

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, REQUIRED_SCOPE);

    const body = (await request.json().catch(() => null)) as {
      firebase_project_id: string;
      firebase_uid: string;
      user_email?: string | null;
      user_phone?: string | null;
      account_id?: string;
    } | null;

    if (!body || typeof body !== 'object') {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    const { firebase_project_id, firebase_uid, user_email, user_phone, account_id } = body;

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

    if (!firebase_project_id || typeof firebase_project_id !== 'string') {
      return fail('bad_request', 'firebase_project_id is required and must be a string', 400);
    }
    if (!firebase_uid || typeof firebase_uid !== 'string') {
      return fail('bad_request', 'firebase_uid is required and must be a string', 400);
    }

    // Verify Firebase project authorization for this verified account
    const { data: projectAuth, error: projectAuthErr } = await ctx.supabase
      .from('account_firebase_projects')
      .select('id')
      .eq('account_id', ctx.accountId)
      .eq('firebase_project_id', firebase_project_id)
      .eq('is_active', true)
      .maybeSingle();

    if (projectAuthErr) {
      console.error('[api/identity/resolve] Firebase project auth lookup error:', projectAuthErr);
      return fail('internal', 'Failed to verify Firebase project authorization', 500);
    }
    if (!projectAuth) {
      return fail(
        'forbidden',
        'Firebase project is not authorized for this account',
        403
      );
    }

    const resolution: IdentityResolutionResult = await resolveFirebaseIdentity(
      ctx.supabase,
      firebase_project_id,
      firebase_uid,
      user_email ?? undefined,
      user_phone ?? undefined,
      ctx.accountId
    );

    let contactInfo: {
      id: string;
      name: string | null;
      email: string | null;
      phone: string | null;
      wa_user_id?: string | null;
    } | null = null;

    if ('contactId' in resolution && resolution.contactId) {
      try {
        const { data: contact, error } = await ctx.supabase
          .from('contacts')
          .select('id, name, email, phone, wa_user_id')
          .eq('id', resolution.contactId)
          .eq('account_id', ctx.accountId)
          .single();

        if (!error && contact) {
          contactInfo = {
            id: contact.id,
            name: contact.name ?? null,
            email: contact.email ?? null,
            phone: contact.phone ?? null,
            wa_user_id: contact.wa_user_id ?? null,
          };
        }
      } catch (e) {
        console.warn('[api/identity/resolve] Could not fetch contact details:', e);
      }
    }

    const apiResponse: ResolveApiResponse = {
      result: resolution.result,
      contactId: 'contactId' in resolution ? (resolution.contactId ?? undefined) : undefined,
      contact: contactInfo ?? undefined,
      verificationStatus:
        'verificationStatus' in resolution
          ? resolution.verificationStatus
          : VerificationStatus.Unverified,
      providedEmail: user_email ?? null,
      providedPhone: user_phone ?? null,
    };

    if (resolution.result === 'conflicting_identity') {
      apiResponse.conflictingContactIds = resolution.contactIds;
      apiResponse.manualReviewReason =
        'Identifiers point to different contacts; manual review required';
    } else if (resolution.result === 'manual_review_required') {
      apiResponse.manualReviewReason = resolution.reason;
    }

    return ok(apiResponse, 200);
  } catch (err) {
    console.error('[api/identity/resolve] Unexpected error:', err);
    return toApiErrorResponse(err);
  }
}
