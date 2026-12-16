# ELECTRODY — Tech Stack

A reference for anyone asking how this site was built. It records what is
actually in the repository, not what a typical store would use.

---

## 1. How it was built

The application code was written by an AI coding assistant (Claude Code) working
in this repository alongside the owner.

What that means in practice:

- The **product knowledge, supplier relationships and commercial decisions** came
  from the owner — which parts to sell, which duplicates to collapse, what to
  charge, which products to feature.
- The **implementation** — components, state, the search engine, the catalog
  loader, the merge pipeline — is machine-written and reviewed by the owner.

Anyone describing this project should say it is AI-assisted. The design decisions
below are the owner's; the code is generated.

---

## 2. Dependencies — the complete list

There are **four runtime dependencies**. That is deliberate.

| Package | Version | Role |
|---|---|---|
| `react`, `react-dom` | 19.2.8 | UI rendering |
| `firebase` | 12.19.0 | Authentication + Firestore database |
| `lucide-react` | 1.52.0 | Icon set |
| `vite` | 8.3.0 | Dev server + production build |
| `@vitejs/plugin-react` | 6.1.1 | React transform / fast refresh |
| `oxlint` | 1.81.0 | Linter |

### What is deliberately *not* used

This is not an oversight. Each omission was a decision:

| Not used | Instead |
|---|---|
| Tailwind, CSS-in-JS | 14,450 lines of hand-written CSS |
| MUI / Chakra / shadcn | Hand-built components |
| React Router | A single `currentView` state string |
| Redux / Zustand | `useState`, `useReducer`, `useMemo`, `useRef` |
| Algolia / Fuse.js / Lunr | A custom search engine (`utils/searchIndex.js`) |
| Axios | `fetch` |
| Prisma / ORM | Firestore SDK |

The payoff is a small bundle and total control over behaviour. The cost is that
standard third-party fixes do not apply, and some problems have to be solved by
hand — which is where most of the interesting code in this repository comes from.

---

## 3. Frontend

**Language:** JavaScript (JSX), no TypeScript.
**Style:** plain CSS with custom properties for design tokens and theming.

```
frontend/src/
├── App.jsx              1,335 lines — the application shell, filtering, sorting, routing
├── firebase.js          Firebase init, auth, recordOrderInFirestore()
├── components/          16 components, ~5,300 lines
├── utils/               11 modules, ~1,900 lines
├── context/             AuthContext — session, admin state
└── config/              company.js — invoices, contact details, promo codes
```

### Routing

There is no React Router. `App.jsx` holds a single `currentView` state
(`catalog`, `checkout`, `bom-matcher`, `orders`, `admin`) and conditionally
renders. For a single-page app this avoids router overhead entirely.

Browser history is handled manually via `pushState` / `replaceState` with a
`popstate` listener.

### Styling

Three stylesheets: `App.css`, `styles/surfaces.css`, `styles/tokens.css`.
Light and dark themes via `data-theme` on `<html>`.

Responsive down to phone width, with a dedicated mobile BOM card layout and a
mobile bottom navigation bar.

---

## 4. The two custom subsystems

These are the parts worth explaining to anyone reviewing the codebase, because
they replace off-the-shelf products.

### 4.1 Catalog loading (`scripts/slim-catalog.mjs`, `utils/catalogLoader.js`)

The catalogue is **3,669 products / ~7 MB** of JSON. Shipping that as one file
made first paint slow — the browser had to download *and* parse everything before
a single card rendered.

Instead:

- `slim-catalog.mjs` strips pipeline-only fields, then splits the result into
  **10 chunks of ~700 KB**.
- `catalogLoader.js` fetches part 0 and 1 serially, then the remaining 8 six at
  a time. The grid renders after the first chunk and fills in behind it.
- Concatenating all parts reproduces the single file exactly, so nothing is lost.

It runs automatically via `predev` / `prebuild`, so the generated files can never
drift from the source catalogue.

### 4.2 Search (`utils/searchIndex.js`)

570 lines, no search library. 33 curated notable-model entries.

- **Tiered matching:** EXACT → PREFIX → WORD → INFIX.
- **Synonym map:** "rpi" finds Raspberry Pi, "sr04" finds HC-SR04.
- **Part-code handling:** a term containing a digit is treated as a literal part
  number and never synonym-expanded, so "sr04" cannot match a product that merely
  mentions "ultrasonic".
- **Notable-model boosts:** a curated list of reference designs (ESP32 DevKit V1,
  Arduino Uno R3, HC-SR04, MG995, L298N…) so typing a model name returns *that
  model*, not the most expensive product containing the words.
- **Accessory demotion:** a search for "sr04" can still reach the holder, just
  not ahead of the sensor.
- **Memoised index** keyed by product id, so re-sorting does not re-scan.

---

## 5. BOM Matcher (`utils/bomMatcherEngine.js`)

A separate feature: paste a bill of materials, get catalog matches.

- Extracts part numbers with regex from free text.
- Matches against the catalog through the synonym table.
- Returns a confidence status per line and supports swapping an alternative part.

---

## 6. Data pipeline (Python, offline)

The catalogue is not scraped at runtime. It is built offline by scripts and
committed as JSON.

```
data/robocraze_products.json     4,729 products, scraped 2026-10-09
        │
        ▼
merge/step1_clean.py    →  dedupe and normalise
merge/step2_clash.py    →  resolve supplier collisions
merge/step3_categories.py →  assign the 12 categories
merge/step4_emit.py     →  write unified_catalog_merged.json
merge/step5_blocklist.py →  generate the hidden-product list
        │
        ▼
data/unified_catalog_merged.json  →  frontend/public/data/
```

`merge/README.md` is the runbook — read it before changing anything in that
folder. It records the consequences of the category migration, including which
products deliberately stopped appearing under their old category.

Robocraze is scraped through its sanctioned Shopify `products.json` and XML
sitemaps rather than by hitting product pages.

---

## 7. Backend — Firebase

Two services, both on the project `zyphravision---1`.

**Authentication — Google sign-in only.**
An earlier anonymous "Quick Student" path was removed; it created unverified
accounts. `firestore.rules` still permits writes against a real uid, so the
capability is intact if it is ever wanted back.

**Firestore collections:**

| Collection | Written by | Read by |
|---|---|---|
| `orders` | checkout | server / console only — **clients are denied reads** |
| `customers/{uid}` | checkout | the signed-in customer |
| `customers/{uid}/orders` | checkout | that customer only |
| `catalogControls/overrides` | admin panel | everyone (storefront overlay) |
| `catalogControls/blocklist` | admin panel | everyone (storefront overlay) |

### Security model

`firestore.rules` is the actual boundary, not the UI:

- Writes to `catalogControls` require an authenticated, **email-verified** account
  on a two-entry allowlist.
- The allowlist is duplicated in the rules file **on purpose**, because rules must
  not depend on anything the client controls.
- Order documents are writable only by the account the order belongs to, and
  cannot be read or modified by clients at all. Customer PII is not exposed by
  querying Firestore.

The UI hides admin controls for convenience. Firestore is what actually enforces
it.

### Owner controls as an overlay

Owner edits and hidden products are stored separately from the catalogue and
applied at load time. This means the catalogue file never needs rewriting to
hide a product, an edit survives a pipeline rebuild, and every change is
reversible.

Bundled JSON files act as an offline fallback, and are merged with Firestore
**per id** — so a hide recorded in either place holds.

---

## 8. Hosting — Vercel

`frontend/vercel.json`:

- SPA rewrite: all routes → `index.html`
- `/data/*.json` cached at the edge for a day, stale-while-revalidate for a week
- `/assets/*` immutable for a year (content-hashed filenames)

Dev server runs on **port 3000**.

---

## 9. Order flow

```
Checkout → sign in with Google
        → recordOrderInFirestore()   writes the order + customer profile
        → "Order placed" screen
        → WhatsApp handoff
```

Orders are a *request to confirm and dispatch*, not a payment instruction —
prices are deliberately stripped from the order message. Payment status stays
`pending_whatsapp_confirmation`.

Promo codes and a 2% automatic maker discount are applied at checkout; free
shipping above ₹4,000.

---

## 10. Known gaps and stale documentation

Be aware of these before trusting a file:

- **`frontend/admin-controls/README.md` is stale.** It claims nothing in that
  folder ships to production and that writes go to dev-server endpoints. Both are
  outdated — the admin UI ships and writes to Firestore. The code comments
  updated; this README did not.
- **`scripts_priceaudit/`** holds recent price-analysis tooling and is
  untracked in git.
- **Standalone scripts not wired into the app:** `generate-invoice-pdf.mjs`,
  `add-component-images.mjs`, `enhance-images*.mjs`, `fetch-robu-images.mjs`,
  `add-gorobo-images.mjs`, `sync_google_sheet.py`. They are one-off utilities
  that can be run manually; nothing imports them.
- **The catalogue has no specifications.** `specifications` is `{}` on all 3,669
  records, so spec extraction is done by parsing names and descriptions.
- **`markup` is dead data.** It is 15 on some products and 0 on others and is read
  by no code in `src/`. Do not assume `price = basePrice × 1.15`.

---

## 11. Running it

```bash
cd frontend
npm install
npm run dev       # http://localhost:3000
npm run build     # production bundle
npm run lint      # oxlint
```

`npm run dev` and `npm run build` both execute `slim-catalog.mjs` first, so the
generated catalogue parts always match the source.

---

## 12. Glossary

**BOM** — Bill of Materials. A list of parts for a project; the matcher turns a
pasted list into purchasable catalog items.

**Overlay** — owner edits and hides stored separately and merged over the
catalogue at load time, rather than written into it.

**RFQ** — Request for Quotation. A bulk or project enquiry, handled on WhatsApp.

**Tier (search)** — how strong a match is: EXACT, PREFIX, WORD, INFIX. Stronger
tiers are shown first.

**Notable model** — a reference design a customer means by name when they type it,
used to bias search results.
