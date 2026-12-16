import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export const runtime = 'nodejs'

function authorized(request: Request, secret: string) {
  const supplied = request.headers.get('x-cron-secret')
    ?? request.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
    ?? ''
  const a = Buffer.from(supplied)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Re-enable AI after an automatic handoff has been inactive for 12 hours.
 * Conversations assigned to any human agent are excluded by the database RPC.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET || process.env.AUTOMATION_CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  if (!authorized(request, secret)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const admin = supabaseAdmin()
  const { data, error } = await admin.rpc('electrody_resume_stale_ai_handoffs', {
    p_now: new Date().toISOString(),
    p_inactive_for: '12 hours',
    p_limit: 200,
  })
  if (error) {
    console.error('[handoff-reset-cron] sweep failed:', error.message)
    return NextResponse.json({ error: 'handoff reset failed' }, { status: 500 })
  }
  return NextResponse.json(data ?? { resumed_count: 0, conversation_ids: [] })
}
