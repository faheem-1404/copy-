// ==========================================================================
// ELECTRODY — contact constants
//
// Both RFQ desks are published here and nowhere else. The old code had the
// primary number pasted into six files, so adding a second desk meant hunting
// for every literal and hoping none was missed.
// ==========================================================================

/** WhatsApp desks, in the order they should be offered. */
export const WHATSAPP_DESKS = [
  { phone: '918825471588', display: '+91 88254 71588', label: 'Sales & Bulk RFQ' },
  { phone: '918925025737', display: '+91 89250 25737', label: 'Project Sourcing Desk' },
];

export const PRIMARY_WHATSAPP = WHATSAPP_DESKS[0];

/** "+91 88254 71588 · +91 89250 25737" for one-line display. */
export const WHATSAPP_DISPLAY_LIST = WHATSAPP_DESKS.map((d) => d.display).join(' · ');

/** Builds a wa.me link, optionally aimed at a specific desk. */
export function whatsappLink(phoneOrText) {
  return `https://wa.me/${phoneOrText}`;
}

/**
 * Appends the desk list to any outgoing RFQ message, so a buyer who reaches a
 * closed desk knows there is a second number to try.
 */
export function appendDeskList(body) {
  const lines = WHATSAPP_DESKS.map((d) => `• ${d.display} — ${d.label}`).join('\n');
  return `${body}\n\nIf this desk is busy, try:\n${lines}`;
}