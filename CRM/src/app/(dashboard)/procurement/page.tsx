'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useAuth } from '@/hooks/use-auth'
import { hasMinRole } from '@/lib/auth/roles'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'

type Vendor = { id: string; name: string; contact_name: string | null; email: string | null; phone: string | null }
type Item = { name: string; sku?: string; quantity: number }
type ResponseLine = { line: number; unitPrice: number | null; availableQuantity: number }
type VendorResponse = { id: string; evidence: string; lines: ResponseLine[] }
type Revision = { version: number; items: Item[]; sent_at: string | null; responses: VendorResponse[] }
type Rfq = { id: string; vendor_id: string; title: string; revisions: Revision[] }
type Purchase = {
  id: string; response_id: string; status: string; supplier_reference: string | null
  lines: (ResponseLine & { part: Item; quantity: number })[]
  receipts: { quantities: Record<string, number> }[]
}
type Workspace = { vendors: Vendor[]; rfqs: Rfq[]; purchases: Purchase[] }
type Mutate = (action: string, data: Record<string, unknown>, message: string) => Promise<void>

function parseItems(value: FormDataEntryValue | null) {
  return String(value ?? '').split('\n').filter((line) => line.trim()).map((line) => {
    const split = line.lastIndexOf(',')
    const name = split < 0 ? line.trim() : line.slice(0, split).trim()
    return { name, quantity: split < 0 ? 0 : Number(line.slice(split + 1)) }
  })
}

export default function ProcurementPage() {
  return <Suspense fallback={<p>Loading procurement…</p>}><Procurement /></Suspense>
}

function Procurement() {
  const { accountRole } = useAuth()
  const canWrite = !!accountRole && hasMinRole(accountRole, 'agent')
  const canApprove = !!accountRole && hasMinRole(accountRole, 'admin')
  const search = useSearchParams()
  const conversationId = search.get('conversation')
  const bomVersion = Number(search.get('bomVersion'))
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [vendor, setVendor] = useState<Vendor | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [tab, setTab] = useState<'vendors' | 'rfqs' | 'purchases'>(conversationId ? 'rfqs' : search.get('view') === 'purchases' ? 'purchases' : 'vendors')
  const pending = useRef<{ payload: string; id: string } | null>(null)

  const load = useCallback(async () => {
    const response = await fetch('/api/procurement', { cache: 'no-store' })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || 'Unable to load procurement.')
    setWorkspace(result.data)
  }, [])
  useEffect(() => {
    void load().catch((failure) => setError(failure.message))
  }, [load])

  const mutate: Mutate = async (action, data, message) => {
    if (busy) return
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const payload = JSON.stringify({ action, data })
      const requestId = pending.current?.payload === payload ? pending.current.id : crypto.randomUUID()
      pending.current = { payload, id: requestId }
      const response = await fetch('/api/procurement', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, action, data }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not save the change.')
      pending.current = null
      setStatus(message)
      await load()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the change.')
    } finally { setBusy(false) }
  }

  return <div className="space-y-5">
    <h1 className="text-2xl font-bold">Procurement</h1>
    <nav className="flex flex-wrap gap-2" aria-label="Procurement sections">
      {(['vendors', 'rfqs', 'purchases'] as const).map((value) => <Button key={value} type="button"
        variant={tab === value ? 'default' : 'outline'} aria-pressed={tab === value}
        onClick={() => setTab(value)}>{value === 'rfqs' ? 'RFQs' : value === 'vendors' ? 'Vendors' : 'Purchases'}</Button>)}
      <Button type="button" variant="ghost" onClick={() => void load().then(() => setError('')).catch((failure) => setError(failure.message))}>Refresh</Button>
    </nav>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {(status || busy) && <p role="status">{busy ? 'Saving…' : status}</p>}
    {!workspace && !error && <p role="status">Loading procurement…</p>}
    {workspace && tab === 'vendors' && <section className="space-y-3">
      {canApprove && <form className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2" key={vendor?.id ?? 'new'} onSubmit={(event) => {
        event.preventDefault()
        const fields = Object.fromEntries(new FormData(event.currentTarget))
        void mutate('save_vendor', { id: vendor?.id, ...fields }, 'Vendor saved.')
      }}>
        <h2 className="font-medium sm:col-span-2">{vendor ? 'Edit vendor' : 'Add vendor'}</h2>
        <label>Name<Input name="name" required maxLength={160} defaultValue={vendor?.name} /></label>
        <label>Contact name<Input name="contactName" maxLength={160} defaultValue={vendor?.contact_name ?? ''} /></label>
        <label>Email<Input name="email" type="email" maxLength={254} defaultValue={vendor?.email ?? ''} /></label>
        <label>Phone<Input name="phone" type="tel" maxLength={32} defaultValue={vendor?.phone ?? ''} /></label>
        <div className="flex gap-2"><Button disabled={busy}>Save vendor</Button>{vendor && <Button type="button" variant="outline" onClick={() => setVendor(null)}>New vendor</Button>}</div>
      </form>}
      {!workspace.vendors.length && <p className="text-muted-foreground">No vendors have been added.</p>}
      {workspace.vendors.map((entry) => <article key={entry.id} className="flex flex-wrap justify-between gap-2 rounded-lg border bg-card p-4">
        <div><h2 className="font-medium">{entry.name}</h2><p className="text-sm text-muted-foreground">{[entry.contact_name, entry.email, entry.phone].filter(Boolean).join(' · ')}</p>
          <p className="text-sm">{workspace.rfqs.filter((rfq) => rfq.vendor_id === entry.id).length} RFQs in the current list</p>
        </div>
        {canApprove && <Button type="button" variant="outline" onClick={() => setVendor(entry)}>Edit {entry.name}</Button>}
      </article>)}
    </section>}
    {workspace && tab === 'rfqs' && <section className="space-y-3">
      {canWrite && workspace.vendors.length > 0 && <form className="grid gap-3 rounded-lg border bg-card p-4" onSubmit={(event) => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        void mutate('create_rfq', { title: fields.get('title'), vendorId: fields.get('vendorId'),
          ...(conversationId ? { conversationId, bomVersion } : { items: parseItems(fields.get('items')) }),
        }, 'RFQ draft saved.')
      }}>
        <h2 className="font-medium">{conversationId ? 'Draft RFQ from conversation BOM' : 'Draft RFQ'}</h2>
        <label>Title<Input name="title" required maxLength={160} /></label>
        <label>Vendor<select name="vendorId" required defaultValue="" className="block rounded border bg-background p-2">
          <option value="" disabled>Select vendor</option>
          {workspace.vendors.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select></label>
        {!conversationId && <label>One component and quantity per line, separated by a comma
          <Textarea name="items" required maxLength={4800} placeholder="ESP32 dev board, 10" />
        </label>}
        <Button className="w-fit" disabled={busy}>Save RFQ draft</Button>
      </form>}
      {canWrite && !workspace.vendors.length && <p>Add a vendor to start an RFQ.</p>}
      {!workspace.rfqs.length && <p className="text-muted-foreground">No RFQs recorded.</p>}
      {workspace.rfqs.map((rfq) => {
        const revisions = [...rfq.revisions].sort((a, b) => b.version - a.version)
        const latest = revisions[0]
        const supplier = workspace.vendors.find((entry) => entry.id === rfq.vendor_id)
        return <details key={rfq.id} className="space-y-3 rounded-lg border bg-card p-4">
          <summary className="cursor-pointer font-medium">{rfq.title} · {supplier?.name ?? 'Vendor'}</summary>
          {canWrite && latest && <form className="space-y-2" onSubmit={(event) => {
            event.preventDefault()
            void mutate('revise_rfq', { rfqId: rfq.id, expectedVersion: latest.version, items: parseItems(new FormData(event.currentTarget).get('items')) }, 'RFQ revision saved.')
          }}>
            <label>Revision items, one component and quantity per line
              <Textarea key={latest.version} name="items" required maxLength={4800} defaultValue={latest.items.map((item) => `${item.name}, ${item.quantity}`).join('\n')} />
            </label>
            <Button size="sm" variant="outline" disabled={busy}>Save new revision</Button>
          </form>}
          {revisions.map((revision) => <RfqRevision key={revision.version} rfq={rfq} revision={revision} canWrite={canWrite}
            busy={busy} mutate={mutate} notify={setStatus} reportError={setError} />)}
        </details>
      })}
    </section>}
    {workspace && tab === 'purchases' && <section className="space-y-3">
      {!workspace.purchases.length && <p className="text-muted-foreground">No purchase requests recorded.</p>}
      {workspace.purchases.map((purchase) => <PurchaseCard key={purchase.id} purchase={purchase} workspace={workspace}
        canWrite={canWrite} canApprove={canApprove} busy={busy} mutate={mutate} />)}
    </section>}
  </div>
}

function RfqRevision({ rfq, revision, canWrite, busy, mutate, notify, reportError }: {
  rfq: Rfq; revision: Revision; canWrite: boolean; busy: boolean; mutate: Mutate
  notify: (message: string) => void; reportError: (message: string) => void
}) {
  return <div className="space-y-2 rounded-md border p-3">
    <h3 className="font-medium">Version {revision.version} <Badge variant="outline">{revision.sent_at ? 'Sent recorded' : 'Draft'}</Badge></h3>
    <ul className="list-disc pl-5">{revision.items.map((item, index) => <li key={index}>{item.name}{item.sku && ` (${item.sku})`} × {item.quantity}</li>)}</ul>
    <div className="flex gap-2">
      <Button type="button" size="sm" variant="outline" onClick={() => {
        const items = revision.items.map((item) => `- ${item.name}${item.sku ? ` (${item.sku})` : ''} × ${item.quantity}`).join('\n')
        void navigator.clipboard.writeText(`Request for quotation: ${rfq.title} (version ${revision.version})\n${items}\nPlease quote unit price in INR, availability and lead time.`)
          .then(() => notify('RFQ draft copied.'), () => reportError('Could not copy the RFQ draft.'))
      }}>Copy RFQ draft</Button>
      {canWrite && !revision.sent_at && <Button type="button" size="sm" disabled={busy} onClick={() => {
        if (window.confirm('Record this version as already sent to the vendor?')) {
          void mutate('record_sent', { rfqId: rfq.id, version: revision.version }, 'RFQ marked as sent.')
        }
      }}>Record as already sent</Button>}
    </div>
    {revision.sent_at && !revision.responses.length && <p className="text-muted-foreground">Awaiting vendor response.</p>}
    {canWrite && revision.sent_at && <details className="space-y-2">
      <summary className="cursor-pointer">Record vendor response</summary>
      <form className="space-y-2" onSubmit={(event) => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        const lines = revision.items.flatMap((_, line) => {
          const quantity = fields.get(`available-${line}`)
          const price = fields.get(`price-${line}`)
          if (quantity === '' && price === '') return []
          return [{ line, availableQuantity: quantity === '' ? 0 : Number(quantity), unitPrice: price === '' ? null : Number(price) }]
        })
        void mutate('record_response', { rfqId: rfq.id, version: revision.version, evidence: fields.get('evidence'), lines }, 'Vendor evidence saved.')
      }}>
        <label>Vendor message or evidence reference<Textarea name="evidence" required maxLength={4000} /></label>
        {revision.items.map((item, line) => <div key={line} className="grid gap-2 sm:grid-cols-3">
          <span>{item.name}</span><label>Available quantity<Input type="number" min={0} max={999} step={1} name={`available-${line}`} /></label>
          <label>Quoted unit price (INR)<Input type="number" min={0} max={10000000} step="0.01" name={`price-${line}`} /></label>
        </div>)}
        <Button size="sm" disabled={busy}>Save vendor response</Button>
      </form>
    </details>}
    {revision.responses.map((response) => <div key={response.id} className="space-y-2 border-t pt-2">
      <p className="whitespace-pre-wrap">{response.evidence}</p>
      <ul>{response.lines.map((line) => <li key={line.line}>
        {revision.items[line.line]?.name} · {line.availableQuantity} available · {line.unitPrice == null ? 'No price supplied' : `INR ${line.unitPrice.toFixed(2)}`}
      </li>)}</ul>
      {canWrite && response.lines.every((line) => line.unitPrice !== null && line.availableQuantity > 0) &&
        <Button type="button" size="sm" disabled={busy} onClick={() => void mutate('request_purchase', { responseId: response.id }, 'Purchase request recorded for approval.')}>Request purchase approval</Button>}
    </div>)}
  </div>
}

function PurchaseCard({ purchase, workspace, canWrite, canApprove, busy, mutate }: {
  purchase: Purchase; workspace: Workspace; canWrite: boolean; canApprove: boolean; busy: boolean; mutate: Mutate
}) {
  const rfq = workspace.rfqs.find((entry) => entry.revisions.some((revision) => revision.responses.some((response) => response.id === purchase.response_id)))
  const vendor = workspace.vendors.find((entry) => entry.id === rfq?.vendor_id)
  const total = purchase.lines.reduce((sum, line) => sum + Math.round((line.unitPrice ?? 0) * 100) * line.quantity, 0)
  const received = (line: number) => purchase.receipts.reduce((sum, receipt) => sum + (receipt.quantities[line] ?? 0), 0)
  return <article className="space-y-2 rounded-lg border bg-card p-4">
    <h2 className="font-medium">{rfq?.title ?? 'Purchase request'}{vendor && ` · ${vendor.name}`} <Badge variant="outline">{purchase.status.replaceAll('_', ' ')}</Badge></h2>
    <p>Requested items subtotal: INR {(total / 100).toFixed(2)}</p>
    <ul className="list-disc pl-5">{purchase.lines.map((line) => <li key={line.line}>{line.part.name} × {line.quantity} · {received(line.line)} received</li>)}</ul>
    {purchase.supplier_reference && <p>Supplier reference: {purchase.supplier_reference}</p>}
    {canApprove && purchase.status === 'pending_approval' && <div className="flex gap-2">
      <Button type="button" size="sm" disabled={busy} onClick={() => {
        if (window.confirm(`Approve this purchase request for the listed quantities and INR ${(total / 100).toFixed(2)} subtotal?`))
          void mutate('approve', { purchaseId: purchase.id }, 'Purchase approved.')
      }}>Approve purchase</Button>
      <Button type="button" size="sm" variant="outline" disabled={busy}
        onClick={() => void mutate('reject', { purchaseId: purchase.id }, 'Purchase request rejected.')}>Reject</Button>
    </div>}
    {canApprove && purchase.status === 'approved' && <form className="space-y-2" onSubmit={(event) => {
      event.preventDefault()
      const reference = new FormData(event.currentTarget).get('reference')
      if (window.confirm('Record the supplier order that was placed outside this CRM?'))
        void mutate('record_order', { purchaseId: purchase.id, reference }, 'Supplier order recorded.')
    }}>
      <label>Supplier order reference<Input name="reference" required maxLength={160} /></label>
      <Button size="sm" disabled={busy}>Record placed order</Button>
    </form>}
    {canWrite && ['ordered', 'partially_received'].includes(purchase.status) && <form className="space-y-2" onSubmit={(event) => {
      event.preventDefault()
      const fields = new FormData(event.currentTarget)
      const quantities = Object.fromEntries(purchase.lines.flatMap((line) => {
        const quantity = Number(fields.get(`received-${line.line}`))
        return quantity > 0 ? [[line.line, quantity]] : []
      }))
      void mutate('receive', { purchaseId: purchase.id, quantities }, 'Goods receipt recorded.')
    }}>
      {purchase.lines.filter((line) => line.quantity > received(line.line)).map((line) => <label className="block" key={line.line}>
        Received now: {line.part.name}<Input type="number" min={0} max={line.quantity - received(line.line)} step={1} name={`received-${line.line}`} />
      </label>)}
      <Button size="sm" disabled={busy}>Record receipt</Button>
    </form>}
  </article>
}
