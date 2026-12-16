# Robocraze Merge — Runbook

Merged 2,531 Robocraze products into ELECTRODY, then imported an 80-item drone
components list. Catalog went from **1,071 → 3,669 items**. The site is running
locally.

**3,669 merged − 208 hidden = 3,461 visible.** Hiding happens at load time via
`blocklist.json`, so no catalog rewrite is needed to show or hide a product.

## Categories

There are **12**. The drone/FPV list is its own category:

| Category | Notes |
|---|---|
| Drone Components | the 80-item drone sheet, in **16 sub-groups** — Propeller, Controller, Frame, Motor, ESC, GPS, Radio, Video, Telemetry, Charger, Battery, Power, Connector, Tool, Consumable, Pair/Bundle |
| the other 11 | unchanged |

The drone parts originally sat across 8 functional categories (29 in Motors,
14 in Prototyping, 12 in Wireless…). The owner asked for them in one place, so
they were moved. **Consequence: drone motors no longer appear under "Motors &
Drivers", drone batteries no longer under "Power & Batteries".** Reverting means
running `merge/migrate_drone_category.py` logic in reverse, or restoring the
backup.

The sub-group is stored per item in `_droneCategory` and drives:
- the pill row that appears under the category pills, and
- a group tag on each product card.

Categories are derived from the data (`App.jsx` counts `p.category`), so adding
one needs no sidebar change beyond the short label in `CatalogToolbar.jsx`.

### Re-filing misplaced items

The original categorisation mapped vendor product-type labels with a flat lookup,
so a "Drone Frame Kit" landed in Motors and an "ESP32 Development Board" landed
in Wireless. `category_rules.py` re-files by the product's **own name** instead,
and `recategorize.py` applied it:

```bash
python3 merge/recategorize.py            # dry run + writes the review sheet
python3 merge/recategorize.py --apply    # rewrite all three catalog copies
```

**417 items moved**, 11% of the catalog. Biggest corrections:

| From | To | n |
|---|---|---|
| Motors, Drivers & Robotics | Kits & Combos | 36 |
| Electronic Components & Modules | Displays & Indicators | 35 |
| Wireless & Communication | Dev Boards & MCUs | 29 |
| Electronic Components & Modules | Prototyping, Tools | 28 |
| Dev Boards & MCUs | Kits & Combos | 27 |
| Dev Boards & MCUs | Prototyping, Tools | 19 |

Every move is recorded in `merge_output/recategorisation.csv` for audit or
reversal. A backup of all three catalog files taken before the change is in
`backup_pre_recategorize_*/`.

The rules are conservative by design — an item only moves when its name scores
clearly higher than its current bucket, and **ties never move at all**:

- Only the **name** is scored. Scoring descriptions was tried first and was a
  disaster: vendor copy mentions the ecosystem constantly, so "MQ-135 gas sensor
  module for Arduino" proposed moving 111 sensors into Dev Boards.
- A category scores its **best** matching signal, not the sum, so a generic word
  counted twice across two tables cannot reach the threshold alone.
- `WiFi`/`Bluetooth` are **features**, not identity, so they are weighted below
  "development board". As strong signals they tied with it and every wireless
  dev board became an unresolvable tie.
- Drone parts are never re-filed.

`step3_categories.py` now runs the same pass, so a rebuild reproduces it.

## Revert (one command)

```bash
cd /Users/shawn/ELECTRODY
python3 merge/revert_merge.py            # dry run, changes nothing
python3 merge/revert_merge.py --apply    # actual revert
python3 merge/revert_merge.py --apply --purge   # revert + delete new files
cd frontend && npm run build
```

Reverting restores four source files from `backup_premerge_20261010_2227/`:
`App.jsx`, `Header.jsx`, `searchIndex.js`, `specExtractor.js`. The last two
matter because search ranking and the ETD-RC- SKU format both changed during the
merge — restoring only the fetch path would leave the UI disagreeing with the
catalog it just started loading. Without `--purge` the merged JSON stays on
disk, so the revert itself is reversible. **The original catalog was never
modified** — it is read-only in this whole process.

## Files

| File | Purpose |
|---|---|
| `data/robocraze_catalog.json` | **New source, standalone.** 2,531 items. Delete freely. |
| `data/unified_catalog_merged.json` | Combined drop-in (1,071 + 2,531 + 67 drone) |
| `data/blocklist.json` | 206 hidden ids. Single source of truth, mirrored into `frontend/public/data/`. |
| `frontend/public/data/…` | Mirrors of the above, for the Vite app |
| `merge_output/duplicate_review.csv` | 11 risky groups held back for a human decision |
| `merge_output/clash_review.csv` | 160 clashes needing your decision |
| `merge_output/category_review.csv` | 727 low-confidence category guesses |
| `merge_output/robocraze_rejected.json` | Every excluded item + reason |

The three copies of the merged catalog (`data/`, `frontend/public/data/`,
`merge_output/combined_catalog.json`) are byte-identical — verify with
`shasum -a 256`.

## Editing products, and showing/hiding them

### Editing a product (headline, price, image)

Open any product popup and click **Edit product** — owner accounts only. You can
change the headline, price, image link, category, description and stock flag.

Edits are saved to `data/product_overrides.json` (mirrored into
`frontend/public/data/`), **not** written into the catalog files. That is
deliberate:

- `step4_emit.py` regenerates the 10 MB catalog from the source scrape, so an
  in-place edit would be silently lost on the next rebuild. The overlay is
  applied on top at load time and survives.
- Each entry is a **sparse patch** — only the fields you changed. An omitted
  field falls back to the catalog value, so a stale description can never be
  resurrected by a later price edit.
- **Reset** in the editor (or deleting one entry from the JSON) restores the
  original value.
- The popup shows which fields are currently overridden for that product.

Only these fields are writable: `name`, `price`, `image`, `category`,
`description`, `inStock`. Internal bookkeeping fields (`_drone`,
`_categoryConfidence`, …) cannot be written even if sent. The server rejects a
negative or non-numeric price, an over-long headline, and an image URL that is
neither `http(s)://` nor site-relative — an empty image is allowed and clears it.

### Hiding a product

There is a browser panel for this: start the dev server, **sign in with your
Google account**, and click **Cleanup** in the header. Search for a product, hit
**Hide**, and it disappears from the shop immediately. The **Hidden items** tab
lists everything currently hidden with the reason recorded for it, and any of it
can be restored with one click.

```bash
cd /Users/shawn/ELECTRODY/frontend && npm run dev -- --host
```

### Who is allowed

`frontend/public/data/admin_emails.json` is the allowlist. **To add an address,
put it in `emails`.** Both sides re-read the file per request, so there is no
restart:

```json
{ "emails": ["electrotdy@gmail.com", "you@example.com"] }
```

Two independent gates, and it is worth knowing which one actually protects you:

| Layer | File | What it does |
|---|---|---|
| UI | `Header.jsx` + `AuthContext.jsx` | button only renders for an allowlisted signed-in account |
| Server | `admin-auth.js` via the Vite plugin | **enforcement** — verifies the Firebase ID token signature, then checks the email |

The UI check is convenience only. Anyone can edit their own browser, so the
dev-server endpoint is the real boundary: it refuses any request that is not a
validly signed Firebase token for an allowlisted address. Verified rejections:

| Attempt | Result |
|---|---|
| no token | 403 |
| garbage string | 403 `malformed token` |
| `alg: none` with the owner's email | 403 `unsupported token algorithm: none` |
| HS256 attacker-signed with owner's email | 403 `unsupported token algorithm: HS256` |
| well-formed token, unknown `kid` | 403 `unknown signing key` |

Notes on the design:

- No new dependencies. `firebase-admin` would drag in a large tree plus a
  service-account credential this repo has no reason to hold; Firebase ID tokens
  are Google-signed RS256 JWTs, so Node's built-in `crypto` verifies them
  against Google's published certificates.
- **Student quick sign-in can never become admin.** It creates an anonymous
  Firebase user whose email is self-declared in `localStorage`, so
  `isAdmin` requires a real (non-anonymous) signed-in account.
- Matching is exact and case-insensitive. `notelectrotdy@gmail.com` and
  `electrotdy@gmail.com.evil.com` are both rejected.
- It fails closed: an unreadable or malformed allowlist locks the panel rather
  than unlocking it.
- Nothing here deletes catalog data, so every action is reversible.
- A manual hide **survives a rebuild**: `step5_blocklist.py` only ever adds to
  the existing blocklist, it never clears it.

The same job from the terminal (`manage/block.py` still writes the same file,
and stays the source of truth for anything scripted):

```bash
python3 manage/block.py search "uno r3"                  # find ids by name
python3 manage/block.py add rc-some-id --reason "why"    # hide
python3 manage/block.py remove rc-some-id               # unhide
python3 manage/block.py stats
```

That is how the gold-plated XT60 was handled: it was auto-hidden as a
"duplicate" of the ₹29 standard pair, but gold plating is a real grade, so it
was un-hidden while its identical ₹149 twin stayed hidden. That is why all 80
drone items are visible.

## Local hosting

```bash
cd /Users/shawn/ELECTRODY/frontend && npm run dev -- --host
# http://localhost:30000
```

Plain static server also works (`python3 -m http.server 8000`), but the React
app must be served from `frontend/` for `/data/…` paths to resolve.

## How duplicates were removed

`merge/merge_lib.py` tokenises **keeping numbers and units**. This matters:
dropping numbers scored *"2 Channel 5V Relay Module"* against *"5V 16 Channel
Relay Module"* at Jaccard **1.00** — a false perfect match on different
products.

| Stage | Removed |
|---|---|
| Unavailable on Robocraze | 2,043 |
| Multipacks (unit price not comparable) | 131 |
| Robocraze internal duplicates | 1 |
| Same product + price within 10% | 9 |
| Exact normalised-name match vs current | 14 |
| **Total** | **2,198 of 4,729** |

## Validation (all pass, re-run after any change)

Measured on the **3,461 visible** items:

- duplicate IDs: **0**
- duplicate normalised names: **0**
- duplicate name+price: **0**
- missing name/category: **0**
- invalid or negative prices: **0**
- duplicate display SKUs: **0** (was 101 SKUs shared by 241 products)
- drone-list items visible: **80 / 80**, all under `Drone Components`

Quick re-check:

```bash
node -e "const f=require('fs');const a=JSON.parse(f.readFileSync('merge_output/combined_catalog.json'));
const b=new Set(JSON.parse(f.readFileSync('data/blocklist.json')).items.map(e=>e.id));
const v=a.filter(p=>!b.has(p.id));const n=s=>String(s).toLowerCase().replace(/[^a-z0-9.]+/g,'');
console.log('visible',v.length,'dupNames',v.length-new Set(v.map(p=>n(p.name))).size,
'dupNamePrice',v.length-new Set(v.map(p=>n(p.name)+'|'+p.price)).size);"
```

12 pre-existing items in the current catalog have non-HTTP images. That was
there before this work and was left alone (10 remain visible).

## Search behaviour

`frontend/src/utils/searchIndex.js` is the only matcher; the header dropdown and
the results grid both call it, so they can never disagree.

Two rules matter when changing it:

- **A query term containing a digit is a part code and is never synonym-expanded.**
  `sr04 → ultrasonic` used to match any product whose *description* mentioned
  the category: 34 hits led by a ₹1,42,349 weather sensor, with the one real
  HC-SR04 module at position 25. Matching codes literally gives 8 hits with the
  actual sensor first. The reverse direction still works (`ultrasonic → sr04`).
- **`priceFirst` sorts within a tier, not across tiers.** The priciest of equally
  relevant matches leads, but a ₹63,399 kit that merely mentions a part in its
  description can never displace the ₹78 item that actually *is* that part.

## Known gaps

1. **160 clashes unreviewed.** Similarity matching is probabilistic. Open
   `merge_output/clash_review.csv`, fill the `decision` column
   (`keep_current` / `switch_to_rc` / `list_both`), then rerun
   `python3 merge/step4_emit.py` — it honours your decisions.
2. **727 low-confidence categories.** The big known gaps: gas sensors landing
   in "Motors", power modules in "Motors". Review
   `category_review.csv`, or extend the rules in `step3_categories.py`.
3. **11 items in `duplicate_review.csv` need an owner decision.** Nine are
   resolved as genuinely distinct (heatsink vs driver vs bundle, three different
   200 RPM motors). Two are held: `"Lcr 12Mm-Metal"` (₹35) looks like a typo of
   `"LDR 12Mm-Metal"` (₹5), but a 7× price gap is more likely a pack-size or
   pricing difference than a true duplicate, and these are pre-existing OM
   Robotics items, so nothing was deleted.
4. **Marketing copy still says "1,200+"** in `HeroSection.jsx`,
   `CartDrawer.jsx`, `BOMMatcherPage.jsx`. The header search box was made
   dynamic; the rest is yours to reword.
5. **Multipacks excluded (131).** No `isMultipack` flag exists yet.
6. **Stock is unverified.** Every current item has `inStock: true`, including
   the 120 with a blank source. New items are only included when Robocraze
   reported available, but the merge propagates the existing assumption.

## Rebuilding from scratch

Order matters: `step6_drone.py` tags items and `step5_blocklist.py` computes what
to hide, so both must run **after** `step4_emit.py`. Re-running `step4_emit.py`
afterwards would overwrite the merged catalog and silently drop all 80 drone
items, and `blocklist.json` would still be hiding ids that no longer exist.

```bash
cd /Users/shawn/ELECTRODY/merge
python3 step1_clean.py        # raw scrape -> clean records
python3 step2_clash.py        # duplicate detection + review CSV
python3 step3_categories.py   # category inference
python3 step4_emit.py         # emit standalone + combined
python3 step6_drone.py        # import + tag the 80 drone components
python3 step5_blocklist.py    # recompute blocklist
```

Raw scrape lives at `data/robocraze_products.json` (gitignored, 24 MB,
regenerable with `scrape_robocraze.py`).

`merge/migrate_drone_category.py` is a one-off migration for data that already
existed; `step6_drone.py` now writes the same category, so a rebuild gives the
same result and the migration is not needed again.