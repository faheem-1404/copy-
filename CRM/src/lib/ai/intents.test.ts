import { describe, it, expect } from 'vitest'
import { classifyIntent } from './intents'
import { IntentType } from './types'

describe('classifyIntent', () => {
  it('recognizes explicit human support requests', () => {
    const res = classifyIntent('Can I talk to agent or human support please?')
    expect(res.intent).toBe(IntentType.SUPPORT)
    expect(res.confidence).toBeGreaterThan(0)
  })

  it('recognizes order status and payment enquiries', () => {
    expect(classifyIntent('Check my order status ETD-2026-1234').intent).toBe(
      IntentType.ORDER_STATUS,
    )
    expect(classifyIntent('I already paid, check payment status').intent).toBe(
      IntentType.PAYMENT_ENQUIRY,
    )
  })

  it('does not crash or misclassify Tamil-English informal enquiries as support', () => {
    const res = classifyIntent('bro esp32 iruka?')
    expect(res.intent).not.toBe(IntentType.SUPPORT)
    expect(res.entities.components.some((c) => c.component === 'esp32')).toBe(true)
  })
})
