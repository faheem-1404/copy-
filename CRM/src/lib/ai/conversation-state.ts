import type { SupabaseClient } from '@supabase/supabase-js'
import type { ExecutedToolTrace } from './generate'
import type { StockStatus } from './electrody-bridge'
import type { IntentResult } from './types'

export type WorkflowStage =
  | 'discovery'
  | 'disambiguation'
  | 'bom_review'
  | 'order_tracking'
  | 'handoff'

export interface DraftBomItem {
  query: string
  matchedProductId: string | null
  websiteProductId?: string
  sku: string | null
  name: string
  quantity: number
  unitPrice: number | null
  stockStatus: StockStatus
  confirmationStatus: 'unverified' | 'matched_unconfirmed' | 'confirmed'
}

export interface SuggestedOption {
  id: string | null
  sku: string
  name: string
  price: number | null
  stockStatus: StockStatus
  category: string
}

export interface SelectedProduct {
  id: string | null
  sku: string
  name: string
  quantity: number
  unitPrice: number | null
  stockStatus: StockStatus
}

export interface ConfirmedDetails {
  deliveryAddress?: string | null
  pinCode?: string | null
  deliveryDate?: string | null
  timeSlot?: string | null
}

export interface ToolResultSummary {
  tool: string
  summary: string
  at: string
}

export interface ConversationAiState {
  activeIntent: string
  workflowStage: WorkflowStage
  draftBomItems: DraftBomItem[]
  lastSuggestedOptions: SuggestedOption[]
  selectedProducts: SelectedProduct[]
  pendingQuestions: string[]
  confirmedDetails: ConfirmedDetails
  lastToolResults: ToolResultSummary[]
  lastUpdatedAt: string
}

export function createEmptyConversationAiState(): ConversationAiState {
  return {
    activeIntent: 'unknown',
    workflowStage: 'discovery',
    draftBomItems: [],
    lastSuggestedOptions: [],
    selectedProducts: [],
    pendingQuestions: [],
    confirmedDetails: {},
    lastToolResults: [],
    lastUpdatedAt: new Date().toISOString(),
  }
}

function isMissingStateTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: string; message?: string }
  return (
    e.code === '42P01' ||
    e.code === 'PGRST205' ||
    (typeof e.message === 'string' && e.message.includes('conversation_ai_state'))
  )
}

export async function loadConversationAiState(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
): Promise<{ state: ConversationAiState; version: number; tableAvailable: boolean }> {
  try {
    const { data, error } = await db
      .from('conversation_ai_state')
      .select('state, version')
      .eq('conversation_id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle()

    if (error) {
      if (isMissingStateTableError(error)) {
        return { state: createEmptyConversationAiState(), version: 0, tableAvailable: false }
      }
      console.warn('[ai state] load failed')
      return { state: createEmptyConversationAiState(), version: 0, tableAvailable: false }
    }

    if (!data) {
      return { state: createEmptyConversationAiState(), version: 0, tableAvailable: true }
    }

    const raw = (data.state ?? {}) as Partial<ConversationAiState>
    const base = createEmptyConversationAiState()
    return {
      state: {
        ...base,
        ...raw,
        draftBomItems: Array.isArray(raw.draftBomItems) ? raw.draftBomItems : [],
        lastSuggestedOptions: Array.isArray(raw.lastSuggestedOptions) ? raw.lastSuggestedOptions : [],
        selectedProducts: Array.isArray(raw.selectedProducts) ? raw.selectedProducts : [],
        pendingQuestions: Array.isArray(raw.pendingQuestions) ? raw.pendingQuestions : [],
        confirmedDetails: raw.confirmedDetails && typeof raw.confirmedDetails === 'object' ? raw.confirmedDetails : {},
        lastToolResults: Array.isArray(raw.lastToolResults) ? raw.lastToolResults : [],
      },
      version: typeof data.version === 'number' ? data.version : 1,
      tableAvailable: true,
    }
  } catch {
    console.warn('[ai state] load exception')
    return { state: createEmptyConversationAiState(), version: 0, tableAvailable: false }
  }
}

export async function saveConversationAiState(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  expectedVersion: number,
  nextState: ConversationAiState,
): Promise<{ ok: boolean; version: number; conflict?: boolean }> {
  const stamped: ConversationAiState = {
    ...nextState,
    lastUpdatedAt: new Date().toISOString(),
  }

  try {
    if (expectedVersion === 0) {
      const { error } = await db.from('conversation_ai_state').insert({
        conversation_id: conversationId,
        account_id: accountId,
        state: stamped,
        version: 1,
        updated_at: stamped.lastUpdatedAt,
      })
      if (error) {
        if (isMissingStateTableError(error)) return { ok: false, version: 0 }
        // Conflict if a concurrent inbound already inserted version 1
        if ((error as { code?: string }).code === '23505') {
          return { ok: false, version: 0, conflict: true }
        }
        console.warn('[ai state] insert failed:', error.message)
        return { ok: false, version: 0 }
      }
      return { ok: true, version: 1 }
    }

    const nextVersion = expectedVersion + 1
    const { data, error } = await db
      .from('conversation_ai_state')
      .update({
        state: stamped,
        version: nextVersion,
        updated_at: stamped.lastUpdatedAt,
      })
      .eq('conversation_id', conversationId)
      .eq('account_id', accountId)
      .eq('version', expectedVersion)
      .select('version')

    if (error) {
      if (isMissingStateTableError(error)) return { ok: false, version: expectedVersion }
      console.warn('[ai state] update failed:', error.message)
      return { ok: false, version: expectedVersion }
    }

    if (!data || data.length === 0) {
      return { ok: false, version: expectedVersion, conflict: true }
    }

    return { ok: true, version: nextVersion }
  } catch (err) {
    console.warn('[ai state] save exception:', err)
    return { ok: false, version: expectedVersion }
  }
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
}

function parseFollowUpQuantity(text: string): number | null {
  const digitMatch = text.match(/\b(\d+)\b/)
  if (digitMatch) {
    const n = Number.parseInt(digitMatch[1], 10)
    if (Number.isFinite(n) && n > 0 && n < 1000) return n
  }
  const lower = text
    .toLowerCase()
    .replace(/\b(?:cheaper|expensive|first|second|last|this|that)\s+one\b/g, ' ')
  const match = lower.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/i)
  if (match) {
    return WORD_NUMBERS[match[1].toLowerCase()] ?? null
  }
  return null
}

/**
 * Deterministically update state from the customer's turn before the LLM runs
 * (e.g. handling "add two", "add 2 more", "remove ...", or clearing stale
 * options on unrelated order enquiries).
 */
export function applyCustomerTurnToState(
  current: ConversationAiState,
  latestMsg: string,
  intentResult: IntentResult,
): ConversationAiState {
  const next: ConversationAiState = {
    ...current,
    draftBomItems: current.draftBomItems.map((i) => ({ ...i })),
    lastSuggestedOptions: current.lastSuggestedOptions.map((o) => ({ ...o })),
    selectedProducts: current.selectedProducts.map((p) => ({ ...p })),
    pendingQuestions: [...current.pendingQuestions],
    confirmedDetails: { ...current.confirmedDetails },
    lastToolResults: [...current.lastToolResults],
    activeIntent: intentResult.intent !== 'unknown' ? intentResult.intent : current.activeIntent,
  }

  const lower = latestMsg.toLowerCase().trim()

  // Clear stale suggested options when switching to an unrelated order tracking enquiry
  if (
    ['order_status', 'delivery_track', 'payment_enquiry'].includes(intentResult.intent) &&
    next.workflowStage !== 'order_tracking'
  ) {
    next.workflowStage = 'order_tracking'
    next.lastSuggestedOptions = []
    return next
  }

  // Handle "remove <item>"
  const removeMatch = lower.match(/\bremove\s+([a-z0-9\s-]+)$/i)
  if (removeMatch) {
    const needle = removeMatch[1].trim()
    next.draftBomItems = next.draftBomItems.filter(
      (i) => !i.name.toLowerCase().includes(needle) && !(i.sku || '').toLowerCase().includes(needle),
    )
    next.selectedProducts = next.selectedProducts.filter(
      (p) => !p.name.toLowerCase().includes(needle) && !p.sku.toLowerCase().includes(needle),
    )
    return next
  }

  // Handle follow-up "add two", "add 2 more", "2 venum", "cheaper one kudu"
  const isAddMore = /\badd\b.*\bmore\b/i.test(lower)
  const isAddOrSelect =
    isAddMore ||
    /\b(?:add|take|give|kudu|venum|okay|ok)\b/i.test(lower) ||
    /^(?:one|two|three|four|five|\d+)\b/i.test(lower)

  const qty = parseFollowUpQuantity(lower)
  if (isAddOrSelect && qty !== null) {
    if (isAddMore && next.selectedProducts.length === 1) {
      const target = next.selectedProducts[0]
      target.quantity += qty
      const bomMatch = next.draftBomItems.find((b) => b.sku === target.sku)
      if (bomMatch) bomMatch.quantity = target.quantity
      next.workflowStage = 'bom_review'
      return next
    }

    if (next.selectedProducts.length === 1 && !isAddMore) {
      const target = next.selectedProducts[0]
      target.quantity = qty
      const bomMatch = next.draftBomItems.find((b) => b.sku === target.sku)
      if (bomMatch) bomMatch.quantity = qty
      next.workflowStage = 'bom_review'
      return next
    }

    if (next.lastSuggestedOptions.length > 0) {
      // If user previously asked about the cheaper option or there's only 1 option,
      // select the matching option without fabricating anything.
      let chosen: SuggestedOption | undefined
      if (next.lastSuggestedOptions.length === 1) {
        chosen = next.lastSuggestedOptions[0]
      } else if (/\bcheaper|lowest|budget\b/i.test(lower)) {
        const priced = next.lastSuggestedOptions.filter((o) => o.price !== null)
        priced.sort((a, b) => (a.price ?? 0) - (b.price ?? 0))
        chosen = priced[0]
      }

      if (chosen) {
        const existingSel = next.selectedProducts.find((p) => p.sku === chosen!.sku)
        if (existingSel) {
          existingSel.quantity = isAddMore ? existingSel.quantity + qty : qty
        } else {
          next.selectedProducts.push({
            id: chosen.id,
            sku: chosen.sku,
            name: chosen.name,
            quantity: qty,
            unitPrice: chosen.price,
            stockStatus: chosen.stockStatus,
          })
        }

        const existingBom = next.draftBomItems.find((b) => b.sku === chosen!.sku)
        if (existingBom) {
          existingBom.quantity = isAddMore ? existingBom.quantity + qty : qty
        } else {
          next.draftBomItems.push({
            query: chosen.name,
            matchedProductId: chosen.id,
            sku: chosen.sku,
            name: chosen.name,
            quantity: qty,
            unitPrice: chosen.price,
            stockStatus: chosen.stockStatus,
            confirmationStatus: 'matched_unconfirmed',
          })
        }
        next.workflowStage = 'bom_review'
      }
    }
  }

  return next
}

/**
 * Update structured conversation state from verified tool execution traces.
 */
export function applyToolTracesToState(
  current: ConversationAiState,
  traces: ExecutedToolTrace[],
): ConversationAiState {
  if (traces.length === 0) return current

  const next: ConversationAiState = {
    ...current,
    draftBomItems: current.draftBomItems.map((i) => ({ ...i })),
    lastSuggestedOptions: [...current.lastSuggestedOptions],
    selectedProducts: current.selectedProducts.map((p) => ({ ...p })),
    pendingQuestions: [...current.pendingQuestions],
    confirmedDetails: { ...current.confirmedDetails },
    lastToolResults: [...current.lastToolResults],
  }

  const now = new Date().toISOString()

  for (const trace of traces) {
    if (!trace.ok || !trace.result) continue

    if (trace.name === 'search_catalog') {
      const status = trace.result.status
      const matches = Array.isArray(trace.result.matches)
        ? (trace.result.matches as Array<Record<string, unknown>>)
        : []

      if (status === 'found' && matches.length > 0) {
        const options: SuggestedOption[] = matches.map((m) => ({
          id: typeof m.id === 'string' ? m.id : null,
          sku: String(m.sku || ''),
          name: String(m.name || ''),
          price: typeof m.price === 'number' ? m.price : null,
          stockStatus: (m.stockStatus as StockStatus) || 'unknown',
          category: String(m.category || ''),
        }))
        next.lastSuggestedOptions = options
        next.workflowStage = options.length > 1 ? 'disambiguation' : 'discovery'

        const qty =
          typeof trace.args.quantity === 'number' && trace.args.quantity > 0
            ? trace.args.quantity
            : null

        if (options.length === 1 && qty !== null) {
          const only = options[0]
          const existing = next.draftBomItems.find((b) => b.sku === only.sku)
          if (existing) {
            existing.quantity = qty
          } else {
            next.draftBomItems.push({
              query: String(trace.args.query || only.name),
              matchedProductId: only.id,
              sku: only.sku,
              name: only.name,
              quantity: qty,
              unitPrice: only.price,
              stockStatus: only.stockStatus,
              confirmationStatus: 'matched_unconfirmed',
            })
          }
          const sel = next.selectedProducts.find((p) => p.sku === only.sku)
          if (sel) {
            sel.quantity = qty
          } else {
            next.selectedProducts.push({
              id: only.id,
              sku: only.sku,
              name: only.name,
              quantity: qty,
              unitPrice: only.price,
              stockStatus: only.stockStatus,
            })
          }
          next.workflowStage = 'bom_review'
        }

        next.lastToolResults.push({
          tool: 'search_catalog',
          summary: `Found ${options.length} match(es) for "${String(trace.args.query || '')}"`,
          at: now,
        })
      } else {
        next.lastToolResults.push({
          tool: 'search_catalog',
          summary: `No catalog match for "${String(trace.args.query || '')}"`,
          at: now,
        })
      }
    } else if (trace.name === 'lookup_order') {
      next.workflowStage = 'order_tracking'
      const orders = Array.isArray(trace.result.orders) ? trace.result.orders : []
      next.lastToolResults.push({
        tool: 'lookup_order',
        summary: `Order lookup returned ${orders.length} order(s)`,
        at: now,
      })
    } else if (trace.name === 'request_handoff' && trace.result.handedOff === true) {
      next.workflowStage = 'handoff'
      next.lastToolResults.push({
        tool: 'request_handoff',
        summary: 'Handed off to human agent',
        at: now,
      })
    }
  }

  if (next.lastToolResults.length > 5) {
    next.lastToolResults = next.lastToolResults.slice(-5)
  }

  return next
}

export function formatStateForPrompt(state: ConversationAiState): string {
  const lines: string[] = [
    '[Conversation State — Retrieved Memory]',
    `Workflow Stage: ${state.workflowStage} | Active Intent: ${state.activeIntent}`,
  ]

  if (state.lastSuggestedOptions.length > 0) {
    lines.push('Recently Suggested Catalog Options:')
    for (const o of state.lastSuggestedOptions) {
      const priceText = o.price !== null ? `₹${o.price}` : 'Price unavailable'
      lines.push(`- ${o.name} (SKU: ${o.sku}) | ${priceText} | Stock: ${o.stockStatus}`)
    }
  }

  if (state.selectedProducts.length > 0) {
    lines.push('Selected Products:')
    for (const p of state.selectedProducts) {
      const priceText = p.unitPrice !== null ? `₹${p.unitPrice}` : 'Price unavailable'
      lines.push(`- ${p.name} (SKU: ${p.sku}) ×${p.quantity} | ${priceText} | Stock: ${p.stockStatus}`)
    }
  }

  if (state.draftBomItems.length > 0) {
    lines.push('Draft BOM Items (not yet confirmed order):')
    for (const b of state.draftBomItems) {
      lines.push(
        `- ${b.name} (SKU: ${b.sku || 'unmatched'}) ×${b.quantity} | ${b.unitPrice !== null ? `₹${b.unitPrice}` : 'Price pending'} | ${b.stockStatus} | ${b.confirmationStatus}`,
      )
    }
  }

  if (state.pendingQuestions.length > 0) {
    lines.push(`Pending Clarifications: ${state.pendingQuestions.join('; ')}`)
  }

  return lines.join('\n')
}
