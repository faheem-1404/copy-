import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

export const runtime = 'nodejs'
const CHUNK_SIZE = 512 * 1024
const MAX_FILE_SIZE = 12 * 1024 * 1024

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const body = await request.json() as Record<string, unknown>
    const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : ''
    const fileSize = Number(body.fileSize)
    const totalChunks = Number(body.totalChunks)

    if (!fileName.toLowerCase().endsWith('.xlsx') || fileName.length > 255) {
      return NextResponse.json({ error: 'Choose a valid .xlsx workbook.' }, { status: 400 })
    }
    if (!Number.isInteger(fileSize) || fileSize < 1 || fileSize > MAX_FILE_SIZE) {
      return NextResponse.json({ error: 'Workbook must be smaller than 12 MB.' }, { status: 413 })
    }
    if (!Number.isInteger(totalChunks) || totalChunks !== Math.ceil(fileSize / CHUNK_SIZE) || totalChunks > 24) {
      return NextResponse.json({ error: 'Invalid chunk manifest.' }, { status: 400 })
    }

    const uploadId = randomUUID()
    const { error } = await ctx.supabase.from('crm_catalog_import_uploads').insert({
      id: uploadId,
      account_id: ctx.accountId,
      created_by: ctx.userId,
      file_name: fileName,
      file_size: fileSize,
      total_chunks: totalChunks,
      status: 'uploading',
    })
    if (error) throw new Error(`Could not start workbook upload: ${error.message}`)

    return NextResponse.json({ ok: true, uploadId, chunkSize: CHUNK_SIZE, totalChunks })
  } catch (error) {
    return toErrorResponse(error)
  }
}
