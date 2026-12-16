import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

export const runtime = 'nodejs'
export const maxDuration = 60
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const body = await request.json() as Record<string, unknown>
    const uploadId = String(body.uploadId || '')
    if (!UUID_RE.test(uploadId)) return NextResponse.json({ error: 'Invalid upload ID.' }, { status: 400 })
    const { data: upload, error: uploadError } = await ctx.supabase.from('crm_catalog_import_uploads')
      .select('id,status,import_run_id,result_report').eq('id', uploadId).eq('account_id', ctx.accountId).single()
    if (uploadError || !upload) return NextResponse.json({ error: 'Workbook upload not found.' }, { status: 404 })
    if (upload.status === 'completed' && upload.result_report) return NextResponse.json(upload.result_report)
    if (!upload.import_run_id) return NextResponse.json({ error: 'No staged import run exists yet.' }, { status: 409 })

    const { data: run, error: runError } = await ctx.supabase.from('crm_catalog_import_runs')
      .select('status,report').eq('id', upload.import_run_id).eq('account_id', ctx.accountId).single()
    if (runError || !run) throw new Error('The staged catalogue import run could not be found.')
    let report: Record<string, unknown>
    if (run.status === 'completed') {
      report = run.report as Record<string, unknown>
    } else {
      const { data, error: finalizeError } = await ctx.supabase.rpc('finalize_electrody_catalog_import', { p_run_id: upload.import_run_id })
      if (finalizeError) throw new Error(`Atomic catalogue promotion failed: ${finalizeError.message}`)
      report = data as Record<string, unknown>
    }
    const result = { ok: true, importRunId: upload.import_run_id, report, smokeTests: [], smokeTestWarning: 'Post-import smoke tests are intentionally separate from the atomic import so they cannot time out or roll back a successful catalogue promotion.' }
    const { error: saveError } = await ctx.supabase.from('crm_catalog_import_uploads').update({
      status: 'completed', result_report: result, error_message: null, updated_at: new Date().toISOString(), completed_at: new Date().toISOString(),
    }).eq('id', uploadId).eq('account_id', ctx.accountId)
    if (saveError) throw new Error(`Catalogue import completed, but upload receipt could not be saved: ${saveError.message}`)
    await ctx.supabase.from('crm_catalog_import_upload_chunks').delete().eq('upload_id', uploadId).eq('account_id', ctx.accountId)
    return NextResponse.json(result)
  } catch (error) {
    return toErrorResponse(error)
  }
}
