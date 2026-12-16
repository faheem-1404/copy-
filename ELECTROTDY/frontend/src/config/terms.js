/**
 * Terms and Conditions shown at checkout.
 *
 * Every clause here describes what the site actually does - an enquiry is
 * recorded, nothing is charged online, and the delivery charge is quoted per
 * PIN code. The text is deliberately plain English rather than legal
 * boilerplate: a wall of it is not read and therefore protects nothing.
 *
 * Kept in a config file, like company.js and delivery.js, so the wording can
 * be corrected without a component edit, a rebuild and a deploy.
 *
 * NOT LEGAL ADVICE. If you take institutional or bulk orders, have a
 * solicitor review this. Buyers who are under 18 are minors and carry extra
 * consumer protections worth checking.
 *
 * Before using this commercially, fill in the placeholder below and settle the
 * one policy decision that is the owner's to make: the returns window.
 */

export const TERMS = {
  updated: '16 November 2026',
  contactEmail: 'zyphravision@gmail.com',

  intro:
    'These terms cover orders placed through electrody.vercel.app. By placing an order you agree to them.',

  sections: [
    {
      heading: '1. Placing an order',
      body:
        'An order placed on this site is an enquiry, not a payment. Nothing is charged online and no amount becomes payable at the point you submit the form. ELECTRODY will contact you on WhatsApp to confirm the order.',
    },
    {
      heading: '2. Prices',
      body:
        'Prices shown are the store\'s current prices and may change without notice. The price that applies to your order is the price confirmed with you on WhatsApp before dispatch. Where a listed price proves to be incorrect, ELECTRODY will contact you before dispatch and you may cancel without charge.',
    },
    {
      heading: '3. Stock and availability',
      body:
        'Stock figures are indicative. If an item you ordered cannot be supplied, ELECTRODY will tell you and may cancel that item. Any amount already paid for an item that cannot be supplied is refunded in full.',
    },
    {
      heading: '4. Delivery charges',
      body:
        'The total shown at checkout excludes the delivery charge. The courier prices by PIN code, so the delivery charge differs between locations and is quoted for your address when your order is confirmed. It is not a fixed amount and is confirmed before any payment is taken.',
    },
    {
      heading: '5. Dispatch timing',
      body:
        'Dispatch timing quoted on this site is indicative. Orders confirmed before 4 PM are targeted for same-day dispatch, but this depends on stock, courier pickup schedules and the destination. Any realistic dispatch date is confirmed with you before payment.',
    },
    {
      heading: '6. Payment',
      body:
        'Payment is arranged directly with ELECTRODY over WhatsApp or by bank transfer. The site does not take card or online payment. No payment details are collected or stored on this site.',
    },
    {
      heading: '7. Cancellation',
      body:
        'You may cancel an order at any point before it is dispatched by telling us on WhatsApp. Orders already dispatched cannot be cancelled, though returns are handled as set out below.',
    },
    {
      heading: '8. Returns',
      // Owner decision - see the note at the top of this file.
      body:
        'PLACEHOLDER - the returns window and conditions have not been set yet. Please contact us before returning anything.',
    },
    {
      heading: '9. Your details',
      body:
        'We store the name, email, mobile number, college and delivery address you enter, along with your order, so we can fulfil it and contact you. This data is not sold or shared with third parties. Ask us and we will delete your details and order history.',
    },
    {
      heading: '10. Limitation of liability',
      body:
        'ELECTRODY supplies electronic components for prototyping and educational use. Every component is checked and tested before it leaves us, so what we supply is a perfect, working part. Even so, if a part you receive is not working — whether it arrived looking okay or broken — it is on you: ELECTRODY will not bear the cost of replacing or refunding it. We are not liable for loss arising from selection of an unsuitable part, from circuits built to your own design, or from components operated outside their published ratings. Nothing here limits liability that cannot lawfully be limited.',
    },
  ],
};