'use client'

import { useEffect, useCallback, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/hooks/use-auth'
import { canSendMessages } from '@/lib/auth/roles'
import { ENQUIRY_TYPES, ENQUIRY_TYPE_LABELS, type EnquiryType } from '@/lib/sync/enquiry-workflows'
import type { DraftBomItem } from '@/lib/ai/conversation-state'
import type { QuoteLine } from '@/lib/ai/tools/generate-quote'

type Enquiry = { enquiry_type: EnquiryType | null; enquiry_issue_flagged: boolean }
type Candidate = { id: string; sku: string | null; name: string; price: number | null; stockStatus: string; reviewRequired: boolean }
type Quote = {
  id: string; quote_version: number; status: string; currency: string; expires_at: string
  confirmation_message_id: string | null; quote_data: { lines: QuoteLine[]; subtotal: number; totalsNote: string }
}
type Commerce = {
  version: number; items: DraftBomItem[]; questions: string[]; quotes: Quote[]
  history: { version: number; items: DraftBomItem[]; created_at: string }[] | null
  readOnly: boolean
}

async function request<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(url, { method, cache: 'no-store',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? 'The request failed. Try again.')
  return result.data as T
}

export function ConversationWorkspace({ conversationId }: { conversationId: string }) {
  const { accountRole } = useAuth()
  const canEdit = !!accountRole && canSendMessages(accountRole)
  const [open, setOpen] = useState(false)
  const [enquiry, setEnquiry] = useState<Enquiry | null>(null)
  const [commerce, setCommerce] = useState<Commerce | null>(null)
  const [loadFailures, setLoadFailures] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<Candidate[] | null>(null)
  const [working, setWorking] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const [summary, setSummary] = useState<{ summary: string; source: string } | null>(null)
  const [replacing, setReplacing] = useState<number | null>(null)
  const [quoteRequestId, setQuoteRequestId] = useState<string | null>(null)
  const path = `/api/conversations/${conversationId}`

  const load = useCallback(async () => {
    const results = await Promise.allSettled([
      request<Enquiry>(path + '/enquiry'),
      request<Commerce>(path + '/commerce'),
    ])
    setEnquiry(results[0].status === 'fulfilled' ? results[0].value : null)
    setCommerce(results[1].status === 'fulfilled' ? results[1].value : null)
    setLoadFailures(results.flatMap((result) => result.status === 'rejected'
      ? [result.reason instanceof Error ? result.reason.message : 'Could not load this workspace.'] : []))
  }, [path])

  const run = useCallback(async (task: () => Promise<void>) => {
    setWorking(true)
    setFeedback('')
    setError('')
    try { await task() }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The request failed.') }
    finally { setWorking(false) }
  }, [])

  useEffect(() => {
    if (open) void run(load)
  }, [open, run, load])

  const canEditCommerce = canEdit && !commerce?.readOnly

  const editBom = (action: string, fields: Record<string, unknown>) => {
    if (!commerce || commerce.readOnly) return
    void run(async () => {
      const result = await request<Pick<Commerce, 'version' | 'items'>>(path + '/commerce', 'POST', {
        action, ...fields, version: commerce.version,
      })
      setCommerce({ ...commerce, ...result })
      setQuoteRequestId(null)
      setReplacing(null)
      setFeedback('BOM saved.')
      await load()
    })
  }

  const quote = (existing?: Quote) => {
    if (!commerce || commerce.readOnly) return
    void run(async () => {
      const requestId = quoteRequestId ?? crypto.randomUUID()
      if (!existing) setQuoteRequestId(requestId)
      const result = await request<{ quoteVersion: number; note?: string; status?: string }>(path + '/commerce', 'POST', existing
        ? { action: 'confirm_quote', quoteId: existing.id, quoteVersion: existing.quote_version }
        : { action: 'generate_quote', version: commerce.version, requestId })
      setQuoteRequestId(null)
      setFeedback(result.note ?? `Quotation version ${result.quoteVersion} saved.`)
      await load()
    })
  }

  return (
    <details className="w-full" open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="inline-flex cursor-pointer list-none items-center rounded-md border border-border bg-card px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">Enquiry &amp; BOM <span className="ml-2 text-[10px]">Open tools</span></summary>
      {open && <div className="space-y-4 border-t border-border p-3 text-sm">
        {working && <p role="status">Working…</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {loadFailures.map((message, index) => <p key={index} role="alert" className="text-destructive">{message}</p>)}
        {feedback && <p role="status">{feedback}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={working} onClick={() => { setReplacing(null); void run(load) }}>Refresh workspace</Button>
          {canEdit && <Button type="button" size="sm" variant="outline" disabled={working} onClick={() => void run(async () => {
            setSummary(await request<{ summary: string; source: string }>(path + '/commerce', 'POST', { action: 'summarize' }))
          })}>Summarize conversation</Button>}
        </div>
        {summary && <section className="rounded-md border p-2">
          <h3 className="font-medium">{summary.source === 'ai' ? 'AI conversation summary' : 'Recent customer messages'}</h3>
          <p className="whitespace-pre-wrap">{summary.summary}</p>
        </section>}
        {enquiry && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            const saved = await request<Enquiry>(path + '/enquiry', 'PATCH', {
              enquiry_type: enquiry.enquiry_type, enquiry_issue_flagged: enquiry.enquiry_issue_flagged,
            })
            setEnquiry(saved)
            setFeedback('Enquiry saved.')
          })
        }}>
          <label className="grid gap-1">Enquiry type
            <select className="rounded border bg-background p-2" value={enquiry.enquiry_type ?? ''}
              disabled={!canEdit || working} onChange={(e) => setEnquiry({ ...enquiry, enquiry_type: (e.target.value || null) as EnquiryType | null })}>
              <option value="">Unclassified</option>
              {ENQUIRY_TYPES.map((type) => <option key={type} value={type}>{ENQUIRY_TYPE_LABELS[type]}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 py-2">
            <input type="checkbox" checked={enquiry.enquiry_issue_flagged} disabled={!canEdit || working}
              onChange={(e) => setEnquiry({ ...enquiry, enquiry_issue_flagged: e.target.checked })} />
            Needs attention
          </label>
          {canEdit && <Button size="sm" disabled={working}>Save enquiry</Button>}
        </form>}
        {commerce && <>
          {commerce.readOnly && <p role="status">Existing BOM and quotations are read-only until migration 076 is available.</p>}
          <section className="space-y-2">
            <h3 className="font-medium">Bill of materials</h3>
            {commerce.questions.length > 0 && <ul className="list-disc pl-5 text-muted-foreground">
              {commerce.questions.map((question) => <li key={question}>{question}</li>)}
            </ul>}
            {commerce.items.length === 0 && <p className="text-muted-foreground">No items in the current BOM.</p>}
            {commerce.items.map((item, index) => <form key={item.matchedProductId ?? index} className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                if (item.matchedProductId) editBom('set_quantity', { productId: item.matchedProductId, quantity: Number(new FormData(event.currentTarget).get('quantity')) })
              }}>
              <span className="min-w-32 flex-1">{item.name || item.query} {item.sku && `(${item.sku})`}</span>
              {canEditCommerce && item.matchedProductId ? <>
                <Input key={item.quantity} name="quantity" type="number" required min={1} max={999} defaultValue={item.quantity}
                  aria-label={`Quantity for ${item.name || item.query}`} className="w-20" disabled={working} />
                <Button size="sm" variant="outline" disabled={working}>Save quantity</Button>
              </> : <Badge variant="outline">×{item.quantity}{!item.matchedProductId && ' · Needs mapping'}</Badge>}
              {canEditCommerce && <>
                <Button type="button" size="sm" variant="ghost" disabled={working}
                  onClick={() => editBom('remove', { productId: item.matchedProductId, itemIndex: index })}>Remove</Button>
                <Button type="button" size="sm" variant="outline" disabled={working} onClick={() => {
                  setReplacing(index)
                  setQuery(item.query)
                  setMatches(null)
                }}>Find a replacement</Button>
              </>}
            </form>)}
            {canEditCommerce && <form className="flex items-center gap-2" onSubmit={(event) => {
              event.preventDefault()
              const fields = new FormData(event.currentTarget)
              editBom('add_requirement', { name: fields.get('name'), quantity: Number(fields.get('quantity')) })
            }}>
              <Input name="name" required maxLength={160} placeholder="Missing component or requirement" aria-label="Missing component" />
              <Input name="quantity" type="number" required min={1} max={999} defaultValue={1} className="w-20" aria-label="Required quantity" />
              <Button size="sm" variant="outline" disabled={working}>Add requirement</Button>
            </form>}
            {replacing !== null && <p className="text-muted-foreground">
              Replacing {commerce.items[replacing]?.name || commerce.items[replacing]?.query}. Verify compatibility before approving a substitute.
              <Button type="button" variant="ghost" size="sm" onClick={() => setReplacing(null)}>Cancel replacement</Button>
            </p>}
            {canEditCommerce && <form className="flex items-center gap-2" onSubmit={(event) => {
              event.preventDefault()
              void run(async () => {
                const result = await request<{ matches: Candidate[] }>(path + '/commerce?q=' + encodeURIComponent(query))
                setMatches(result.matches)
              })
            }}>
              <Input value={query} onChange={(e) => setQuery(e.target.value)} maxLength={160} required placeholder="Product name, model or SKU" aria-label="Core catalog search" disabled={working} />
              <Button size="sm" variant="outline" disabled={working || !query.trim()}>Search catalog</Button>
            </form>}
            {matches?.length === 0 && <p className="text-muted-foreground">No matches found.</p>}
            {matches?.map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2">
              <div>{item.name}{item.sku && ` · ${item.sku}`}
                <p className="text-xs text-muted-foreground">{item.price === null ? 'Price unverified' : `INR ${item.price.toFixed(2)}`} · {item.stockStatus.replaceAll('_', ' ')}</p>
              </div>
              {item.reviewRequired ? <Badge variant="outline">Mapping needs review</Badge> :
                <Button type="button" size="sm" disabled={working} onClick={() => {
                  if (replacing === null) editBom('add', { productId: item.id, quantity: 1 })
                  else if (window.confirm(`Use ${item.name} as the replacement after reviewing its specifications?`))
                    editBom('replace', { productId: item.id, itemIndex: replacing })
                }}>{replacing === null ? 'Add to BOM' : 'Approve replacement'}</Button>}
            </div>)}
            {!!commerce.history?.length && <details>
              <summary className="cursor-pointer text-muted-foreground">BOM revision history</summary>
              {commerce.history.map((revision) => <p key={revision.version}>Revision {revision.version} · {new Date(revision.created_at).toLocaleString()} · {revision.items.map((item) => `${item.name || item.query} ×${item.quantity}`).join(', ') || 'Empty BOM'}</p>)}
            </details>}
          </section>
          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">Quotations</h3>
              {canEditCommerce && <div className="flex flex-wrap gap-2">
                {commerce.items.length > 0 && <Link className="self-center text-primary underline"
                  href={`/procurement?conversation=${conversationId}&bomVersion=${commerce.version}`}>Draft vendor RFQ</Link>}
                <Button type="button" size="sm" disabled={working || !commerce.items.length} onClick={() => quote()}>Verify prices and generate quote</Button>
              </div>}
            </div>
            {commerce.quotes.length === 0 && <p className="text-muted-foreground">No quotations for this enquiry.</p>}
            {commerce.quotes.map((entry) => <details key={entry.id} className="space-y-2 rounded border p-2">
              <summary className="cursor-pointer">Version {entry.quote_version} · {entry.status} · {entry.currency} {typeof entry.quote_data?.subtotal === 'number' ? entry.quote_data.subtotal.toFixed(2) : 'total unavailable'}</summary>
              <p>Expires {new Date(entry.expires_at).toLocaleString()}</p>
              <ul>{Array.isArray(entry.quote_data?.lines) && entry.quote_data.lines.map((line, index) => line && (
                <li key={line.masterProductId ?? index}>{line.name} ×{line.quantity} · {entry.currency} {typeof line.lineTotal === 'number' ? line.lineTotal.toFixed(2) : 'price unavailable'}{typeof line.stockStatus === 'string' && ` · ${line.stockStatus.replaceAll('_', ' ')}`}</li>
              ))}</ul>
              <p className="text-muted-foreground">{entry.quote_data?.totalsNote}</p>
              {entry.confirmation_message_id && <p>Customer acceptance recorded from the conversation.</p>}
              {canEditCommerce && entry.status === 'open' && <Button type="button" size="sm" variant="outline" disabled={working} onClick={() => quote(entry)}>Verify latest customer confirmation</Button>}
            </details>)}
          </section>
        </>}
      </div>}
    </details>
  )
}
