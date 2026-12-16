'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CoreOrderRequests } from '@/components/inbox/core-order-requests'
import { Badge } from '@/components/ui/badge'
import type { ExternalOrder } from '@/lib/sync/order-sync'

export default function OrdersPage() {
  const [query, setQuery] = useState('')
  const [orders, setOrders] = useState<ExternalOrder[] | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const load = useCallback(async (search = '') => {
    setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/orders/external?' + new URLSearchParams({ q: search, limit: '50' }), { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not load Core orders.')
      setOrders(result.data.orders)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not load Core orders.')
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  return <div className="space-y-4">
    <h1 className="text-2xl font-bold">Core orders</h1>
    <form className="flex max-w-xl gap-2" onSubmit={(event) => { event.preventDefault(); void load(query) }}>
      <Input aria-label="Order reference or Core document ID" placeholder="Order reference or Core document ID" maxLength={160} value={query} onChange={(event) => setQuery(event.target.value)} />
      <Button disabled={loading}>Search orders</Button>
    </form>
    {loading && <p role="status">Loading orders…</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {!loading && orders?.length === 0 && <p className="text-muted-foreground">No synchronized orders match this search.</p>}
    {orders?.map((order) => <details key={order.id} open={expanded === order.id} className="space-y-2 rounded-lg border bg-card p-4"
      onToggle={(event) => {
        if (event.currentTarget.open) setExpanded(order.id)
        else setExpanded((current) => current === order.id ? null : current)
      }}>
      <summary className="cursor-pointer font-medium">{order.source_reference ?? order.source_document_id} · {order.currency} {order.grand_total == null ? 'total unavailable' : Number(order.grand_total).toFixed(2)}</summary>
      <div className="flex flex-wrap gap-2">
        <Badge variant="outline">Fulfillment: {order.fulfillment_status ?? 'Unavailable'}</Badge>
        <Badge variant="outline">Payment: {order.payment_status ?? 'Unavailable'}</Badge>
        <Badge variant="secondary">Sync: {order.sync_status}</Badge>
      </div>
      <p>Core document: {order.source_document_id}</p>
      <p>Source updated: {order.source_updated_at ? new Date(order.source_updated_at).toLocaleString() : 'Unavailable'}</p>
      {order.contact_id ? <Link href={`/contacts?contact=${order.contact_id}`} className="text-primary underline">Open customer</Link> : <p>Customer identity needs verification.</p>}
      <ul>{order.line_items?.map((item, index) => <li key={index}>{item.name} {item.sku && `(${item.sku})`} × {item.qty}</li>)}</ul>
      {expanded === order.id && <CoreOrderRequests orderId={order.id} />}
    </details>)}
  </div>
}
