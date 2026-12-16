# ELECTROTDY — Vendor Portal Vercel Hosting + Order Chat System

Status: **approved plan, ready to execute** (decisions locked via Q&A).
Decisions: Firebase Storage for images · bidirectional translation · chat anonymized but delivery contact stays · portal is source of truth (`/vendor` becomes a redirect).

**Hard rule: no `git push` / no Vercel deploy until explicitly told.**

---

## Phase 0 — Vendor portal UX fixes (the "yellow / reload" complaints)

Files: `vendor-portal/src/VendorDashboard.jsx`, `useVendorOrders.jsx`, `main.jsx`, `styles/portal.css`

Root causes found:
1. Yellow "new" highlight state lives **only in localStorage** (`vp_seen_order_ids`) — a different origin (store `:3000/vendor` vs portal `:4001`), cleared storage, or new device resets it, so **all 200 fetched orders light up yellow forever** (they are never aged out).
2. Board is a 45 s poll + full refetch after every action (`refreshOrders()`), with a spinner that replaces content → feels like "not a normal website".
3. `createdAt` sort does `Timestamp - Timestamp` → `NaN` (works only by accident of server ordering).
4. Back-to-Store hardcodes `http://localhost:3000` (`main.jsx:13`).

Fixes:
- **Seen-state v2**: key `vp_seen_v1_<vendorUid>` (migrate legacy key) + **sync to `vendors/{uid}.seenOrderIds`** (capped 300) so seen-state follows the vendor across devices/origins; merged on load, written on mark-seen (profile doc is already vendor-writable in rules).
- **24 h age cap**: `isNew = !seen && createdAt within 24h` → stale yellow can never return, even on a fresh device.
- **Realtime**: `onSnapshot(query(orders, orderBy createdAt desc, limit 200))` replaces the 45 s interval and post-action refetches (keep a manual Refresh button). Optimistic local state on Mark Ready/Done (no spinner, no modal-close flash ordering issues).
- **No content flash**: keep previous list rendered during any refetch; subtle top progress line instead of the full spinner (spinner only on first ever load); last board cached in `sessionStorage` for instant paint on reload.
- Filters/search persist in `sessionStorage`.
- Fix `createdAt` conversion helper (`toMillis()`).
- `VITE_STORE_URL` env for Back-to-Store (dev fallback `http://localhost:3000`, prod fallback `/`).

## Phase 1 — Shared chat module `shared/chat/` (fixes the duplicate-code flaw)

One implementation, imported by storefront + portal via Vite aliases
(`~shared` → `../shared`, `~app` → each app's `src/` so `~app/firebase` resolves per app):

```
shared/chat/
  firebase-ops.js   — thread/message CRUD, subscriptions, unread, system msgs
  translate.js      — /api/translate client with graceful fallback
  uploads.js        — compress (canvas, max 1280px) → Firebase Storage upload
  ChatThread.jsx    — full UI: bubbles, composer, image attach, admin EN/Original toggle
  chat.css          — one style layer used everywhere
```

### Data model
```
orders/{orderId}/messages/{msgId}
  senderRole: 'customer'|'vendor'|'admin'|'system'
  senderUid, senderAlias ('Customer'|'Supplier'|'ELECTRODY Team'|'ELECTRODY')  ← never PII
  text      (recipient-facing translated)
  original  (what sender typed)
  en        (English version — admin default view)
  lang      ('en'|'hi'|'ta'|…|'unknown')
  needsTranslation bool, imageUrl, createdAt(serverTimestamp), readBy{}

threads/{orderId}   (inbox meta, created with first message in same batch)
  orderId, customerUid, customerAlias, vendorId, vendorLang,
  lastMessageAt, lastMessagePreview, lastMessageRole,
  unread {customer, vendor, admin}, updatedAt
```

- Welcome system message ("…no phone numbers are shared here, messages auto-translate") is written in the **same batch** as thread creation → customer instantly sees the chat exists.
- Unread counters bumped with `FieldValue.increment()` in the send batch → race-free; recipients zero their own counter via `markThreadRead` on open.
- Queries deliberately need **zero composite indexes**: messages `orderBy createdAt`; customer `where customerUid ==`; vendor/admin `threads orderBy lastMessageAt limit 100` + client filter (vendor keeps unassigned threads visible so first inquiries are seen).

### Translation (bidirectional)
- `frontend/api/translate.js` (Vercel fn) + shared logic in `frontend/api/translate-lib.js`; dev mirror added to `frontend/scripts/vite-plugin-desk-api.js` (`/api/translate` middleware).
- Reuses `callGemini()` MODEL_CHAIN + 45 s budget from `api/analyze.js`; one call returns `{lang, en, target}` (source detection + English + recipient language).
- Targets: vendor→`['en']`; customer→`['en', thread.vendorLang]`; admin→`['en']`.
- **Auth**: requires `Authorization: Bearer <Firebase ID token>`, verified server-side via `identitytoolkit accounts:lookup` (no firebase-admin needed), token→uid cache 30 min + per-uid in-memory rate limit (~60/h) so an open proxy can't burn the Gemini quota.
- **Fallback**: API down → message still sent with `needsTranslation:true`, recipient shows a "translation unavailable" chip. Chat never loses a message.
- Portal calls it cross-origin via `VITE_API_BASE` (dev default `http://localhost:5173/api`, prod same-origin or set to frontend's Vercel origin).

### Images (Firebase Storage)
- New `storage.rules` (+ `firebase.json` storage section): `orders/{orderId}/chat/*`, write: auth + size < 5 MB + `image/*`; read: signed-in only (Storage rules can't consult Firestore — unguessable token URLs + auth gate is the accepted v1 tradeoff, documented).
- Both `firebase.js` files gain `export const storage` + needed re-exports; shared `uploads.js` compresses to ≤1280 px JPEG q0.75 before upload.

## Phase 2 — Firestore rules (the 12 flaws, rule-level)

`firestore.rules` additions:
```
match /orders/{orderId}/messages/{msgId}  { … }
match /threads/{orderId}                 { … }
```
- Parent order fetched with `get()` (customers have **no read on `orders/{id}` itself** — flaw #3 — so membership is proven by `get(order).customerUid == auth.uid`).
- Vendor read/write: parent/thread `vendorId == '' || == auth.uid` (flaw #2 scoping).
- `hasOnly([...schema keys])` caps: text/original/en ≤ 4000, alias ≤ 40, `imageUrl` must be `https://firebasestorage.googleapis.com/…` → message docs can never carry phone/email (anonymity enforced at the rules layer).
- Update: participants only, `affectedKeys().hasOnly(['readBy'])` on messages; thread updates limited to `unread|lastMessage*|vendorLang|status|updatedAt`.
- New `isSuperAdmin()` = the 4 `SUPER_ADMIN_EMAILS` (flaw #4: rules currently only let `faheemabd1404` read non-granted orders, while the UI treats 4 accounts as super admin) → used for orders read + threads/messages read; `delete/update` on orders extended to `isSuperAdmin()`.

## Phase 3 — Integrations (the "click flow" — see § UX map below)

1. **Customer — `frontend/src/components/MyOrdersPage.jsx`**
   - Order card footer (next to the WhatsApp button, L260): **"💬 Chat with team" button + unread dot** → opens `ChatThread` modal for that order id.
   - First-time awareness banner at top of page (dismissable, `localStorage` flag) + per-card badge driven by `subscribeCustomerThreads(uid)`.
   - WhatsApp fallback stays for pending orders; chat is the primary channel.
2. **Vendor — `vendor-portal/src/VendorDashboard.jsx`**
   - Order detail modal gets a **Messages section** above `vp-modal-actions` (works in the quote workflow too).
   - Card-level 💬 unread chip (from `subscribeRecentThreads`).
   - **Mark Ready / Mark Done** also post a system message ("Package marked ready for shipment ✅") → customer gets instant badge.
   - Vendor language picker (portal header → `vendors/{uid}.preferredLang`, default `en`) feeding `thread.vendorLang`.
3. **Super admin — `frontend/src/components/CoordinatorDashboard.jsx`**
   - Order-detail modal (insert after customer box ~L1541): `ChatThread role="admin"` with EN ⇄ Original toggle.
   - New **"Messages" tab** beside the view toggle (~L884): inbox from `subscribeRecentThreads(null)` → click a row = jump to that order modal with the thread open.
4. **`/vendor` route — `frontend/src/App.jsx`**
   - Replace embedded duplicate with a redirect interstitial → `VITE_PORTAL_URL` (dev fallback `http://localhost:4001`); **delete `frontend/src/vendors/*`** (flaw #1: two diverging copies).

## Phase 4 — Vercel hosting for the portal

- New project on repo `faheem-1404/Electrotdy`, **Root Directory = `vendor-portal`**, Vite preset (`vite build` → `dist`), plus `vendor-portal/vercel.json` (SPA rewrite + cache headers).
- Env on that project: `VITE_STORE_URL`, `VITE_API_BASE` (frontend origin `/api`), later `VITE_PORTAL_URL` on the storefront project.
- Firebase Auth → **Authorized domains**: add the portal's Vercel domain (else Google popup throws `auth/unauthorized-domain`).
- Storefront project env: `VITE_PORTAL_URL`.
- No secrets in the portal bundle (Firebase web keys are public by design).

## Phase 5 — Verification

- `npm run lint` (oxlint) in `frontend/` and `vendor-portal/`.
- `npm run build` in both (portal build must resolve `~shared`/`~app` aliases).
- Rules sanity pass (`firebase deploy --only firestore:rules` later, or emulator) — especially parent `get()` calls and `hasOnly` lists vs. what `sendChatMessage` actually writes.
- Manual smoke: send/receive across all 3 roles, translation outage fallback (bad API key), image send, mark-ready notification, unread badges, admin inbox jump.
- **No push, no deploy until told.**

---

## UX map — where the chat lives (by click)

```
CUSTOMER (storefront → My Orders)
  My Orders page
   ├─ [first visit] banner: "New — message the team from any order, no phone numbers needed"
   └─ order card footer: [💬 Chat with team · ●3]  ──click──▶  thread modal (auto welcome msg)
        └─ composer: type / attach photo → translate → send

VENDOR (vendor-portal.vercel.app — after Phase 4)
  Board card 💬 unread chip ──click──▶ order modal
   └─ Messages section (above Mark Ready)  ← ask anything; auto-translated to customer
   └─ [Mark Ready] ──▶ system msg "Package marked ready ✅" ──▶ customer badge

SUPER ADMIN (storefront → Coordinator Hub)
  "Messages" tab ──▶ global inbox (newest first, unread counts)
  Order modal → Messages panel ──▶ full thread, EN ⇄ Original toggle, reply as "Team"
```

## Execution order
0. Portal UX fixes → 1. shared/chat + rules + storage → 2. translate API (fn + dev mirror) → 3. integrations (customer → vendor → admin → /vendor redirect) → 4. Vercel configs → 5. lint/build/verify.
