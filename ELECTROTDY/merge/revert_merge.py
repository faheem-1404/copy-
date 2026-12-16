"""Revert the Robocraze merge in one command.

    python3 merge/revert_merge.py          # dry run - shows what would change
    python3 merge/revert_merge.py --apply  # actually revert

What it restores:
  frontend/src/App.jsx                        fetch -> /data/unified_catalog.json
  frontend/src/components/Header.jsx          dynamic search placeholder -> "1,200+"
  frontend/src/components/CatalogToolbar.jsx  pre-drone category pills
  frontend/src/components/ProductCard.jsx     pre-drone category tag
  frontend/src/context/AuthContext.jsx        pre-isAdmin context
  frontend/src/utils/searchIndex.js           pre-merge matcher
  frontend/src/utils/specExtractor.js         pre-merge formatSku
  frontend/vite.config.js                    without the admin dev plugin

And removes, because they did not exist before the merge:
  frontend/src/components/AdminPanel.jsx     the Cleanup panel
  frontend/admin-controls/                   the whole admin setup:
      server/admin-auth.js          Firebase token verification
      server/vite-plugin-admin.js   the dev write endpoints
      ui/AdminPanel.jsx             the Cleanup panel
      ui/ProductEditor.jsx          the product editor
      ui/adminEmails.js             client-side allowlist check
      data/admin_emails.json        the allowlist
      data/blocklist.json           hidden items
      data/product_overrides.json   your saved product edits
  frontend/admin-auth.js                     server-side token verification
  frontend/vite-plugin-blocklist-admin.js    the dev write endpoint
  frontend/public/data/admin_emails.json     the allowlist

Restoring vite.config.js matters as much as restoring App.jsx: the config
registers the admin plugin, so without this the reverted app would still expose
an authenticated file-write endpoint.

Search and SKU behaviour both changed during the merge, so the revert has to
cover the utils too. Dropping only App/Header would leave the new ranking and
the hashed ETD-RC- SKUs behind and the UI would silently disagree with the
restored catalog fetch.

Files are NOT deleted by default, so the revert is reversible too.
Use --purge to also remove the merged/blocked data files.
"""

import shutil
import sys
from pathlib import Path

ROOT = Path("/Users/shawn/ELECTRODY")
BACKUP = ROOT / "backup_premerge_20261010_2227"

RESTORE = [
    (ROOT / "frontend/src/components/Header.jsx",
     BACKUP / "Header.jsx.orig"),
    (ROOT / "frontend/src/components/CatalogToolbar.jsx",
     BACKUP / "CatalogToolbar.jsx.orig"),
    (ROOT / "frontend/src/components/ProductCard.jsx",
     BACKUP / "ProductCard.jsx.orig"),
    (ROOT / "frontend/src/context/AuthContext.jsx",
     BACKUP / "AuthContext.jsx.orig"),
    (ROOT / "frontend/src/utils/searchIndex.js",
     BACKUP / "searchIndex.js.orig"),
    (ROOT / "frontend/src/utils/specExtractor.js",
     BACKUP / "specExtractor.js.orig"),
    (ROOT / "frontend/vite.config.js",
     BACKUP / "vite.config.js.orig"),
]

# Added during the merge, so a revert removes them rather than restoring them.
REMOVE = [
    # The whole admin-controls tree: server, UI and the source data files.
    ROOT / "frontend/admin-controls",
    # Served mirrors, which Vite would otherwise keep publishing.
    ROOT / "frontend/public/data/product_overrides.json",
    ROOT / "frontend/public/data/admin_emails.json",
]

APPJSX = ROOT / "frontend/src/App.jsx"
APP_BACKUP = BACKUP / "App.jsx.orig"

PURGE = [
    ROOT / "data/robocraze_catalog.json",
    ROOT / "data/unified_catalog_merged.json",
    ROOT / "frontend/public/data/robocraze_catalog.json",
    ROOT / "frontend/public/data/unified_catalog_merged.json",
    ROOT / "frontend/public/data/blocklist.json",
    ROOT / "merge_output/combined_catalog.json",
    ROOT / "frontend/public/data/combined_catalog.json",
]


def main():
    apply = "--apply" in sys.argv
    purge = "--purge" in sys.argv

    print("=" * 62)
    print("REVERT ROBOCRAZE MERGE")
    print("=" * 62)
    print(f"mode: {'APPLY' if apply else 'DRY RUN (add --apply to execute)'}\n")

    if not BACKUP.exists():
        sys.exit(f"ABORT: backup dir missing at {BACKUP}")

    # App.jsx
    if APP_BACKUP.exists():
        print(f"  restore  {APPJSX.relative_to(ROOT)}")
        if apply:
            shutil.copy2(APP_BACKUP, APPJSX)

    for target, backup in RESTORE:
        if backup.exists():
            print(f"  restore  {target.relative_to(ROOT)}")
            if apply:
                shutil.copy2(backup, target)

    for p in REMOVE:
        if p.exists():
            print(f"  {'delete ' if apply else 'remove '} {p.relative_to(ROOT)}"
                  f"{'' if apply else '  (on --apply)'}")
            if apply:
                p.unlink()

    for p in PURGE:
        if p.exists():
            size = p.stat().st_size / 1e6
            print(f"  {'delete ' if purge else 'keep   '} {p.relative_to(ROOT)}  ({size:.1f} MB)")
            if purge and apply:
                p.unlink()

    if not purge:
        print("\n  (merged files left on disk; rerun with --purge to delete them)")

    print("\n" + ("DONE - rebuild with: cd frontend && npm run build"
                  if apply else
                  "DRY RUN ONLY - nothing was changed. Rerun with --apply."))


if __name__ == "__main__":
    main()