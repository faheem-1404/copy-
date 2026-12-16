import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ sendTextMessage: vi.fn(), assignedAgent: null as string | null, autoAssigned: false,
  inserted: [] as Record<string, unknown>[] }))
vi.mock('@/lib/whatsapp/meta-api', () => ({ sendTextMessage: h.sendTextMessage }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'test-token' }))
vi.mock('@/lib/whatsapp/wa-identity', () => ({
  resolveContactSendTarget: () => ({ target: '15551230000', isPhone: false }),
}))
vi.mock('@/lib/whatsapp/conversation-scope', () => ({
  assertConversationInAccount: vi.fn(),
}))
vi.mock('@/lib/i18n/translate', () => ({ getT: () => (key: string) => key }))
vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => { h.inserted.push(row); return { error: null } },
      update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle: async () => ({
            data: table === 'contacts'
              ? { id: 'contact-1', phone: '15551230000' }
              : { ai_autoreply_disabled: true, assigned_agent_id: h.assignedAgent, ai_handoff_auto_assigned: h.autoAssigned },
            error: null,
          }) }),
          single: async () => ({ data: { phone_number_id: 'phone-1', access_token: 'encrypted' }, error: null }),
        }),
      }),
    }),
  }),
}))

import { engineSendText } from './meta-send'
beforeEach(() => { h.sendTextMessage.mockReset(); h.assignedAgent = null; h.autoAssigned = false; h.inserted = [] })

describe('AI send handoff guard', () => {
  it('permits the single handoff acknowledgement while the thread is auto paused', async () => {
    h.sendTextMessage.mockResolvedValueOnce({ messageId: 'wamid-test' })
    // Persistence is exercised separately; this mock isolates the Meta gate.
    const result = await engineSendText({
      accountId: 'account-1', userId: 'owner-1', conversationId: 'thread-1',
      contactId: 'contact-1', text: 'A team member will help.', aiGenerated: true,
      handoffAcknowledgement: true,
    })
    expect(result.whatsapp_message_id).toBe('wamid-test')
    expect(h.sendTextMessage).toHaveBeenCalledTimes(1)
    expect(h.inserted).toEqual([expect.objectContaining({ message_id: 'wamid-test', status: 'sent', content_text: 'A team member will help.' })])
  })

  it('does not record a sent message when Meta rejects the request', async () => {
    h.sendTextMessage.mockRejectedValueOnce(new Error('Meta rejected request'))
    await expect(engineSendText({ accountId: 'account-1', userId: 'owner-1', conversationId: 'thread-1',
      contactId: 'contact-1', text: 'A team member will help.', aiGenerated: true,
      handoffAcknowledgement: true })).rejects.toThrow('Meta rejected request')
    expect(h.inserted).toHaveLength(0)
  })

  it('still blocks an acknowledgement after manual agent takeover', async () => {
    h.assignedAgent = 'agent-1'
    h.autoAssigned = false
    await expect(engineSendText({
      accountId: 'account-1', userId: 'owner-1', conversationId: 'thread-1',
      contactId: 'contact-1', text: 'late notice', aiGenerated: true,
      handoffAcknowledgement: true,
    })).rejects.toThrow('AI reply cancelled after handoff')
    h.assignedAgent = null
  })
  it('does not call Meta when handoff completed while the model was generating', async () => {
    await expect(engineSendText({
      accountId: 'account-1', userId: 'owner-1', conversationId: 'thread-1',
      contactId: 'contact-1', text: 'generated reply', aiGenerated: true,
    })).rejects.toThrow('AI reply cancelled after handoff')
    expect(h.sendTextMessage).not.toHaveBeenCalled()
  })
})
