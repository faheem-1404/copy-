/**
 * ELECTRODY — Google Sheets Verification Sync Web App
 * Paste this into Google Sheets: Extensions > Apps Script
 * Deploy: Deploy > New Deployment > Web app > Execute as: Me > Who has access: Anyone
 */
function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.tryLock(15000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getActiveSheet();
    var data = JSON.parse(e.postData.contents);
    var items = Array.isArray(data) ? data : (data.items || [data]);
    
    // Auto-create bold headers if sheet is empty
    if (sheet.getLastRow() === 0) {
      sheet.appendRow([
        "Global ID", "Batch", "Local ID", "Component ID", "Name",
        "Category", "Price (INR)", "Source", "Original Image",
        "Verified Image", "Status", "Is Generic", "Duplicate Count",
        "Reviewer Notes", "Last Updated"
      ]);
      sheet.getRange(1, 1, 1, 15)
        .setFontWeight("bold")
        .setBackground("#0f172a")
        .setFontColor("#f8fafc");
      sheet.setFrozenRows(1);
    }
    
    // Index existing rows by Global ID (Column 1)
    var lastRow = sheet.getLastRow();
    var idMap = {};
    if (lastRow > 1) {
      var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (var r = 0; r < ids.length; r++) {
        idMap[String(ids[r][0])] = r + 2;
      }
    }
    
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var gidx = String(it.global_index || it.gidx || "");
      var row = idMap[gidx];
      var rowData = [
        it.global_index || it.gidx || "",
        it.batch || "",
        it.local_index || it.lidx || "",
        it.id || "",
        it.name || "",
        it.category || "",
        it.price || 0,
        it.source || "",
        it.original_image || it.image || "",
        it.verified_image || it.fixed_image || it.image || "",
        it.status || "pending",
        it.is_generic ? "YES" : "NO",
        it.dup_count || 1,
        it.reviewer_notes || "",
        new Date().toISOString()
      ];
      
      if (row) {
        sheet.getRange(row, 1, 1, rowData.length).setValues([rowData]);
      } else {
        sheet.appendRow(rowData);
        idMap[gidx] = sheet.getLastRow();
      }
    }
    
    return ContentService.createTextOutput(JSON.stringify({ status: "success", count: items.length }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", error: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  return ContentService.createTextOutput(JSON.stringify({ status: "ok", app: "ELECTRODY Verifier Sync" }))
    .setMimeType(ContentService.MimeType.JSON);
}
