import { describe, expect, it, vi } from 'vitest'
import { events, seedTemplates } from './registry'
import { currentTemplates, parseTemplate, renderTemplate, selectTemplate, templateVariables } from './render'

const starter = seedTemplates[0]

describe('operational template rendering', () => {
  it('renders every starter, including Tanglish, without providers or LLM credentials', () => {
    const fetch = vi.fn(() => { throw new Error('Unexpected network call') })
    vi.stubGlobal('fetch', fetch)
    try {
      expect(seedTemplates.filter((t) => t.language === 'en')).toHaveLength(54)
      for (const template of seedTemplates) {
        const fields = templateVariables(template.body, template.audience)
        const values = Object.fromEntries(fields.map((field) => [field, field === 'tracking_link' ? 'https://example.test/track' : 'மாதிரி']))
        const body = renderTemplate(template, values)
        expect(body).not.toMatch(/\{\{|undefined|\bnull\b/)
        if (fields.length) expect(body).toMatch(/மாதிரி|example\.test/)
      }
      expect(renderTemplate(seedTemplates[1], { customer_first_name: 'அனு' })).toContain('unga enquiry')
      expect(fetch).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })

  it('rejects expressions, malformed placeholders and audience-inappropriate values', () => {
    for (const body of ['{{account.secret}}', '{{constructor}}', '{{customer_name', '{{ customer_name }}', '{{vendor_name}}']) {
      expect(() => parseTemplate({ ...starter, body })).toThrow()
    }
    const vendor = seedTemplates.find((t) => t.event === 'vendor.enquiry')!
    expect(() => parseTemplate({ ...vendor, body: '{{customer_name}}' })).toThrow()
    expect(events['constructor']).toBeUndefined()
  })

  it('blocks missing, injected and overlong values without consuming unused optional fields', () => {
    expect(() => renderTemplate(starter, {})).toThrow('Missing verified value')
    for (const value of ['undefined', 'null', '{{customer_name}}', 'name\u202e', 'a'.repeat(4096)]) {
      expect(() => renderTemplate(starter, { customer_first_name: value })).toThrow()
    }
    expect(renderTemplate(starter, { customer_first_name: 'Anu', delivery_estimate: null })).toContain('Anu')
    expect(() => renderTemplate({ ...starter, active: false }, { customer_first_name: 'Anu' })).toThrow('archived')
  })

  it('accepts only credential-free HTTPS tracking URLs', () => {
    const template = seedTemplates.find((t) => t.event === 'order.tracking_shared')!
    for (const url of ['javascript:alert(1)', 'http://example.test', 'https://user:pass@example.test']) {
      expect(() => renderTemplate(template, { order_reference: 'ORD-1', tracking_link: url })).toThrow()
    }
    expect(renderTemplate(template, { order_reference: 'ORD-1', tracking_link: 'https://example.test/track' })).toContain('https://example.test/track')
  })

  it('uses the current active default and falls back to English without reviving archived entries', () => {
    const archive = { ...starter, version: 2, active: false }
    const custom = { ...starter, key: 'custom.ack', version: 1, body: 'Custom message' }
    expect(selectTemplate(currentTemplates([archive, custom]), starter.event, 'en')).toEqual(custom)
    expect(() => selectTemplate(currentTemplates([archive]), starter.event, 'en')).toThrow('No active default')
    expect(selectTemplate(seedTemplates, 'quote.ready', 'tanglish').language).toBe('en')
  })
})
