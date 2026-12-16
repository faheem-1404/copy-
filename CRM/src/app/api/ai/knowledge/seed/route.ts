import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadEmbeddingsKey } from '@/lib/ai/config'
import { seedDefaultKnowledgeForAccount } from '@/lib/ai/default-knowledge'

/**
 * POST /api/ai/knowledge/seed  (admin+)
 *
 * Idempotently seed the default ELECTRODY knowledge base documents for
 * the caller's authenticated account and ingest their chunks.
 */
export async function POST() {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-kb-seed:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { key: embeddingsApiKey } = await loadEmbeddingsKey(accountId)
    const result = await seedDefaultKnowledgeForAccount(supabase, {
      accountId,
      userId,
      embeddingsApiKey,
    })

    return NextResponse.json({
      success: result.errors.length === 0,
      ...result,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
