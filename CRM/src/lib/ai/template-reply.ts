import { seedTemplates } from '@/lib/operational-messages/registry'
import { renderTemplate, selectTemplate } from '@/lib/operational-messages/render'

/** An acknowledgement that makes no claims about order, stock or payment status. */
export function followUpReply(): string {
  const template = selectTemplate(seedTemplates, 'customer.enquiry_received', 'en')
  return renderTemplate(template, { customer_first_name: 'there' })
}
