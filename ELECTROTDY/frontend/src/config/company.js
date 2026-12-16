/**
 * Company details for invoices.
 *
 * PLACEHOLDER FIELDS — replace before issuing a real bill:
 *   pan, cin, address lines, phone, email, bank account, upi id.
 *
 * Kept in one file so invoices never hard-code the company identity and every
 * document picks up a corrected value automatically.
 */

export const COMPANY = {
  name: 'ELECTRODY',
  tagline: 'Precision Electronics & Robotics Hardware',
  // Replace the placeholders below with your registered details.
  legalName: 'ELECTRODY',
  pan: 'PAN: ____________',
  cin: 'CIN: ____________',
  addressLine1: '________________________________',
  addressLine2: '________________________________',
  city: 'Chennai',
  state: 'Tamil Nadu',
  pincode: '600000',
  country: 'India',
  // Both RFQ desks. Kept in sync with src/utils/contacts.js, which owns the
  // wa.me routing; this copy is what appears on invoices and the footer.
  phone: '+91 88254 71588',
  phoneAlt: '+91 89250 25737',
  email: 'zyphravision@gmail.com',
  website: 'electrotdy.vercel.app',
  supportHours: 'Mon–Sat, 10:00 AM – 7:00 PM IST',
};

export const BANK = {
  accountName: 'ELECTRODY',
  accountNumber: '____________________',
  ifsc: '____________________',
  bankName: '____________________',
  branch: '____________________',
  upiId: '____________________@upi',
};

/** Display defaults. The storefront shows one price and no tax line. */
export const CURRENCY = {
  currency: 'INR',
  symbol: '₹',
};

/** Blank rows shown in the template so the structure is visible. */
export const BLANK_ROW_COUNT = 6;

export const TERMS = [
  'Goods once sold will not be taken back or exchanged.',
  'Payment is due within 7 days of the invoice date.',
  'Interest applies to overdue payments.',
  'All disputes are subject to local jurisdiction only.',
  'Prices shown are final per single unit unless a quote says otherwise.',
];