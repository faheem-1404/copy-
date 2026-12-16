/**
 * BOM (Bill of Materials) Parser — Extract component names and quantities
 * from customer WhatsApp messages.
 *
 * Handles:
 * - Component names (normalized against ELECTRODY catalogue)
 * - Quantities (Tamil/English numbers)
 * - Specifications mentions
 * - Mixed language text (Tamil + English)
 *
 * Input: Raw customer message text
 * Output: Structured component list with quantities and optional specs
 */

/**
 * Normalize component name — convert to standard form
 * Handles variations like "esp32", "ESP32", "esp-32", "ESP 32" → "ESP32"
 */
export function normalizeComponentName(name: string): string {
  const mapping: Record<string, string> = {
    'esp32': 'ESP32',
    'esp-32': 'ESP32',
    'esp 32': 'ESP32',
    'esp8266': 'ESP8266',
    'esp-8266': 'ESP8266',
    'esp 8266': 'ESP8266',
    'ultrasonic': 'Ultrasonic Sensor',
    'ultrasonic sensor': 'Ultrasonic Sensor',
    'ir sensor': 'Infrared Sensor',
    'servo': 'Servo Motor',
    'servo motor': 'Servo Motor',
    'stepper': 'Stepper Motor',
    'stepper motor': 'Stepper Motor',
    'jump wire': 'Jumper Wire',
    'jumper wire': 'Jumper Wire',
    'jumpers': 'Jumper Wire',
    'breadboard': 'Breadboard',
    'resistor': 'Resistor',
    'capacitor': 'Capacitor',
    'led': 'LED',
    'display': 'Display Module',
  }

  const trimmed = name.trim()
  const lower = trimmed.toLowerCase()
  if (lower in mapping) {
    return mapping[lower]
  }

  return trimmed
}

/**
 * Parse quantity from text — handles English and Tamil numbers,
 * and Unicode multiplication sign × (×2, 2×, x2 all supported).
 */
export function parseQuantity(
  text: string,
  defaultQty: number = 1
): number {
  if (!text) return defaultQty

  // Normalize Unicode × to x for consistent matching
  const normalized = text.replace(/×/gi, 'x').trim()

  // Match quantity patterns (requiring word/whitespace boundaries so model numbers
  // like ESP32, LM35, DS18B20 are never misread as quantities):
  // - "x"/"×" followed by number: "x2", "×3", "5 x 2" → 2/3
  // - Leading standalone number: "5 ESP32" → 5
  // - Trailing standalone number: "ESP32 5" → 5
  const xFollowedNumber = normalized.match(/(?:^|[\s\d])x\s*(\d+)\b/i)
  const leadingNumber = normalized.match(/^(\d+)\s+/)
  const trailingNumber = normalized.match(/\s(\d+)\s*$/)

  // Priority: xN pattern (e.g., "x2", "×3"), then leading standalone number, then trailing standalone number
  if (xFollowedNumber) return parseInt(xFollowedNumber[1], 10)
  if (leadingNumber) return parseInt(leadingNumber[1], 10)
  if (trailingNumber) return parseInt(trailingNumber[1], 10)

  // Tamil number handling (common Tamil numerals)
  // Tamil digits: ௧=1, ௨=2, ௩=3, ௪=4, ௫=5, ௬=6, ௭=7, ௮=8, ௯=9, ௰=10
  const tamilNumbers: Record<string, number> = {
    '௧': 1,
    '௨': 2,
    '௩': 3,
    '௪': 4,
    '௫': 5,
    '௬': 6,
    '௭': 7,
    '௮': 8,
    '௯': 9,
    '௰': 10,
    '௱': 100,
  }

  // Check for Tamil digits in text
  for (const [tamilDigit, value] of Object.entries(tamilNumbers)) {
    if (text.includes(tamilDigit)) {
      // Find the component name after the Tamil digit
      const idx = text.indexOf(tamilDigit)
      const after = text.slice(idx + 1).trim()
      // Look for component name
      const compMatch = after.match(/^[a-zA-Z\s]+/);
      if (compMatch) {
        return value
      }
    }
  }

  // Look for just a number at the start or before component name
  const numMatch = text.match(/^(\d+)\s+/)
  if (numMatch) {
    return parseInt(numMatch[1], 10)
  }

  return defaultQty
}

/**
 * Set of delivery/date keywords that should never be parsed as BOM components or quantities.
 */
const DELIVERY_SKIP_PATTERNS = new Set([
  /^delivery:/i,
  /^deliver:/i,
  /^ship:/i,
  /tomorrow/i,
  /next week/i,
  /this week/i,
  /delivery date/i,
  /po date/i,
  /\d{1,2}:\d{2}\s*[AP]M/i,
  /\d{1,2}-\d{1,2}\s*[AP]M/i,
  /morning/i,
  /afternoon/i,
  /evening/i,
])

/**
 * Check if a trimmed part should be skipped as non-BOM delivery/date info.
 */
function shouldSkipBomPart(trimmed: string): boolean {
  const lower = trimmed.toLowerCase()
  // Skip if any delivery/date pattern matches
  for (const pattern of DELIVERY_SKIP_PATTERNS) {
    if (pattern.test(lower)) return true
  }
  // Skip lines that are just a time range like "2-4 PM" without a component
  if (/^\d{1,2}\s*[-–]\s*\d{1,2}\s*[ap]\s*m/.test(lower)) return true
  // Skip pure ordinal/time phrases
  if (/^(today|now|soon|later|asap)\s*$/.test(lower)) return true
  return false
}

/**
 * Strip common message prefixes that are not part of the BOM.
 * e.g. "Need quote for:", "Quote for:", "Order request:", etc.
 */
function stripMessagePrefix(message: string): string {
  let cleaned = message
  // Remove "Need quote for:", "Quote for:", etc. from the start
  cleaned = cleaned.replace(/^(\s*need\s+)?(quote|order|components?|parts?)(?:\s+for)?\s*:?\s*/i, '')
  // Remove "Quote for..." at start
  cleaned = cleaned.replace(/^\s*quote(?:s)?\s+for\s+/i, '')
  // Remove "Order..." at start
  cleaned = cleaned.replace(/^\s*order\s+[\w\s]+:/i, '')
  return cleaned.trim()
}

/**
 * Main BOM parser — extract components + quantities from customer message
 *
 * Example inputs and outputs:
 * - "I need 5 ESP32 boards, 10 ultrasonic sensors" → [{component: "ESP32 DevKit", qty: 5}, {component: "Ultrasonic Sensor", qty: 10}]
 * - "5 servo motors" → [{component: "Servo Motor", qty: 5}]
 * - "Need resistors and capacitors" → [{component: "Resistor", qty: 1}, {component: "Capacitor", qty: 1}]
 */
export function parseBom(
  message: string,
  knownComponents?: Set<string>
): { component: string; qty: number; specs?: string }[] {
  void knownComponents
  const cleanedMsg = message
    .replace(/[?!.]+$/g, '')
    .replace(/^\s*(?:hi|hello|hey|bro|anna|sir|madam)\b[\s,:-]*/i, '')
    .replace(/^\s*(?:do you have|can i get|looking for|i need|we need|need|i want|want|please send|send me)\s+/i, '')
    .replace(/^(\s*need\s+)?(quote|order|components?|parts?)(?:\s+for)?\s*:?\s*/i, '')
    .replace(/^\s*quote(?:s)?\s+for\s+/i, '')
    .replace(/^\s*order\s+[\w\s]+:/i, '')
    .replace(/\b(?:iruka|venum|kudu|please|pls)\b/gi, ' ')
    .replace(/^\s*\d+\.\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  const results: Map<string, { qty: number; specs: string }> = new Map()

  // Split by commas, ampersands, newlines, or standalone "and"
  const parts = cleanedMsg.split(/(?:[,&\n]|\s+\band\b\s+)/i)

  for (const part of parts) {
    let trimmed = part.trim()
    trimmed = trimmed.replace(/^\s*\d+\.\s*/, '').replace(/[?!.]+$/g, '').trim()

    if (!trimmed) continue
    if (shouldSkipBomPart(trimmed)) continue

    const qty = parseQuantity(trimmed, 1)

    // Strip quantity patterns: check "N x " BEFORE bare "N " so "2 x HC-SR04" -> "HC-SR04"
    const normalizedTrimmed = trimmed.replace(/×/gi, 'x')
    const withoutQty = normalizedTrimmed
      .replace(/^\d+\s*x\s*/i, '')
      .replace(/^x\s*\d+\s+/i, '')
      .replace(/^\d+\s+/, '')
      .replace(/\s+x\s*\d+\s*$/i, '')
      .trim()

    const compName = withoutQty
      .replace(/^(?:five|5|௫)\s+/i, '')
      .replace(/^(?:ten|10|௰)\s+/i, '')
      .replace(/^(?:three|3|௩)\s+/i, '')
      .replace(/^(?:two|2|௨)\s+/i, '')
      .replace(/^(?:one|1|௧)\s+/i, '')
      .replace(/^(?:a|an|the)\s+/i, '')
      .trim()

    if (!compName) continue

    const normalized = normalizeComponentName(compName)

    const existing = results.get(normalized)
    if (existing) {
      existing.qty += qty
    } else {
      results.set(normalized, { qty, specs: '' })
    }
  }

  const output: { component: string; qty: number; specs?: string }[] = []
  for (const [component, data] of results) {
    output.push({
      component,
      qty: data.qty,
      specs: data.specs,
    })
  }

  if (output.length === 0) {
    const fallback = fallbackComponentScan(message)
    if (fallback.length > 0) return fallback
  }

  return output
}

/**
 * Fallback: scan for component names when explicit parsing fails
 * Looks for words that match common electronics component patterns
 */
function fallbackComponentScan(message: string): { component: string; qty: number; specs?: string }[] {
  const commonComponents = [
    'ESP32',
    'ESP8266',
    'Arduino',
    'Servo Motor',
    'Ultrasonic Sensor',
    'Infrared Sensor',
    'LM35',
    'MPU6050',
    'DS18B20',
    'Jumper Wire',
    'Breadboard',
    'Resistor',
    'Capacitor',
    'LED',
    'Voltage Regulator',
    'Power Supply',
    'Battery',
    'Display',
    'Motor Driver',
  ]

  const lower = message.toLowerCase()
  const found: { component: string; qty: number }[] = []

  for (const comp of commonComponents) {
    if (lower.includes(comp.toLowerCase())) {
      // Extract quantity near this component
      const idx = lower.indexOf(comp.toLowerCase())
      const context = message.slice(Math.max(0, idx - 30), idx + comp.length + 30)
      const qty = parseQuantity(context, 1)
      found.push({ component: comp, qty })
    }
  }

  return found.map((f) => ({
    component: f.component,
    qty: f.qty,
    specs: undefined,
  }))
}

/**
 * Extract delivery location from message
 */
export function extractDeliveryLocation(message: string): string | null {
  const patterns = [
    /deliver (?:to|at)\s+([A-Za-z\s]+)/i,
    /ship (?:to|at)\s+([A-Za-z\s]+)/i,
    /to (?:VIT|IIT|college|institute|school)\s+([A-Za-z\s]+)/i,
  ]

  for (const pattern of patterns) {
    const match = message.match(pattern)
    if (match) return match[1].trim()
  }

  return null
}

/**
 * Extract college area mention from message
 */
export function extractCollegeArea(message: string): string | null {
  const patterns = [
    /(VIT|IIT|PSG|MCET|JCET|SSN|CET)\s+([A-Za-z\s]+)/i,
    /(chennai|guindy|ambattur|kkd|porur|velachery)/i,
  ]

  for (const pattern of patterns) {
    const match = message.match(pattern)
    if (match) {
      if (match[1]) return match[1].trim() + ' ' + (match[2]?.trim() || '')
      return match[2]?.trim() || null
    }
  }

  return null
}

/**
 * Build a human-readable summary of the parsed BOM
 */
export function buildBomSummary(components: { component: string; qty: number }[]): string {
  if (components.length === 0) return 'No components identified'

  if (components.length === 1) {
    return `${components[0].qty}× ${components[0].component}`
  }

  const last = components.pop()
  const middle = components.map((c) => `${c.qty}× ${c.component}`).join(', ')
  if (!last) return middle
  return `${middle}, and ${last.qty}× ${last.component}`
}