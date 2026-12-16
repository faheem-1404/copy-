'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { hasMinRole } from '@/lib/auth/roles'

type ChangeRequest = { id: string; requested_details: string; request_type: string; request_status: string; created_at: string }

export function CoreOrderRequests({ orderId }: { orderId: string }) {
  const { accountRole } = useAuth()
  const canReview = !!accountRole && hasMinRole(accountRole, 'admin')
  const [requests, setRequests] = useState<ChangeRequest[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const load = useCallback(async () => {
    const result = await fetch(`/api/orders/external/requests?external_order_id=${orderId}`, { cache: 'no-store' })
    const body = await result.json()
    if (!result.ok) throw new Error(body.error ?? 'Order requests are unavailable.')
    setRequests(body.data.requests)
  }, [orderId])

  useEffect(() => {
    void load().catch((failure) => setError(failure.message))
  }, [load])

  const review = async (id: string, state: 'approved_for_firebase' | 'rejected') => {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const result = await fetch('/api/orders/external/requests', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, request_status: state }),
      })
      const body = await result.json()
      if (!result.ok) throw new Error(body.error ?? 'Review could not be recorded.')
      setStatus(state === 'rejected' ? 'Request rejected.' : 'Approved for review in Core.')
      await load()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Review could not be recorded.')
    } finally { setBusy(false) }
  }

  return <section className="space-y-2 rounded-md border p-3">
    <h3 className="font-medium">Order change requests</h3>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {status && <p role="status">{status}</p>}
    {!requests && !error && <p role="status">Loading requests…</p>}
    {requests?.length === 0 && <p className="text-muted-foreground">No change requests.</p>}
    {requests?.map((entry) => <article key={entry.id} className="space-y-1 border-t pt-2">
      <p className="font-medium">{entry.request_type} · {entry.request_status.replaceAll('_', ' ')}</p>
      <p className="whitespace-pre-wrap">{entry.requested_details}</p>
      <p className="text-xs text-muted-foreground">{new Date(entry.created_at).toLocaleString()}</p>
      {canReview && entry.request_status === 'pending_review' && <div className="flex gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => void review(entry.id, 'approved_for_firebase')}>Approve for Core review</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void review(entry.id, 'rejected')}>Reject request</Button>
      </div>}
    </article>)}
  </section>
}
