# Admin Controls

Everything the shop owner can change lives here. If you are looking for "where
do I edit a price / hide a product / change who is allowed to do that", it is
this folder.

Nothing in here ships to production: the UI is gated on `import.meta.env.DEV`
and on an allowlisted sign-in, and the write endpoints exist only under
`vite dev`.

```
frontend/admin-controls/
├── README.md                       ← you are here
├── server/
│   ├── admin-auth.js               verifies the Firebase ID token, checks the allowlist
│   └── vite-plugin-admin.js        the two write endpoints (dev server only)
├── ui/
│   ├── AdminPanel.jsx              the "Cleanup" panel - hide / restore products
│   ├── ProductEditor.jsx           the "Edit product" dialog - headline, price, image…
│   └── adminEmails.js              reads the allowlist for the UI gate
└── data/
    ├── admin_emails.json           ← THE ALLOWLIST. Edit this to add an owner.
    ├── blocklist.json              hidden products, with the reason for each
    └── product_overrides.json      your saved product edits
```

## Adding someone as an owner

Edit `data/admin_emails.json` and add the address to `emails`:

```json
"emails": [
  "faheemabd1404@gmail.com"
]
```

No restart — the browser and the dev server both re-read the file on every
request. Matching is exact and case-insensitive; there are no domain wildcards,
so `notyou@gmail.com` will not slip in.

## Start the app

```bash
cd frontend
npm run dev -- --host
# http://localhost:30000
```

Sign in with an allowlisted Google account, then:

- **Cleanup** in the header → hide or restore any product.
- **Edit product** on any product popup → change the headline, price, image
  link, category, description or stock flag.

## How the two gates work

| Layer | File | Role |
|---|---|---|
| UI | `ui/AdminPanel.jsx`, `../src/context/AuthContext.jsx` | hides the controls — convenience only |
| Server | `server/admin-auth.js` | **the actual boundary** — verifies the token signature, then checks the email |

The UI check can be bypassed by editing your own browser, so the dev server
rejects any request that is not a validly signed Firebase token for an
allowlisted address. Verified refusals:

| Attempt | Result |
|---|---|
| no token | 403 |
| garbage string | 403 `malformed token` |
| `alg: none` with an owner's email | 403 `unsupported token algorithm: none` |
| HS256 attacker-signed with an owner's email | 403 `unsupported token algorithm: HS256` |
| well-formed token, unknown `kid` | 403 `unknown signing key` |

Student quick sign-in can never become admin: it creates an anonymous Firebase
user whose email is self-declared in `localStorage`, so `isAdmin` requires a
real signed-in account.

## The `data/` files vs `frontend/public/data/`

`data/` holds the **source of truth**. `frontend/public/data/` holds byte-
identical **mirrors**, because Vite serves `public/` at the site root and the
browser fetches them as `/data/<file>.json`. Every write updates both. If they
ever drift, the site keeps reading the stale mirror — so the mirror is never the
one to hand-edit.

`manage/block.py` writes the same files, and remains the tool to use for
anything scripted.

## Why product edits are stored separately

`product_overrides.json` is a **sparse overlay**, applied on top of the catalog
at load time, not an in-place edit of the catalog:

- `merge/step4_emit.py` regenerates the 10 MB catalog from the original
  Robocraze scrape. Anything written into the catalog directly would be
  silently lost on the next rebuild. The overlay survives.
- Only the fields you actually changed are stored, so editing a price can never
  resurrect a stale description.
- **Reset** in the editor, or deleting one entry, restores the original value.
- The product popup shows which fields are currently overridden.

Writable fields: `name`, `price`, `image`, `category`, `description`, `inStock`.
Internal bookkeeping fields (`_drone`, `_categoryConfidence`, …) cannot be
written even if sent. The server rejects negative or non-numeric prices,
over-long headlines, and image URLs that are neither `http(s)://` nor
site-relative; an empty image is allowed and clears it.

## Also available from the terminal

```bash
python3 ../manage/block.py search "uno r3"     # find ids by name
python3 ../manage/block.py add rc-some-id --reason "why"
python3 ../manage/block.py remove rc-some-id
python3 ../manage/block.py stats
```