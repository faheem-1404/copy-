'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

const stages = [
  { label: 'Enquiries needing attention', href: '/inbox?filter=needs-attention' },
  { label: 'Open quotations', href: '/inbox' },
  { label: 'Synchronized Core orders', href: '/orders' },
  { label: 'Purchases awaiting approval', href: '/procurement?view=purchases' },
]

export function OperationsCard() {
  const [counts, setCounts] = useState<(number | null)[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/operations', { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Operational figures unavailable')
        setCounts((await response.json()).decisions)
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [])
  return <Card>
    <CardHeader><CardTitle>Operations</CardTitle></CardHeader>
    <CardContent className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {stages.map((stage, index) => <Link key={stage.label} href={stage.href} className="rounded-md border p-3 hover:bg-muted">
        <span className="block text-sm text-muted-foreground">{stage.label}</span>
        <span className="font-semibold">{failed ? 'Unavailable' : counts ? counts[index] ?? 'Unavailable' : 'Loading…'}</span>
      </Link>)}
    </CardContent>
  </Card>
}
