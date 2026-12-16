import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

export const runtime = 'nodejs'
const CHUNK_SIZE = 512 * 1024

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const form = await request.formData()
    const uploadId = String(form.get('uploadId') || '')
    const chunkIndex = Number(form.get('chunkIndex'))
    const chunk = form.get('chunk')

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uploadId)) {
      return NextResponse.json({ error: 'Invalid upload ID.' }, { status: 400 })
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || !(chunk instanceof File) || chunk.size < 1 || chunk.size > CHUNK_SIZE) {
      return NextResponse.json({ error: 'Invalid workbook chunk.' }, { status: 400 })
    }

    const { data: upload, error: uploadError } = await ctx.supabase
      .from('crm_catalog_import_uploads')
      .select('id,file_size,total_chunks,status')
      .eq('id', uploadId)
      .eq('account_id', ctx.accountId)
      .single()
    if (uploadError || !upload) {
      return NextResponse.json({ error: 'Workbook upload not found.' }, { status: 404 })
    }
    if (upload.status === 'failed') {
      const { error: resetError } = await ctx.supabase.from('crm_catalog_import_uploads')
        .update({ status: 'uploading', error_message: null, updated_at: new Date().toISOString() })
        .eq('id', uploadId)
        .eq('account_id', ctx.accountId)
      if (resetError) throw new Error(`Could not resume workbook upload: ${resetError.message}`)
    } else if (upload.status !== 'uploading') {
      return NextResponse.json({ error: 'Workbook upload is not accepting this chunk.' }, { status: 409 })
    }
    if (chunkIndex >= upload.total_chunks) {
      return NextResponse.json({ error: 'Chunk index is outside the upload manifest.' }, { status: 400 })
    }

    const expectedSize = Math.min(CHUNK_SIZE, upload.file_size - chunkIndex * CHUNK_SIZE)
    if (chunk.size !== expectedSize) {
      return NextResponse.json({ error: 'Chunk size does not match the upload manifest.' }, { status: 400 })
    }

    const chunkBase64 = Buffer.from(await chunk.arrayBuffer()).toString('base64')
    const { error } = await ctx.supabase
      .from('crm_catalog_import_upload_chunks')
      .upsert({
        upload_id: uploadId,
        account_id: ctx.accountId,
        chunk_index: chunkIndex,
        chunk_base64: chunkBase64,
        chunk_size: chunk.size,
      }, { onConflict: 'upload_id,chunk_index' })
    if (error) throw new Error(`Could not store workbook chunk ${chunkIndex + 1}: ${error.message}`)

    return NextResponse.json({ ok: true, uploadId, chunkIndex, receivedBytes: chunk.size })
  } catch (error) {
    return toErrorResponse(error)
  }
}
