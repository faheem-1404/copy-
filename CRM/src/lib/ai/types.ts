// ============================================================
// Shared types for the AI reply assistant (bring-your-own-key).
//
// One small provider-agnostic surface so the inbox draft route and the
// inbound auto-reply bot both talk to `generateReply` without caring
// whether the account is on OpenAI or Anthropic.
// ============================================================

import type { OperatingMode } from './operating-mode'

export type AiProvider = 'openai' | 'anthropic' | 'openai_compatible' | 'gemini'

/**
 * Account AI setup, decrypted and ready to use. Produced by
 * `loadAiConfig` — `apiKey` is the plaintext BYO provider key
 * (stored AES-256-GCM-encrypted at rest).
 */
export interface AiConfig {
  operatingMode?: OperatingMode
  provider: AiProvider
  model: string
  /** Base URL for OpenAI-compatible providers; null for native providers. */
  baseUrl: string | null
  apiKey: string
  systemPrompt: string | null
  isActive: boolean
  autoReplyEnabled: boolean
  autoReplyMaxPerConversation: number
  /** Where auto-reply hands a conversation off when the model bails: an
   *  agent's `auth.users.id`, or null to leave it unassigned (drop into
   *  the shared queue). */
  handoffAgentId: string | null
  /** Optional OpenAI-compatible key for embeddings. When set, the
   *  knowledge base is embedded and semantic retrieval turns on; when
   *  null, retrieval falls back to lexical full-text search. */
  embeddingsApiKey: string | null
  /** Margin pricing configuration */
  targetMarginPct: number
  minMarginPct: number
  maxMarkupPct: number
}

/** A single conversation turn in the shape both providers accept. */
export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/**
 * Token counts for one provider call, normalized across OpenAI
 * (`prompt`/`completion`) and Anthropic (`input`/`output`). Null when
 * the provider didn't return usage. Logged to `ai_usage_log`.
 */
export interface AiUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

/** Raw text + usage a provider adapter returns before handoff parsing. */
export interface ProviderResult {
  text: string
  usage: AiUsage | null
}

/** Outcome of a generation call. */
export interface GenerateResult {
  /** The reply text, with any handoff sentinel stripped. */
  text: string
  /** True when the model asked to hand off to a human (auto-reply mode). */
  handoff: boolean
  /** Provider token usage for this call, or null when unavailable. */
  usage: AiUsage | null
}

/**
 * Typed error for every AI failure mode. `status` maps cleanly to an
 * HTTP response in the draft route; `code` lets the UI/tests branch
 * (invalid_key vs rate_limited vs timeout, etc.).
 */
export class AiError extends Error {
  readonly code: string
  readonly status: number
  readonly retryable: boolean
  constructor(
    message: string,
    opts: { code?: string; status?: number; retryable?: boolean } = {},
  ) {
    super(message)
    this.name = 'AiError'
    this.code = opts.code ?? 'ai_error'
    this.status = opts.status ?? 502
    this.retryable = opts.retryable ?? false
  }
}

// ============================================================
// ELECTRODY AI Operations — Core entity types
// ============================================================

/** Component item from a customer BOM. */
export interface BomComponent {
  /** Normalized component name (e.g. "ESP32 DevKit") */
  component: string
  /** Quantity requested */
  qty: number
  /** Optional unit (e.g. "set", "pcs", "kit") */
  unit?: string
  /** Optional specifications the customer mentioned */
  specs?: string
}

/** Unique order ID format: ETD-YYYY-NNNN */
export type OrderId = `ETD-${string}-${number}`

/** Order status enumeration */
export enum OrderStatus {
  NEW = 'new',
  CLARIFICATION = 'clarification',
  SOURCING = 'sourcing',
  QUOTED = 'quoted',
  CUSTOMER_APPROVED = 'customer_approved',
  PAYMENT_PENDING = 'payment_pending',
  PAID = 'paid',
  PREPARING = 'preparing',
  READY = 'ready',
  DISPATCHED = 'dispatched',
  DELIVERED = 'delivered',
}

/** Complete order record */
export interface Order {
  id: OrderId
  customerId: string
  customerPhone: string
  status: OrderStatus
  totalAmount: number
  grossMargin: number
  createdAt: Date
  items: OrderItem[]
  deliveryBatchId?: string
  quotationId?: string
}

/** Individual component in an order */
export interface OrderItem {
  /** Normalized component name */
  component: string
  /** Quantity ordered */
  qty: number
  /** Specifications if provided */
  specs?: string
  /** Vendor price (when available) */
  vendorPrice?: number
  /** Customer price (final) */
  customerPrice?: number
  /** Calculated margin for this item */
  margin?: number
}

/** Quotation record — price proposal for an order */
export interface Quotation {
  id: string
  orderId: OrderId
  vendorId: string | null
  vendorPrice: number // total vendor cost
  customerPrice: number // total with margin
  marginPct: number
  grossMarginPct: number // gross margin percentage (of selling price)
  status: 'submitted' | 'accepted' | 'rejected' | 'counter_offered'
  validUntil: Date
  createdAt: Date
}

/** Vendor quotation response */
export interface VendorQuotation {
  orderId: OrderId
  component: string
  qty: number
  price: number
  stock: boolean
  estimatedDeliveryDays?: number
}

/** Delivery batch — consolidated orders for same area */
export interface DeliveryBatch {
  id: string
  orderIds: OrderId[]
  pickupPoint: string
  dropoffLocation: string
  status: 'pending' | 'dispatched' | 'delivered'
  individualCosts: number[] // cost if dispatched separately
  consolidatedCost: number // cost when combined
  savings: number
}

/** Payment record */
export interface Payment {
  id: string
  orderId: OrderId
  amount: number
  provider: 'razorpay' | 'upi' | 'stripe' | 'manual'
  referenceId: string | null // transaction reference
  status: 'pending' | 'verified' | 'failed' | 'refunded'
  verifiedAt: Date | null
  screenshotUrl?: string
}

/** Audit log entry — every important action */
export interface AuditLogEntry {
  id: string
  entityType: 'order' | 'quotation' | 'payment' | 'vendor_quotation' | 'batch'
  entityId: string
  action: 'created' | 'updated' | 'status_changed' | 'price_changed' | 'handoff' | 'other'
  userId: string | null // null = AI, otherwise agent ID
  timestamp: Date
  details: string // JSON string of what changed
}

/** Intent classification result */
export interface IntentResult {
  intent: IntentType
  confidence: number
  entities: IntentEntities
}

/** Detected customer intent */
export enum IntentType {
  NEW_ORDER = 'new_order',
  QUOTATION_REQUEST = 'quotation_request',
  ORDER_STATUS = 'order_status',
  DELIVERY_TRACK = 'delivery_track',
  PAYMENT_ENQUIRY = 'payment_enquiry',
  AVAILABILITY = 'availability',
  VENDOR_ENQUIRY = 'vendor_enquiry',
  SUPPORT = 'support',
  UNKNOWN = 'unknown'
}

/** Entities extracted from customer message */
export interface IntentEntities {
  components: BomComponent[]
  quantities?: number[]
  deliveryLocation?: string
  collegeArea?: string // e.g. "VIT Chennai", "Guindy"
  orderId?: OrderId // if referencing existing order
  customerType?: 'student' | 'institution' | 'individual'
}
