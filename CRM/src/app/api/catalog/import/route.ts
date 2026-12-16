import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { importElectrodyWorkbook, WorkbookValidationError } from '@/lib/catalog/import-service'

export const runtime = 'nodejs'
export const maxDuration = 60

// Vercel's serverless request-body ceiling is below the attached workbook size.
// The dashboard uses the chunked endpoints; this route remains for small workbooks.
const SINGLE_UPLOAD_LIMIT = 3 * 1024 * 1024

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File) || !file.name.toLowerCase().endsWith('.xlsx')) {
      return NextResponse.json({ error: 'Upload an .xlsx workbook in the file field.' }, { status: 400 })
    }
    if (file.size > SINGLE_UPLOAD_LIMIT) {
      return NextResponse.json({
        error: 'This workbook is too large for a single request. Use the dashboard chunked upload.',
        useChunkedUpload: true,
      }, { status: 413 })
    }

    const result = await importElectrodyWorkbook(
      ctx.supabase,
      ctx.accountId,
      ctx.userId,
      file.name,
      Buffer.from(await file.arrayBuffer()),
    )
    return NextResponse.json(result)
  } catch (error) {
    if (error instanceof WorkbookValidationError) {
      return NextResponse.json({ error: error.message, report: error.report }, { status: 422 })
    }
    return toErrorResponse(error)
  }
}
