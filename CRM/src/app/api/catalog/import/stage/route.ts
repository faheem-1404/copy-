import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { stageElectrodyWorkbookDataset, WorkbookValidationError } from '@/lib/catalog/import-service'

export const runtime = 'nodejs'
export const maxDuration = 60
const CHUNK_SIZE = 512 * 1024
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const DATASETS = ['products', 'aliases', 'sku_mappings', 'variants', 'website_mappings'] as const

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const body = await request.json() as Record<string, unknown>
    const uploadId = String(body.uploadId || '')
    const dataset = String(body.dataset || '')
    if (!UUID_RE.test(uploadId) || !DATASETS.includes(dataset as typeof DATASETS[number])) {
      return NextResponse.json({ error: 'Invalid upload ID or catalogue dataset.' }, { status: 400 })
    }
    const { data: upload, error: uploadError } = await ctx.supabase.from('crm_catalog_import_uploads')
      .select('id,file_name,file_size,total_chunks,status,import_run_id')
      .eq('id', uploadId).eq('account_id', ctx.accountId).single()
    if (uploadError || !upload) return NextResponse.json({ error: 'Workbook upload not found.' }, { status: 404 })
    if (!['uploading', 'failed'].includes(upload.status)) return NextResponse.json({ error: 'Workbook upload is not ready for staging.' }, { status: 409 })

    const { data: chunks, error: chunksError } = await ctx.supabase.from('crm_catalog_import_upload_chunks')
      .select('chunk_index,chunk_base64,chunk_size').eq('upload_id', uploadId).eq('account_id', ctx.accountId)
      .order('chunk_index', { ascending: true })
    if (chunksError) throw new Error(`Could not read workbook chunks: ${chunksError.message}`)
    if (!chunks || chunks.length !== upload.total_chunks) return NextResponse.json({ error: 'Workbook upload is incomplete.', receivedChunks: chunks?.length ?? 0, expectedChunks: upload.total_chunks }, { status: 409 })

    const buffers: Buffer[] = []
    let receivedBytes = 0
    for (let index = 0; index < chunks.length; index++) {
      const part = chunks[index]
      const expectedSize = Math.min(CHUNK_SIZE, Number(upload.file_size) - index * CHUNK_SIZE)
      if (part.chunk_index !== index || part.chunk_size !== expectedSize) return NextResponse.json({ error: `Workbook chunk ${index + 1} failed integrity validation.` }, { status: 422 })
      const bytes = Buffer.from(part.chunk_base64, 'base64')
      if (bytes.length !== part.chunk_size) return NextResponse.json({ error: `Workbook chunk ${index + 1} has an invalid byte count.` }, { status: 422 })
      buffers.push(bytes)
      receivedBytes += bytes.length
    }
    if (receivedBytes !== Number(upload.file_size)) return NextResponse.json({ error: 'Uploaded workbook size does not match its manifest.' }, { status: 422 })

    const result = await stageElectrodyWorkbookDataset(ctx.supabase, ctx.accountId, ctx.userId, upload.file_name,
      Buffer.concat(buffers, receivedBytes), dataset as typeof DATASETS[number], upload.import_run_id)
    const { error: saveError } = await ctx.supabase.from('crm_catalog_import_uploads')
      .update({ import_run_id: result.importRunId, status: 'uploading', error_message: null, updated_at: new Date().toISOString() })
      .eq('id', uploadId).eq('account_id', ctx.accountId)
    if (saveError) throw new Error(`Dataset staged but upload checkpoint could not be saved: ${saveError.message}`)
    return NextResponse.json({ ok: true, ...result })
  } catch (error) {
    if (error instanceof WorkbookValidationError) return NextResponse.json({ error: error.message, report: error.report }, { status: 422 })
    return toErrorResponse(error)
  }
}
