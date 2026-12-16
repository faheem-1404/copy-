import { events, seedTemplates, type Template, type Language } from './registry'

const pattern = /\{\{([a-z][a-z0-9_]*)\}\}/g
const invalidControls = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u
export const variables = [
  'customer_name', 'customer_first_name', 'order_id', 'order_reference', 'order_status',
  'quote_id', 'quote_version', 'quote_total', 'currency', 'items_summary', 'item_count',
  'delivery_estimate', 'tracking_link', 'vendor_name', 'vendor_order_reference',
  'procurement_status', 'expected_quantity', 'confirmed_quantity', 'shortage_quantity',
  'owner_name', 'support_contact',
] as const
const allowed = new Set<string>(variables)
const internalOnly = new Set(['owner_name'])
const vendorOnly = new Set(['vendor_name', 'vendor_order_reference', 'procurement_status', 'expected_quantity', 'confirmed_quantity', 'shortage_quantity'])
const customerOnly = new Set(['customer_name', 'customer_first_name', 'quote_id', 'quote_version', 'quote_total', 'tracking_link', 'delivery_estimate'])
const neverLiteral = /^(?:null|undefined)$/i

export function templateVariables(body: string, audience: Template['audience']) {
  if (typeof body !== 'string' || !body.trim() || body.length > 4096 || invalidControls.test(body)) {
    throw new Error('Template must be 1–4,096 characters and contain no control or bidi override characters.')
  }
  const names = [...new Set([...body.matchAll(pattern)].map((match) => match[1]))]
  if (/[{}]/.test(body.replace(pattern, ''))) throw new Error('Use only complete {{variable_name}} placeholders.')
  for (const name of names) {
    if (!allowed.has(name) || (audience !== 'internal' && internalOnly.has(name))
      || (audience === 'customer' && vendorOnly.has(name)) || (audience === 'vendor' && customerOnly.has(name))) {
      throw new Error('A placeholder is not permitted for this audience: ' + name)
    }
  }
  return names
}

export function renderTemplate(template: Template, values: Record<string, unknown>): string {
  if (!template.active) throw new Error('This template is archived.')
  const names = templateVariables(template.body, template.audience)
  const resolved = new Map<string, string>()
  for (const name of names) {
    const value = Object.hasOwn(values, name) ? values[name] : undefined
    if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) {
      throw new Error('Missing verified value: ' + name)
    }
    let normalized = String(value).trim().replace(/\r\n?/g, '\n')
    if (!normalized || neverLiteral.test(normalized) || invalidControls.test(normalized) || /[{}]/.test(normalized)) {
      throw new Error('Invalid value: ' + name)
    }
    if (name === 'tracking_link') {
      let url: URL
      try { url = new URL(normalized) } catch { throw new Error('Tracking link must be a valid HTTPS URL.') }
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Tracking link must be a valid HTTPS URL.')
      normalized = url.href
    }
    resolved.set(name, normalized)
  }
  const body = template.body.replace(pattern, (_, name: string) => resolved.get(name)!)
  if (body.length > 4096) throw new Error('Rendered message exceeds 4,096 characters.')
  return body
}

export function currentTemplates(overrides: Template[]) {
  const current = new Map(seedTemplates.map((template) => [template.key, template]))
  for (const template of overrides) {
    if ((current.get(template.key)?.version ?? -1) < template.version) current.set(template.key, template)
  }
  return [...current.values()]
}

export function selectTemplate(templates: Template[], event: string, language: Language) {
  if (!events[event]) throw new Error('Unknown event.')
  for (const locale of [...new Set([language, 'en'])]) {
    const matches = templates.filter((t) => t.active && t.isDefault && t.event === event && t.language === locale)
      .sort((a, b) => b.version - a.version || (a.key < b.key ? -1 : a.key === b.key ? 0 : 1))
    if (matches[0]) return matches[0]
  }
  throw new Error('No active default template. Ask an administrator to configure one.')
}

export function parseTemplate(input: Record<string, unknown>): Omit<Template, 'version'> {
  const { key, name, event, language, body, active, isDefault } = input
  if (typeof key !== 'string' || !/^[a-z][a-z0-9_.-]{2,95}$/.test(key)) throw new Error('Use a stable template key with 3–96 lowercase characters.')
  if (typeof name !== 'string' || !name.trim() || name.length > 100 || invalidControls.test(name)) throw new Error('Enter a template name of up to 100 characters.')
  if (typeof event !== 'string' || !events[event]) throw new Error('Select a known event.')
  if (language !== 'en' && language !== 'tanglish') throw new Error('Select English or Tanglish.')
  if (typeof body !== 'string' || typeof active !== 'boolean' || typeof isDefault !== 'boolean') throw new Error('Invalid template body or state.')
  const { audience } = events[event]
  templateVariables(body, audience)
  return { key, name: name.trim(), event, language, body, active, isDefault, audience,
    channel: audience === 'internal' ? 'internal_note' : 'whatsapp' }
}
