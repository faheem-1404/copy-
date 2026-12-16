import { NextResponse } from 'next/server'

const missingTables = new Set(['42P01', 'PGRST205'])
const missingColumns = new Set(['42703', 'PGRST204'])
const missingFunctions = new Set(['42883', 'PGRST202'])

export function missingStorageObject(error: unknown, names: readonly string[]): boolean {
  if (!error || typeof error !== 'object' || !('code' in error) || !('message' in error) ||
      typeof error.code !== 'string' || typeof error.message !== 'string') return false
  if (!missingTables.has(error.code) && !missingColumns.has(error.code) && !missingFunctions.has(error.code)) return false
  const message = error.message
  return names.some((name) => new RegExp(`\\b${name}\\b`).test(message))
}

export function storageError(
  operation: string,
  error: unknown,
  options: { feature: string; migration: string; objects: readonly string[] },
) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  const missing = missingStorageObject(error, options.objects)
  const forbidden = code === '42501'
  const safeCode = typeof code === 'string' && /^(?:[0-9A-Z]{5}|PGRST\d{3})$/.test(code) ? code : 'unknown'
  console.error(`[${operation}] storage request failed (${safeCode})`)
  if (missing) {
    return NextResponse.json({
      code: 'schema_upgrade_required',
      error: `${options.feature} storage is unavailable. Ask an administrator to verify migration ${options.migration} and refresh the database API schema.`,
    }, { status: 503 })
  }
  return NextResponse.json({
    code: forbidden ? 'storage_permission_denied' : 'storage_unavailable',
    error: forbidden ? `${options.feature} storage permissions need administrator review.`
      : `${options.feature} storage is temporarily unavailable. Try again.`,
  }, { status: 503 })
}
