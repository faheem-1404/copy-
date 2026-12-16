import type { SupabaseClient } from '@supabase/supabase-js'
import { requireRole } from '@/lib/auth/account'
import { parseElectrodyWorkbook } from '@/lib/catalog/workbook-import'
import { searchWorkbookCatalog } from '@/lib/catalog/search'
import { getCoreLiveProducts } from '@/lib/catalog/core-live'

type ImportSupabase = Awaited<ReturnType<typeof requireRole>>['supabase']
type ImportDataset = 'products' | 'aliases' | 'sku_mappings' | 'variants' | 'website_mappings'

export class WorkbookValidationError extends Error {
  report: Record<string, unknown>

  constructor(message: string, report: Record<string, unknown>) {
    super(message)
    this.name = 'WorkbookValidationError'
    this.report = report
  }
}

async function stageChunks(
  supabase: ImportSupabase,
  runId: string,
  dataset: ImportDataset,
  rows: Array<Record<string, unknown>>,
) {
  // A single bounded RPC gives each batch a controlled database timeout.
  // Two concurrent batches balance throughput without overwhelming Postgres.
  const STAGING_BATCH_SIZE = 500
  const STAGING_CONCURRENCY = 2
  for (let offset = 0; offset < rows.length; offset += STAGING_BATCH_SIZE * STAGING_CONCURRENCY) {
    const batches = Array.from({ length: STAGING_CONCURRENCY }, (_, batchIndex) => {
      const start = offset + batchIndex * STAGING_BATCH_SIZE
      return start < rows.length
        ? { start, rows: rows.slice(start, start + STAGING_BATCH_SIZE) }
        : null
    }).filter((batch): batch is { start: number; rows: Array<Record<string, unknown>> } => batch !== null)

    await Promise.all(batches.map(async (batch) => {
      const rpcRows = batch.rows.map((row) => ({
        record_key: row.record_key,
        dataset: row.dataset,
        payload: row.payload,
      }))
      const { error } = await supabase.rpc('stage_electrody_catalog_import_batch', {
        p_run_id: runId,
        p_dataset: dataset,
        p_rows: rpcRows,
      })
      if (error) {
        throw new Error(`Catalogue staging failed for ${dataset} rows ${batch.start + 1}-${batch.start + batch.rows.length}: ${error.message}`)
      }
    }))
  }
}

function stageRows(
  runId: string,
  accountId: string,
  dataset: ImportDataset,
  rows: Array<Record<string, unknown>>,
  keyFor: (row: Record<string, unknown>) => string,
) {
  return rows.map((payload) => ({
    run_id: runId,
    account_id: accountId,
    dataset,
    record_key: keyFor(payload),
    payload,
  }))
}

export async function importElectrodyWorkbook(
  supabase: ImportSupabase,
  accountId: string,
  userId: string,
  fileName: string,
  buffer: Buffer,
) {
  const batch = parseElectrodyWorkbook(buffer)
  if (batch.report.duplicateProductIds || batch.report.invalidRows || batch.report.foreignKeyViolations) {
    throw new WorkbookValidationError(
      'Workbook validation failed; no production rows were changed.',
      batch.report as unknown as Record<string, unknown>,
    )
  }

  const expectedCounts = {
    products: batch.products.length,
    aliases: batch.aliases.length,
    sku_mappings: batch.skuMappings.length,
    variants: batch.variants.length,
    website_mappings: batch.mappings.length,
  }
  const runReport = {
    ...batch.report,
    expectedCounts,
    expectedApprovedMappings: batch.report.approvedMappings,
    expectedPendingMappings: batch.report.unapprovedMappings,
  }

  const { data: run, error: runError } = await supabase
    .from('crm_catalog_import_runs')
    .insert({
      account_id: accountId,
      created_by: userId,
      file_name: fileName,
      workbook_version: batch.version,
      status: 'staging',
      report: runReport,
    })
    .select('id')
    .single()
  if (runError || !run) {
    throw new Error(`Could not create catalogue import run: ${runError?.message ?? 'missing run id'}`)
  }

  try {
    const products = batch.products as Array<Record<string, unknown>>
    const aliases = batch.aliases as Array<Record<string, unknown>>
    const skuMappings = batch.skuMappings as Array<Record<string, unknown>>
    const variants = batch.variants as Array<Record<string, unknown>>
    const mappings = batch.mappings as Array<Record<string, unknown>>

    const datasets = [
      stageRows(run.id, accountId, 'products', products, (row) => String(row.master_product_id)),
      stageRows(run.id, accountId, 'aliases', aliases, (row) => [row.master_product_id, row.alias, row.source_reference, row.source_row_number].join('|')),
      stageRows(run.id, accountId, 'sku_mappings', skuMappings, (row) => [row.master_product_id, row.original_sku, row.source_reference, row.source_row_number].join('|')),
      stageRows(run.id, accountId, 'variants', variants, (row) => [row.master_product_id, row.source_row_number].join('|')),
      stageRows(run.id, accountId, 'website_mappings', mappings, (row) => String(row.website_product_id)),
    ]

    const datasetNames: ImportDataset[] = ['products', 'aliases', 'sku_mappings', 'variants', 'website_mappings']
    for (let index = 0; index < datasets.length; index++) {
      const datasetName = datasetNames[index]
      const datasetRows = datasets[index]
      if (!datasetName || !datasetRows) throw new Error('Catalogue dataset manifest is incomplete.')
      await stageChunks(supabase, run.id, datasetName, datasetRows)
    }

    const { data: finalized, error: finalizeError } = await supabase.rpc(
      'finalize_electrody_catalog_import',
      { p_run_id: run.id },
    )
    if (finalizeError) throw new Error(`Atomic catalogue promotion failed: ${finalizeError.message}`)

    // Smoke tests run only after the atomic commit. A failed live lookup is
    // reported separately and must never relabel a successful import as failed.
    let smokeTests: Array<Record<string, unknown>> = []
    let smokeTestWarning: string | null = null
    try {
      smokeTests = await Promise.all(['ESP32', 'BME280', 'HC-SR04'].map(async (query) => {
        const search = await searchWorkbookCatalog(supabase as unknown as SupabaseClient, accountId, query, 5)
        const approved = search.matches.filter((match) => !match.reviewRequired && match.websiteProductId)
        const live = await getCoreLiveProducts(approved.map((match) => match.websiteProductId!))
        return {
          query,
          searchStatus: search.status,
          matchCount: search.matches.length,
          pendingIdentityReviewCount: search.matches.filter((match) => match.reviewRequired).length,
          livePriceVerifiedCount: [...live.values()].filter((match) => match.price !== null).length,
          liveStockVerifiedCount: [...live.values()].filter((match) => match.stockStatus !== 'unknown').length,
          matches: search.matches.map((match) => {
            const current = match.websiteProductId ? live.get(match.websiteProductId) : undefined
            return {
              masterProductId: match.masterProductId,
              name: match.name,
              websiteProductId: match.websiteProductId,
              sku: current?.sku ?? match.sku,
              reviewRequired: match.reviewRequired,
              livePrice: current?.price ?? null,
              stockStatus: current?.stockStatus ?? 'not_verified',
              stockQuantity: current?.stockQuantity ?? null,
            }
          }),
        }
      }))
      if (smokeTests.some((test) => Number(test.livePriceVerifiedCount) === 0)) {
        smokeTestWarning = 'One or more searches did not return a verified live website price. Check the Core API and identity approvals before quoting.'
      }
    } catch (smokeError) {
      smokeTestWarning = smokeError instanceof Error ? smokeError.message : 'Catalogue smoke tests could not complete.'
    }

    return {
      ok: true as const,
      importRunId: run.id,
      workbookVersion: batch.version,
      report: finalized,
      smokeTests,
      smokeTestWarning,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown import failure'
    await supabase
      .from('crm_catalog_import_runs')
      .update({ status: 'failed', error_message: message.slice(0, 2000) })
      .eq('id', run.id)
      .eq('account_id', accountId)
    throw error
  }
}


export async function stageElectrodyWorkbookDataset(
  supabase: ImportSupabase,
  accountId: string,
  userId: string,
  fileName: string,
  buffer: Buffer,
  dataset: ImportDataset,
  existingRunId?: string | null,
) {
  const batch = parseElectrodyWorkbook(buffer)
  if (batch.report.duplicateProductIds || batch.report.invalidRows || batch.report.foreignKeyViolations) {
    throw new WorkbookValidationError('Workbook validation failed; no production rows were changed.', batch.report as unknown as Record<string, unknown>)
  }
  const expectedCounts = {
    products: batch.products.length,
    aliases: batch.aliases.length,
    sku_mappings: batch.skuMappings.length,
    variants: batch.variants.length,
    website_mappings: batch.mappings.length,
  }
  const runReport = { ...batch.report, expectedCounts, expectedApprovedMappings: batch.report.approvedMappings, expectedPendingMappings: batch.report.unapprovedMappings }
  let runId = existingRunId ?? null
  if (runId) {
    const { data: existing, error } = await supabase.from('crm_catalog_import_runs')
      .select('id,workbook_version,status').eq('id', runId).eq('account_id', accountId).single()
    if (error || !existing) throw new Error('The resumable catalogue import run was not found.')
    if (existing.status !== 'staging' || existing.workbook_version !== batch.version) throw new Error('The workbook changed or the import run is no longer resumable. Start a new upload.')
  } else {
    const { data: run, error } = await supabase.from('crm_catalog_import_runs').insert({
      account_id: accountId, created_by: userId, file_name: fileName, workbook_version: batch.version, status: 'staging', report: runReport,
    }).select('id').single()
    if (error || !run) throw new Error(`Could not create catalogue import run: ${error?.message ?? 'missing run id'}`)
    runId = run.id
  }
  const products = batch.products as Array<Record<string, unknown>>
  const aliases = batch.aliases as Array<Record<string, unknown>>
  const skuMappings = batch.skuMappings as Array<Record<string, unknown>>
  const variants = batch.variants as Array<Record<string, unknown>>
  const mappings = batch.mappings as Array<Record<string, unknown>>
  const rowsByDataset: Record<ImportDataset, Array<Record<string, unknown>>> = {
    products: stageRows(runId!, accountId, 'products', products, (row) => String(row.master_product_id)),
    aliases: stageRows(runId!, accountId, 'aliases', aliases, (row) => [row.master_product_id, row.alias, row.source_reference, row.source_row_number].join('|')),
    sku_mappings: stageRows(runId!, accountId, 'sku_mappings', skuMappings, (row) => [row.master_product_id, row.original_sku, row.source_reference, row.source_row_number].join('|')),
    variants: stageRows(runId!, accountId, 'variants', variants, (row) => [row.master_product_id, row.source_row_number].join('|')),
    website_mappings: stageRows(runId!, accountId, 'website_mappings', mappings, (row) => String(row.website_product_id)),
  }
  // A previous request may have committed this entire dataset before the
  // browser lost its response. Do not upsert thousands of identical rows again:
  // that needlessly burns the Postgres statement timeout on safe retries.
  // Supabase REST responses are capped (commonly at 1,000 rows). Page
  // through every staged key; otherwise large datasets appear partially
  // staged and retries re-upsert thousands of already committed rows.
  const existingKeys = new Set<string>()
  const pageSize = 1000
  for (let offset = 0; ; offset += pageSize) {
    const { data: existingRows, error: existingError } = await supabase
      .from('crm_catalog_import_staging')
      .select('record_key')
      .eq('run_id', runId!)
      .eq('account_id', accountId)
      .eq('dataset', dataset)
      .order('record_key', { ascending: true })
      .range(offset, offset + pageSize - 1)
    if (existingError) throw new Error(`Could not verify staged ${dataset} rows: ${existingError.message}`)
    for (const row of existingRows ?? []) existingKeys.add(row.record_key)
    if (!existingRows || existingRows.length < pageSize) break
  }
  if (existingKeys.size > rowsByDataset[dataset].length) {
    throw new Error(`Staged ${dataset} row count exceeds the validated workbook manifest; start a fresh import run.`)
  }
  // Resume only missing rows. Re-upserting already committed JSON payloads
  // is expensive and was causing Postgres statement timeouts on retries.
  const missingRows = rowsByDataset[dataset].filter((row) => !existingKeys.has(String(row.record_key)))
  if (missingRows.length > 0) await stageChunks(supabase, runId!, dataset, missingRows)
  return { importRunId: runId!, workbookVersion: batch.version, dataset, stagedRows: rowsByDataset[dataset].length, report: runReport }
}
