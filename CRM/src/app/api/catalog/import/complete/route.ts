import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { importElectrodyWorkbook, WorkbookValidationError } from '@/lib/catalog/import-service'

export const runtime = 'nodejs'
export const maxDuration = 60
const CHUNK_SIZE = 512 * 1024
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function POST(request: Request) {
  let ctx: Awaited<ReturnType<typeof requireRole>> | null = null
  let uploadId = ''
  try {
    ctx = await requireRole('admin')
    const body = await request.json() as Record<string, unknown>
    uploadId = String(body.uploadId || '')
    if (!UUID_RE.test(uploadId)) {
      return NextResponse.json({ error: 'Invalid upload ID.' }, { status: 400 })
    }

    const { data: upload, error: uploadError } = await ctx.supabase
      .from('crm_catalog_import_uploads')
      .select('*')
      .eq('id', uploadId)
      .eq('account_id', ctx.accountId)
      .single()
    if (uploadError || !upload) {
      return NextResponse.json({ error: 'Workbook upload not found.' }, { status: 404 })
    }
    if (upload.status === 'completed' && upload.result_report) {
      return NextResponse.json(upload.result_report)
    }
    if (!['uploading', 'failed'].includes(upload.status)) {
      return NextResponse.json({ error: 'Workbook upload is not ready to complete.' }, { status: 409 })
    }

    const { data: chunks, error: chunksError } = await ctx.supabase
      .from('crm_catalog_import_upload_chunks')
      .select('chunk_index,chunk_base64,chunk_size')
      .eq('upload_id', uploadId)
      .eq('account_id', ctx.accountId)
      .order('chunk_index', { ascending: true })
    if (chunksError) throw new Error(`Could not read workbook chunks: ${chunksError.message}`)
    if (!chunks || chunks.length !== upload.total_chunks) {
      return NextResponse.json({
        error: 'Workbook upload is incomplete.',
        expectedChunks: upload.total_chunks,
        receivedChunks: chunks?.length ?? 0,
      }, { status: 409 })
    }

    const expectedFileSize = Number(upload.file_size)
    let receivedBytes = 0
    const buffers: Buffer[] = []
    for (let index = 0; index < chunks.length; index++) {
      const part = chunks[index]
      const expectedSize = Math.min(CHUNK_SIZE, expectedFileSize - index * CHUNK_SIZE)
      if (part.chunk_index !== index || part.chunk_size !== expectedSize) {
        return NextResponse.json({ error: `Workbook chunk ${index + 1} failed integrity validation.` }, { status: 422 })
      }
      const bytes = Buffer.from(part.chunk_base64, 'base64')
      if (bytes.length !== part.chunk_size) {
        return NextResponse.json({ error: `Workbook chunk ${index + 1} has an invalid byte count.` }, { status: 422 })
      }
      receivedBytes += bytes.length
      buffers.push(bytes)
    }
    if (receivedBytes !== expectedFileSize) {
      return NextResponse.json({ error: 'Uploaded workbook size does not match its manifest.' }, { status: 422 })
    }

    await ctx.supabase.from('crm_catalog_import_uploads')
      .update({ status: 'uploading', error_message: null, updated_at: new Date().toISOString() })
      .eq('id', uploadId)
      .eq('account_id', ctx.accountId)

    const result = await importElectrodyWorkbook(
      ctx.supabase,
      ctx.accountId,
      ctx.userId,
      upload.file_name,
      Buffer.concat(buffers, receivedBytes),
    )

    const { error: completeError } = await ctx.supabase
      .from('crm_catalog_import_uploads')
      .update({
        status: 'completed',
        import_run_id: result.importRunId,
        result_report: result,
        error_message: null,
        updated_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      })
      .eq('id', uploadId)
      .eq('account_id', ctx.accountId)
    if (completeError) {
      throw new Error(`Catalogue import completed, but upload receipt could not be saved: ${completeError.message}`)
    }

    await ctx.supabase.from('crm_catalog_import_upload_chunks')
      .delete()
      .eq('upload_id', uploadId)
      .eq('account_id', ctx.accountId)

    return NextResponse.json(result)
  } catch (error) {
    if (ctx && uploadId && UUID_RE.test(uploadId)) {
      const message = error instanceof Error ? error.message : 'Unknown workbook upload failure'
      await ctx.supabase.from('crm_catalog_import_uploads')
        .update({ status: 'failed', error_message: message.slice(0, 2000), updated_at: new Date().toISOString() })
        .eq('id', uploadId)
        .eq('account_id', ctx.accountId)
        .neq('status', 'completed')
    }
    if (error instanceof WorkbookValidationError) {
      return NextResponse.json({ error: error.message, report: error.report }, { status: 422 })
    }
    return toErrorResponse(error)
  }
}
