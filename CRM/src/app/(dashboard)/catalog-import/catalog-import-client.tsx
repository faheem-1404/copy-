'use client'

import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'

async function fetchWithRetry(
  input: RequestInfo | URL,
  init: RequestInit,
  attempts = 3,
): Promise<Response> {
  let lastError: unknown
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetch(input, init)
      if (response.ok || ![408, 425, 429, 500, 502, 503, 504].includes(response.status) || attempt === attempts - 1) {
        return response
      }
      lastError = new Error(`Temporary import endpoint response: HTTP ${response.status}`)
    } catch (error) {
      lastError = error
      if (attempt === attempts - 1) throw error
    }
    await new Promise((resolve) => setTimeout(resolve, 700 * (2 ** attempt)))
  }
  throw lastError instanceof Error ? lastError : new Error('Import request failed after retries.')
}

async function readResponseJson<T>(response: Response): Promise<T> {
  const body = await response.text()
  if (!body) return {} as T
  try {
    return JSON.parse(body) as T
  } catch {
    const detail = body.replace(/\s+/g, ' ').trim().slice(0, 240)
    throw new Error(
      `Import server returned a non-JSON response (HTTP ${response.status}). ${detail || 'Please retry; the upload remains resumable.'}`,
    )
  }
}

type ImportResult = {
  ok?: boolean
  importRunId?: string
  workbookVersion?: string
  report?: Record<string, unknown>
  smokeTests?: Array<Record<string, unknown>>
  smokeTestWarning?: string | null
  error?: string
}

export default function CatalogImportClient() {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [progress, setProgress] = useState(0)
  const [phase, setPhase] = useState('Ready to import')
  const [activeUpload, setActiveUpload] = useState<{ uploadId: string; fileName: string; fileSize: number } | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!file || busy) return
    setBusy(true)
    setError(null)
    setResult(null)
    setProgress(0)
    setPhase('Preparing workbook upload')
    try {
      const chunkSize = 512 * 1024
      const totalChunks = Math.ceil(file.size / chunkSize)
      let uploadId = activeUpload?.fileName === file.name && activeUpload.fileSize === file.size
        ? activeUpload.uploadId
        : null

      if (!uploadId) {
        const startResponse = await fetch('/api/catalog/import/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ fileName: file.name, fileSize: file.size, totalChunks }),
        })
        const startPayload = await readResponseJson<{ uploadId?: string; error?: string }>(startResponse)
        if (!startResponse.ok || !startPayload.uploadId) {
          throw new Error(startPayload.error || `Could not start upload (HTTP ${startResponse.status})`)
        }
        uploadId = startPayload.uploadId
        setActiveUpload({ uploadId, fileName: file.name, fileSize: file.size })
      }

      setPhase('Uploading workbook')
      for (let index = 0; index < totalChunks; index++) {
        const start = index * chunkSize
        const part = file.slice(start, Math.min(start + chunkSize, file.size))
        const form = new FormData()
        form.set('uploadId', uploadId)
        form.set('chunkIndex', String(index))
        form.set('chunk', part, `${file.name}.part`)
        const chunkResponse = await fetchWithRetry('/api/catalog/import/chunk', {
          method: 'POST',
          body: form,
          credentials: 'same-origin',
        })
        const chunkPayload = await readResponseJson<{ error?: string }>(chunkResponse)
        if (!chunkResponse.ok) {
          throw new Error(chunkPayload.error || `Workbook chunk ${index + 1} failed (HTTP ${chunkResponse.status})`)
        }
        setProgress(Math.round(((index + 1) / totalChunks) * 30))
      }

      const datasets = ['products', 'aliases', 'sku_mappings', 'variants', 'website_mappings']
      for (let index = 0; index < datasets.length; index++) {
        setPhase(`Staging ${datasets[index].replaceAll('_', ' ')}`)
        const stageResponse = await fetchWithRetry('/api/catalog/import/stage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ uploadId, dataset: datasets[index] }),
        })
        const stagePayload = await readResponseJson<{ ok?: boolean; error?: string }>(stageResponse)
        if (!stageResponse.ok || !stagePayload.ok) {
          throw new Error(stagePayload.error || `Could not stage ${datasets[index]} (HTTP ${stageResponse.status})`)
        }
        setProgress(30 + Math.round(((index + 1) / (datasets.length + 1)) * 60))
      }

      setPhase('Promoting all five datasets atomically')
      setProgress(95)
      const finalizeResponse = await fetchWithRetry('/api/catalog/import/finalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ uploadId }),
      })
      const payload = await readResponseJson<ImportResult>(finalizeResponse)
      if (!finalizeResponse.ok || !payload.ok) {
        throw new Error(payload.error || `Atomic promotion failed (HTTP ${finalizeResponse.status})`)
      }
      setProgress(100)
      setPhase('Import completed and verified')
      setResult(payload)
      setActiveUpload(null)
    } catch (cause) {
      setPhase('Import paused — safe to retry')
      setError(cause instanceof Error ? cause.message : 'Catalogue import failed. Retry to resume the chunk upload.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 p-6">
      <header className="space-y-2">
        <p className="text-sm font-medium text-muted-foreground">ELECTRODY · Admin tools</p>
        <h1 className="text-2xl font-semibold tracking-tight">Master catalogue import</h1>
        <p className="text-sm text-muted-foreground">
          Upload the approved ELECTRODY workbook. The importer validates and stages all five
          catalogue datasets before promoting them together in one database transaction.
        </p>
      </header>

      <section className="space-y-4 rounded-xl border bg-card p-5">
        <div className="space-y-1">
          <h2 className="font-medium">Workbook source</h2>
          <p className="text-sm text-muted-foreground">
            Expected source: Electrody_fire data ready! (1)(6).xlsx. Images are not enriched or
            replaced by this import.
          </p>
        </div>
        <form onSubmit={submit} className="space-y-4">
          <input
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null)
              setError(null)
              setResult(null)
              setProgress(0)
              setActiveUpload(null)
            }}
            className="block w-full rounded-lg border border-input bg-background p-3 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-2 file:text-sm file:font-medium"
          />
          {file && (
            <p className="text-xs text-muted-foreground">
              Selected: {file.name} · {(file.size / 1024 / 1024).toFixed(2)} MB
            </p>
          )}
          <Button type="submit" disabled={!file || busy}>
            {busy ? `${phase}… ${progress}%` : 'Import master catalogue'}
          </Button>
          {busy && (
            <div className="space-y-1" aria-live="polite">
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
              </div>
              <p className="text-xs text-muted-foreground">{phase}. Automatic retries are enabled; production changes happen together only after all five datasets pass validation.</p>
            </div>
          )}
        </form>
      </section>

      {error && (
        <section role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm">
          <p className="font-medium text-destructive">Import not completed</p>
          <p className="mt-1 break-words">{error}</p>
        </section>
      )}

      {result?.ok && (
        <section className="space-y-3 rounded-xl border bg-card p-5">
          <div>
            <p className="font-medium text-emerald-600">Catalogue import completed</p>
            <p className="text-xs text-muted-foreground">Run ID: {result.importRunId}</p>
            <p className="text-xs text-muted-foreground break-all">Workbook SHA-256: {result.workbookVersion}</p>
          </div>
          <pre className="max-h-[28rem] overflow-auto rounded-lg bg-muted p-3 text-xs">
            {JSON.stringify({ report: result.report, smokeTests: result.smokeTests, smokeTestWarning: result.smokeTestWarning }, null, 2)}
          </pre>
        </section>
      )}
    </main>
  )
}
