import type { SupabaseClient } from '@supabase/supabase-js'
import { isUuid } from '@/lib/api/v1/pagination'
import { ingestDocument } from './knowledge'

export interface DefaultKnowledgeDoc {
  title: string
  content: string
}

const NIL_UUID = '00000000-0000-0000-0000-000000000000'

/**
 * Default ELECTRODY knowledge base documents preserved from migration 061.
 * Seeded per real account after account creation so multi-tenant isolation,
 * RLS, and chunk/embedding ingestion are respected.
 */
export const ELECTRODY_DEFAULT_KNOWLEDGE_DOCS: readonly DefaultKnowledgeDoc[] = [
  {
    title: 'Delivery Fees by Chennai PIN',
    content: `Delivery fees vary by Chennai PIN code zone:

**Zone A (Guindy, Adyar, Sholinganallur): ₹50 flat**
**Zone B (Velacharya, OMR: Kandanchavadi to Navalur): ₹75 flat**
**Zone C (Anna Nagar, Kilpauk, Park Town): ₹100 flat**
**Zone D (North Chennai: T Nagar, Kodambakkam): ₹120 flat**

*Orders above ₹1000 get free delivery.*
*Surcharge of ₹50 for PIN codes: 600001 through 600010`,
  },
  {
    title: 'Payment & UPI Instructions',
    content: `Payment & UPI Instructions for ELECTRODY Orders:

**UPI Payments:**
- Scan the QR code sent with your order confirmation
- Amount is pre-filled with the exact order total
- Complete with your UPI PIN
- Auto-reconciliation within 15 minutes

**Razorpay Payments:**
- Payment link sent via SMS to registered mobile
- Supports all major cards (Visa, MC, Amex) and Net Banking
- Instant order status update upon payment

**Cash on Delivery:**
- Available for all Chennai PIN codes
- Exact cash amount required (no change given)
- Pay to delivery agent upon receipt

**Payment Timeline:**
- Orders pending payment for 24 hours
- Auto-cancel after 24h if unpaid
- Payment link re-sendable via "reply pay" command`,
  },
  {
    title: 'Hardware Alternatives',
    content: `Common hardware alternatives for ELECTRODY catalog:

**Motor Drivers:**
- L298N → 4A @ 12V, good for basic projects, runs warm
- TB6612FNG → 1.2A @ 5-6V, more efficient, compact
- BTS7960 → 43A @ 45V, high current, industrial grade

**ESP32 Variants:**
- ESP32 DevKit V1 → USB-TTL built-in, easiest for beginners
- ESP32 WROOM-32 → bare module, requires external USB
- ESP32 NodeMCU → USB built-in, Arduino-like experience

**Ultrasonic Sensors:**
- HC-SR04 → 2cm-400cm, 30° angle, most common
- US-100 → 2cm-300cm, UART interface, easier coding
- JSN-SR04T → waterproof, 2cm-300cm, for outdoor use`,
  },
]

export interface SeedDefaultKnowledgeOptions {
  accountId: string
  userId?: string | null
  embeddingsApiKey?: string | null
}

export interface SeedDefaultKnowledgeResult {
  seeded: number
  skipped: number
  documentIds: string[]
  errors: Array<{ title: string; message: string }>
}

/**
 * Idempotently seed the default ELECTRODY knowledge base documents for one
 * real account and ingest their chunks via `ingestDocument()`.
 */
export async function seedDefaultKnowledgeForAccount(
  supabase: SupabaseClient,
  options: SeedDefaultKnowledgeOptions,
): Promise<SeedDefaultKnowledgeResult> {
  const { accountId, userId = null, embeddingsApiKey = null } = options

  if (!accountId || !isUuid(accountId) || accountId === NIL_UUID) {
    throw new Error('A valid non-nil accountId UUID is required for knowledge seeding')
  }

  const { data: existingDocs, error: listErr } = await supabase
    .from('ai_knowledge_documents')
    .select('id, title')
    .eq('account_id', accountId)

  if (listErr) {
    throw listErr
  }

  const existingTitles = new Set(
    (existingDocs ?? [])
      .map((d: { title?: string | null }) => d.title?.trim().toLowerCase())
      .filter((t): t is string => Boolean(t)),
  )

  let seeded = 0
  let skipped = 0
  const documentIds: string[] = []
  const errors: Array<{ title: string; message: string }> = []

  for (const doc of ELECTRODY_DEFAULT_KNOWLEDGE_DOCS) {
    if (existingTitles.has(doc.title.trim().toLowerCase())) {
      skipped++
      continue
    }

    try {
      const { data: inserted, error: insertErr } = await supabase
        .from('ai_knowledge_documents')
        .insert({
          account_id: accountId,
          created_by: userId,
          title: doc.title,
          content: doc.content,
        })
        .select('id')
        .single()

      if (insertErr || !inserted?.id) {
        errors.push({
          title: doc.title,
          message: insertErr?.message ?? 'Failed to insert knowledge document',
        })
        continue
      }

      documentIds.push(inserted.id)
      seeded++
      existingTitles.add(doc.title.trim().toLowerCase())

      try {
        await ingestDocument(
          supabase,
          accountId,
          { embeddingsApiKey },
          inserted.id,
          doc.content,
        )
      } catch (ingestErr) {
        errors.push({
          title: doc.title,
          message:
            ingestErr instanceof Error
              ? ingestErr.message
              : 'Document saved but chunk ingestion failed',
        })
      }
    } catch (err) {
      errors.push({
        title: doc.title,
        message: err instanceof Error ? err.message : 'Unexpected seeding error',
      })
    }
  }

  return { seeded, skipped, documentIds, errors }
}
