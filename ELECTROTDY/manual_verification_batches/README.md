# ELECTRODY — 1,200 Essential Components Verification Project

## 🎯 Overview
This folder contains the **top 1,200 most essential and commonly used electronics and robotics components** curated from the Electrody catalog, cleanly distributed into **6 verification batches of 200 components each** for a 6-person sprint.

---

## 📁 File Structure
```
manual_verification_batches/
├── top_1200_essential_components.csv     # Master Spreadsheet CSV (Ready to open in Google Sheets)
├── top_1200_essential_components.json    # Master JSON with all 1,200 components
├── top_800_essential_components.json     # Backward-compatible master file (expanded to 1,200)
├── google_apps_script.js                 # Complete Google Apps Script code for Live Sync
├── batch_01_person_01.json               # Items #1 to #200    (Person 1)
├── batch_02_person_02.json               # Items #201 to #400  (Person 2)
├── batch_03_person_03.json               # Items #401 to #600  (Person 3)
├── batch_04_person_04.json               # Items #601 to #800  (Person 4)
├── batch_05_person_05.json               # Items #801 to #1000 (Person 5)
├── batch_06_person_06.json               # Items #1001 to #1200(Person 6)
├── team_htmls/                           # 6 Self-Contained Visual Stations
│   ├── team_01_person_01.html            # Station for Person 1 (Items #1–#200)
│   ├── team_02_person_02.html            # Station for Person 2 (Items #201–#400)
│   ├── team_03_person_03.html            # Station for Person 3 (Items #401–#600)
│   ├── team_04_person_04.html            # Station for Person 4 (Items #601–#800)
│   ├── team_05_person_05.html            # Station for Person 5 (Items #801–#1000)
│   └── team_06_person_06.html            # Station for Person 6 (Items #1001–#1200)
├── merge_verified_batches.py             # Script to merge verified JSONs back to catalog
└── verify_with_ai.py                     # AI assistant script for automated checks
```

---

## ⚡ How the 6 Reviewers Work (Fast & Visual)

Each of the 6 HTML stations in `team_htmls/` is **completely self-contained** (zero server / zero CORS needed):
1. Send each reviewer their assigned file (e.g. `team_01_person_01.html`).
2. Double-click the `.html` file to open in **Chrome, Edge, Safari, or Firefox**.
3. For each component card:
   - **Good Photo?** &rarr; Click **✓ Approve**.
   - **Generic / Shared / Placeholder?** &rarr; Click **🖼 Google Img** or **🛒 Shop**, right-click the genuine photo &rarr; *Copy image address* &rarr; paste into the URL box &rarr; Click **🔗 Apply URL & Approve**.
   - **Bad / Missing?** &rarr; Click **⚑ Flag Bad**.
4. Review progress is automatically cached in browser `localStorage`, so refreshing the page never loses work.
5. Export results anytime via **📑 Export CSV** or **⬇ Export JSON**.

---

## 📊 How to Link All 6 HTMLs to a Shared Google Sheet

You can connect the 6 stations to a single live Google Sheet in 3 minutes:

### Step 1: Create Your Google Sheet
1. Open [Google Sheets](https://sheets.new) and create a new spreadsheet named **"ELECTRODY 1200 Components Verification"**.
2. *(Optional)* Click **File &rarr; Import &rarr; Upload** and select `top_1200_essential_components.csv` to pre-populate all 1,200 rows!

### Step 2: Add the Google Apps Script Web App
1. In your Google Sheet, click **Extensions &rarr; Apps Script**.
2. Replace any existing text with the contents of [`google_apps_script.js`](google_apps_script.js).
3. Click **Deploy &rarr; New deployment**.
4. Click the gear icon next to "Select type" &rarr; select **Web app**.
5. Set:
   - **Description**: `Electrody Verifier Sync`
   - **Execute as**: `Me`
   - **Who has access**: `Anyone`
6. Click **Deploy** &rarr; Authorize access &rarr; Copy the **Web App URL** (e.g., `https://script.google.com/macros/s/AKfy.../exec`).

### Step 3: Connect in the HTML Stations
1. In any of the 6 HTML station files, click the **📊 Google Sheet** button in the header.
2. Paste your Web App URL and click **Save URL**.
3. Turn ON **⚡ Live Sync: Auto-update Google Sheet on every Approve / Flag**.
4. That's it! Every click on **✓ Approve**, **⚑ Flag Bad**, or **🔗 Apply URL** immediately updates the row in Google Sheets in real-time.
5. You can also click **🚀 Sync Entire Batch Now** anytime to push all items at once.

---

## 🔄 Merging Results Back into Production Catalog
Once the 6 people have finished verification:
```bash
python3 manual_verification_batches/merge_verified_batches.py
```
This updates `data/unified_catalog.json` and `data/catalog_data.js` immediately.
