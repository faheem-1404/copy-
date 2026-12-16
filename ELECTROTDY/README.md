# ELECTRODY

**Precision Electronics & Robotics Hardware Platform** — an end-to-end e-commerce storefront, Smart BOM Matcher, Campus Coordinator Hub, owner Desk back-office, and standalone Vendor Portal powered by React 19, Vite 8, and Firebase.

---

## Key Capabilities

### Storefront & Catalog (`frontend/`)
- **Fast Client-Side Catalog & Search:** Serves thousands of stocked electronic & robotics SKUs using pre-trimmed/compressed catalog shards (`scripts/slim-catalog.mjs`, `vite-plugin-catalog-compression.js`) and a zero-dependency in-browser search engine (`src/utils/searchIndex.js`) with typo tolerance, synonym expansion, and relevance-first ranking.
- **Smart BOM Matcher:** Upload `.csv` / `.xlsx` files or paste raw parts lists to match components against the live catalog in bulk (`BOMMatcherPage.jsx`, `bomMatcherEngine.js`).
- **Student & Campus Checkout:** Supports Google Sign-In and Quick Campus anonymous sessions, campus promo codes, live cart persistence in Firestore, WhatsApp RFQ order confirmation, and order tracking (`CheckoutNewPage.jsx`, `MyOrdersPage.jsx`).
- **Light / Dark Theme & Responsive UI:** Hand-authored CSS architecture (`App.css`, `checkout.css`, `styles/tokens.css`, `styles/surfaces.css`, `styles/mobile.css`) with a dedicated mobile bottom navigation bar.

### Operations & Partner Portals
- **Desk · Owner Back-Office (`DeskPage.jsx`):**
  - **Bill Analysis:** Analyze vendor price slips via `frontend/api/analyze.js`, map line items to website listings and audited vendor master sheets (`deskVendor.js`), and compare margins.
  - **Live Orders & Billing:** Unified live feed combining storefront `orders` and `deskOrders`, one-click printable ETDY invoices (`deskInvoice.js`), payment verification, date filtering (`Today`, `Yesterday`, `Past 7/30 Days`, `Specific Date`, `From Date → To Date`), **Group by Date** view with period price summaries (`orderDates.js`), and inline customer/vendor chat (`DeskMessages.jsx`).
  - **Staff Permissions & Access Control (`DeskAccessControl.jsx`):** Owner-controlled, real-time Firestore toggles (`catalogControls/staffAccess`) for Desk, Coordinator Hub, Super Admin (`Cleanup`), Coordinator promo profiles, and Vendor access.
- **Coordinator Hub (`CoordinatorDashboard.jsx`):**
  - Tracks promo-code orders, Gross Sales vs. Net Paid volume, hardware units moved, and 5% coordinator commission payouts, with date-range filtering, daily grouping, and CSV exports.
- **Vendor Portal (`vendor-portal/`):**
  - Standalone React + Vite app allowing authorized vendors to manage assigned fulfillment statuses and message customers in real time via `shared/chat/` (with auto-translation via `frontend/api/translate.js`).

---

## Project Structure

```text
ELECTROTDY/
├── frontend/                         # Storefront, BOM Matcher, Coordinator Hub & Desk (React 19 + Vite 8)
│   ├── api/                          # Serverless endpoints (analyze.js, translate.js, translate-lib.js)
│   ├── admin-controls/               # Catalog cleanup UI & dev server admin plugin
│   ├── public/                       # Static assets, product data shards, icons
│   ├── scripts/                      # Catalog slimming, compression & Vite desk API plugins
│   └── src/
│       ├── components/               # Header, HeroSection, Catalog, BOMMatcher, Checkout, Desk, CoordinatorHub
│       ├── config/                   # Coordinators, vendors, delivery & company config
│       ├── context/                  # AuthContext (Firebase Auth + live Firestore role sync)
│       ├── styles/                   # tokens.css, surfaces.css, mobile.css, desk.css, coordinator.css
│       └── utils/                    # searchIndex, bomMatcherEngine, accessControl, orderDates, desk* helpers
│
├── vendor-portal/                    # Standalone Vendor Portal (React 19 + Vite 8)
│   ├── src/                          # VendorAuth, VendorDashboard, useVendorOrders
│   └── vercel.json
│
├── shared/                           # Cross-app modules shared by frontend & vendor-portal
│   └── chat/                         # Firestore order chat, file uploads & translation helpers
│
├── data/                             # Master catalogs and summary datasets
├── merge/                            # Python catalog cleaning, clash resolution & categorization pipeline
├── manual_verification_batches/      # Component verification batches & inspection sheets
├── scripts_priceaudit/               # Margin analysis and competitor benchmark scripts
├── firebase.json                     # Firebase Hosting, Firestore rules & Storage rules config
├── firestore.rules                   # Role-scoped Firestore security rules
├── storage.rules                     # Firebase Storage access rules
└── TECH_STACK.md                     # Architectural decisions and dependency rationale
```

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend Apps** | React `19.2`, Vite `8.3`, Lucide React, SheetJS (`xlsx`) |
| **Styling** | Vanilla CSS with custom design tokens & dark-mode support |
| **Backend & Auth** | Firebase Authentication (Google & Anonymous), Cloud Firestore, Firebase Storage |
| **Serverless APIs** | Vercel Functions (`frontend/api/analyze.js`, `frontend/api/translate.js`) |
| **Data & Tooling** | Node.js `>=20.19`, Python 3 (`merge/`, `scripts_priceaudit/`), `oxlint` |

---

## Quick Start

### Prerequisites
- Node.js `>= 20.19.0` and `npm`
- Firebase CLI (`npm install -g firebase-tools`) if deploying security rules or hosting

### 1. Run Storefront (`frontend`)
```bash
cd frontend
npm install
npm run dev       # Runs catalog prebuild and starts Vite on http://localhost:3000
```

Other `frontend` scripts:
```bash
npm run lint      # Run oxlint across src
npm run build     # Run slim-catalog prebuild + production bundle to frontend/dist
npm run preview   # Preview production build locally
```

### 2. Run Vendor Portal (`vendor-portal`)
```bash
cd vendor-portal
npm install
npm run dev       # Starts Vendor Portal on http://localhost:4001
npm run build     # Builds production bundle
```

### 3. Deploy Firebase Rules
From the repository root:
```bash
firebase deploy --only firestore:rules
```

---

## Security & Access Control

- **Server-Side Enforcement:** [`firestore.rules`](./firestore.rules) and [`storage.rules`](./storage.rules) enforce ownership checks for customer carts/orders, vendor-scoped reads/updates, coordinator access grants (`accessGranted == true`), and allowlisted super-admin permissions.
- **Live UI Role Management:** The master owner manages staff access (`Desk`, `Coordinator Hub`, `Super Admin`), college coordinators, and vendors live through **Desk → Access & Permissions**, synced across clients via Firestore (`catalogControls/staffAccess`).

---

## Documentation

For detailed design rationale, bundle constraints, and custom subsystems (chunked catalog loader, zero-dependency search index, BOM matching engine), see [`TECH_STACK.md`](./TECH_STACK.md).
