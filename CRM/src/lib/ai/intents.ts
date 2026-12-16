/**
 * Intent Classification — Auto-detect customer intent from WhatsApp messages
 *
 * Classifies the first message from a customer into one of several intents:
 * - NEW_ORDER: Customer wants to place a new order
 * - QUOTATION_REQUEST: Customer wants a price quote
 * - ORDER_STATUS: Customer wants to check existing order status
 * - DELIVERY_TRACK: Customer wants delivery tracking
 * - PAYMENT_ENQUIRY: Customer wants payment status/QR
 * - AVAILABILITY: Customer wants to check component availability/pricing
 * - VENDOR_ENQUIRY: Vendor-related inquiry
 * - SUPPORT: Customer wants to talk to support
 *
 * Also extracts entities: components, quantities, location, college area, etc.
 */

import type {
  BomComponent,
  IntentResult,
  IntentEntities,
  OrderId,
} from './types'
import { IntentType } from './types'

/**
 * Keywords/patterns for each intent type
 */
const INTENT_PATTERNS: Record<IntentType, { keywords: string[]; patterns: RegExp[] }> = {
  [IntentType.UNKNOWN]: {
    keywords: [],
    patterns: [],
  },
  [IntentType.NEW_ORDER]: {
    keywords: ['order', 'need', 'want', 'buy', 'purchase', 'order components', 'requesting'],
    patterns: [
      new RegExp('i need', 'i'),
      new RegExp('i want to order', 'i'),
      new RegExp('order (?:components?|parts?|items?)', 'i'),
      new RegExp('can (?:we )?order', 'i'),
    ],
  },
  [IntentType.QUOTATION_REQUEST]: {
    keywords: ['quotation', 'quote', 'price', 'cost', 'estimate', 'how much'],
    patterns: [
      new RegExp('\\bquotation\\b', 'i'),
      new RegExp('\\bquote\\b', 'i'),
      new RegExp('how much (?:for|does)', 'i'),
      new RegExp('\\bprice (?:of|for)\\b', 'i'),
    ],
  },
  [IntentType.ORDER_STATUS]: {
    keywords: ['status', 'order status', 'my order', 'check order', 'existing order'],
    patterns: [
      new RegExp('\\bstatus\\b', 'i'),
      new RegExp('my (?: )?order', 'i'),
      new RegExp('check (?: )?order', 'i'),
      new RegExp('existing (?: )?order', 'i'),
    ],
  },
  [IntentType.DELIVERY_TRACK]: {
    keywords: ['delivery', 'track', 'ship', 'when will', 'arrive'],
    patterns: [
      new RegExp('\\bdelivery\\b', 'i'),
      new RegExp('track (?: )?order', 'i'),
      new RegExp('when (?:will )?arrive', 'i'),
      new RegExp('ship ment', 'i'),
    ],
  },
  [IntentType.PAYMENT_ENQUIRY]: {
    keywords: ['payment', 'pay', 'qr', 'payment link', 'paid', 'payment status'],
    patterns: [
      new RegExp('\\bpayment\\b', 'i'),
      new RegExp('\\bpaid\\b', 'i'),
      new RegExp('qr code', 'i'),
      new RegExp('payment link', 'i'),
      new RegExp('payment status', 'i'),
    ],
  },
  [IntentType.AVAILABILITY]: {
    keywords: ['availability', 'in stock', 'available', 'price', 'pricing', 'catalogue'],
    patterns: [
      new RegExp('\\bavailability\\b', 'i'),
      new RegExp('in (?: )?stock', 'i'),
      new RegExp('price (?:list| of)', 'i'),
      new RegExp('\\bpricing\\b', 'i'),
    ],
  },
  [IntentType.VENDOR_ENQUIRY]: {
    keywords: ['vendor', 'supplier', 'from vendor', 'supply'],
    patterns: [
      new RegExp('\\bvendor\\b', 'i'),
      new RegExp('\\bsupplier\\b', 'i'),
      new RegExp('from ( )?vendor', 'i'),
      new RegExp('who ( )?the ( )?vendor', 'i'),
    ],
  },
  [IntentType.SUPPORT]: {
    keywords: ['support', 'help', 'assistant', 'talk to', 'human', 'customer service'],
    patterns: [
      new RegExp('\\bsupport\\b', 'i'),
      new RegExp('help (?:me )?please', 'i'),
      new RegExp('talk (?:to )?agent', 'i'),
      new RegExp('human ( )?assistant', 'i'),
    ],
  },
}

/**
 * Extract component references from text (simple heuristic-based parser)
 * Looks for common electronics component names and extracts quantities
 */
function extractComponentReferences(text: string): { component: string; qty: number }[] {
  // Common electronics components (lowercase for matching)
  const commonComponents = [
    'esp32',
    'esp8266',
    'arduino',
    'raspberry pi',
    'servo motor',
    'stepper motor',
    'ultrasonic sensor',
    'infrared sensor',
    'lm35',
    'mpu6050',
    'ds18b20',
    'jump wire',
    'breadboard',
    'resistor',
    'capacitor',
    'led',
    'display',
    'motor driver',
    'buck converter',
    'boost converter',
    'power supply',
    'battery',
    'sensor',
    'module',
  ]

  const found: { component: string; qty: number }[] = []
  const lines = text.split(/\s+/)

  // Simple approach: scan for known component names + nearby numbers
  for (let i = 0; i < lines.length; i++) {
    const lower = lines[i].toLowerCase()

    // Check if this line or next line is a known component
    for (const comp of commonComponents) {
      if (lower.includes(comp)) {
        // Look for quantity in preceding lines
        let qty = 1
        // Check previous 3 tokens for a number
        for (let j = Math.max(0, i - 3); j < i; j++) {
          const maybeQty = parseInt(lines[j], 10)
          if (!isNaN(maybeQty) && maybeQty > 0 && maybeQty < 100) {
            qty = maybeQty
            break
          }
        }

        // Check if we already found this component (combine quantities)
        const existing = found.find((f) => f.component.toLowerCase() === lower.replace(comp, '').trim().toLowerCase())
        if (existing) {
          existing.qty += qty
        } else {
          found.push({ component: comp, qty })
        }
        break // Found a match, move to next line
      }
    }
  }

  return found
}

/**
 * Detect college area from text (common Indian colleges/areas)
 */
function detectCollegeArea(text: string): string | null {
  const collegePatterns: Record<string, RegExp> = {
    vitChennai: new RegExp('\\bvit (?:chennai|vellore|bhopal|vijayawada)\\b', 'i'),
    itMadras: new RegExp('\\bit (?:madras|chennai)\\b', 'i'),
    guideCollege: new RegExp('\\bguide (?:collage|institute)\\b', 'i'),
    psgtech: new RegExp('\\bpsgtech\\b', 'i'),
    mcet: new RegExp('\\bmcet\\b', 'i'),
    jcet: new RegExp('\\bjcet\\b', 'i'),
    ssn: new RegExp('\\bssn\\b', 'i'),
    cet: new RegExp('\\bcet\\b', 'i'),
  }

  for (const [area, pattern] of Object.entries(collegePatterns)) {
    if (pattern.test(text)) {
      // Return a normalized form
      const mapping: Record<string, string> = {
        vitChennai: 'VIT Chennai',
        itMadras: 'IIT Madras',
        guideCollege: 'Guide College',
        psgtech: 'PSG Tech',
        mcet: 'MCET',
        jcet: 'JCET',
        ssn: 'SSN',
        cet: 'CET',
      }
      return mapping[area] || area
    }
  }

  // Check for common Chennai areas
  const areaMapping: Record<string, RegExp> = {
    guindy: new RegExp('\\bguindy\\b', 'i'),
    ambattur: new RegExp('\\bambattur\\b', 'i'),
    kkd: new RegExp('\\bkkd\\b', 'i'),
    porur: new RegExp('\\bporur\\b', 'i'),
  }
  for (const [area, pattern] of Object.entries(areaMapping)) {
    if (pattern.test(text)) return area
  }

  return null
}

/**
 * Detect delivery location from text
 */
function detectDeliveryLocation(text: string): string | null {
  const indiaPatterns: RegExp[] = [
    new RegExp('\\b(tamil nadu|tn|chennai|madurai|coimbatore|salem|trichy)\\b', 'i'),
    new RegExp('\\b(guindy|ambattur|kkd|porur|velachery)\\b', 'i'),
  ]

  for (const pattern of indiaPatterns) {
    if (pattern.test(text)) {
      // Extract specific location mentions
      const matches = text.match(new RegExp('\\b(?:at|to|in)\\s+([A-Za-z\\s]+?)(?:\\.|!|$)', 'i'))
      if (matches && matches[1]) return matches[1].trim()
      return 'Chennai area' // default for India patterns
    }
  }
  return null
}

/**
 * Main intent classification function
 */
export function classifyIntent(message: string): IntentResult {
  const lower = message.toLowerCase()
  const trimmed = message.trim()

  // Score each intent type based on keyword matches
  const scores: Array<{ intent: IntentType; score: number; matches: string[] }> = []

  for (const [intent, { keywords, patterns }] of Object.entries(INTENT_PATTERNS)) {
    let score = 0
    const matched: string[] = []

    // Check keywords
    for (const kw of keywords) {
      if (lower.includes(kw.toLowerCase())) {
        score += 1
        matched.push(kw)
      }
    }

    // Check patterns
    for (const pattern of patterns) {
      if (pattern.test(lower)) {
        score += 2 // patterns weighted higher
        matched.push(`pattern:${pattern}`)
      }
    }

    if (score > 0) {
      scores.push({ intent: intent as IntentType, score, matches: matched })
    }
  }

  // Also check for order ID references (ETD- pattern)
  const orderIdMatch = trimmed.match(/ETD-\d{4}-\d{4}/)
  const referencedOrderId = orderIdMatch ? orderIdMatch[0] as OrderId : undefined

  // If message references an existing order ID, prioritize ORDER_STATUS
  if (referencedOrderId) {
    return {
      intent: IntentType.ORDER_STATUS,
      confidence: 0.9,
      entities: {
        components: [],
        quantities: [],
        orderId: referencedOrderId,
      },
    }
  }

  // If no clear intent scored, default to UNKNOWN but try NEW_ORDER for BOM
  const best = scores.sort((a, b) => b.score - a.score)[0]

  // If lowest score is 0, return UNKNOWN
  if (!best || best.score === 0) {
    // Check if message has BOM-like content (components + quantities)
    const components = extractComponentReferences(trimmed)
    if (components.length >= 1) {
      // Looks like a new order with BOM
      return {
        intent: IntentType.NEW_ORDER,
        confidence: 0.6,
        entities: {
          components,
          quantities: components.map((c) => c.qty),
        },
      }
    }
    return {
      intent: IntentType.UNKNOWN,
      confidence: 0.1,
      entities: { components: [], quantities: [] },
    }
  }

  // Build entities from the best match
  const entities: IntentEntities = {
    components: [],
    quantities: [],
  }

  // Extract components if NEW_ORDER or similar
  if (best.intent === IntentType.NEW_ORDER || best.intent === IntentType.QUOTATION_REQUEST) {
    const components = extractComponentReferences(trimmed)
    entities.components = components
    entities.quantities = components.map((c) => c.qty)
  }

  // Detect college area
  const collegeArea = detectCollegeArea(trimmed)
  if (collegeArea) {
    ;(entities as unknown as Record<string, unknown>).collegeArea = collegeArea
  }

  // Detect delivery location
  const deliveryLocation = detectDeliveryLocation(trimmed)
  if (deliveryLocation) {
    ;(entities as unknown as Record<string, unknown>).deliveryLocation = deliveryLocation
  }

  return {
    intent: best.intent,
    confidence: Math.min(best.score / 5, 1.0),
    entities,
  }
}

/**
 * Get the welcome message for new customers
 */
export function getWelcomeMessage(): string {
  return `👋 Welcome to ELECTRODY!

How can we help you today?

1. 🛒 Place a new order
2. 📋 Get a quotation for components
3. 📦 Check an existing order
4. 🚚 Track delivery
5. 💳 Payment-related enquiry
6. 🔍 Check component availability or pricing
7. 🏪 Vendor-related enquiry
8. 👨‍💻 Talk to our support team

You can also simply type your query, and our AI assistant will understand and guide you.`
}

/**
 * Get a follow-up message based on intent (for subsequent messages)
 */
export function getFollowUpMessage(intent: IntentType, hasExistingContext: boolean = false): string {
  if (hasExistingContext) {
    return "I understand you're continuing our conversation. How can I assist you further?"
  }

  switch (intent) {
    case IntentType.NEW_ORDER:
      return 'I can help you place a new order. Please provide the components and quantities you need, or type the details below:'

    case IntentType.QUOTATION_REQUEST:
      return 'I can prepare a quotation for you. Please specify the components you\'re interested in, or type "quotation" followed by the items:'

    case IntentType.ORDER_STATUS:
      return 'I can check your order status. Please provide your order ID (ETD-XXXX-XXXX) or your phone number:'

    case IntentType.DELIVERY_TRACK:
      return 'I can track your delivery. Please provide your order ID or the phone number used for the order:'

    case IntentType.PAYMENT_ENQUIRY:
      return 'I can check your payment status. Please provide your order ID or phone number:'

    case IntentType.AVAILABILITY:
      return 'I can check component availability and pricing. Please specify which components you\'re looking for:'

    case IntentType.VENDOR_ENQUIRY:
      return 'I can help with vendor-related inquiries. Please specify what you need:'

    case IntentType.SUPPORT:
      return 'I can connect you with our support team. Please describe your issue:'

    default:
      return 'I\'m not sure I understand. Could you please clarify what you\'re looking for?'
  }
}

export { extractComponentReferences, detectCollegeArea, detectDeliveryLocation }