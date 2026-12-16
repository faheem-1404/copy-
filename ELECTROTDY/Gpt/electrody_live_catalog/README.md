# ELECTRODY Live Component Catalog

Google Sheets is the single source of truth. Apps Script is the backend. The HTML is a live reviewer frontend based on the existing Team 06 UI.

## Files
- Code.gs — backend, database operations, import/export and review logging.
- Index.html — live catalog UI based on the Team HTML UI.
- Import.html — imports JSON exported by the old Team HTML files.
- appsscript.json — Apps Script manifest.

## Spreadsheet
ID: 155mjM_8lyOqwEkfwY1KlKIW6LvO621VfMFdwuGwylZg

## Setup
1. Open the Sheet.
2. Extensions → Apps Script.
3. Replace Code.gs with Code.gs from this folder.
4. Add HTML file `Index` and paste Index.html.
5. Add HTML file `Import` and paste Import.html.
6. Save.
7. Run `setupSystem()` once and authorize.
8. Deploy → New deployment → Web app.
9. Execute as yourself.
10. Give access to the intended reviewers.

## Live catalog URLs
After deployment use:
- WEB_APP_URL?catalog=CAT01
- WEB_APP_URL?catalog=CAT02
- WEB_APP_URL?catalog=CAT03
- WEB_APP_URL?catalog=CAT04
- WEB_APP_URL?catalog=CAT05

## Import
Import.html accepts JSON exported by the old Team HTML. It maps the old `id` into `legacy_id` and creates a permanent `ELEC-xxxxxx` component_id for new records. Existing IDs are not overwritten.

## Edit flow
HTML → google.script.run → Apps Script → Components sheet → Review_Log → HTML reload.

Image updates preserve `original_image_url`, update `image_url` and `verified_image_url`, mark the image verified, and create review-log entries.

Do not use row numbers as component IDs.
