/*******************************************************
 * ELECTRODY LIVE COMPONENT CATALOG
 * Google Sheets = database
 * Apps Script = backend
 * HTML = live frontend
 *******************************************************/

const APP = {
  SPREADSHEET_ID: '155mjM_8lyOqwEkfwY1KlKIW6LvO621VfMFdwuGwylZg',
  SHEETS: {
    COMPONENTS: 'Components',
    REVIEW_LOG: 'Review_Log',
    CATALOGS: 'Catalogs',
    CONFIG: 'Config'
  },
  STATUSES: ['PENDING', 'VERIFIED', 'BAD_IMAGE', 'GENERIC_IMAGE', 'DUPLICATE_IMAGE'],
  CATALOGS: [
    ['CAT01', 'Core Electronics', 'Resistors, capacitors, diodes, transistors and core discrete parts', 'catalog01'],
    ['CAT02', 'Sensors & Modules', 'Sensors, breakout boards and useful electronic modules', 'catalog02'],
    ['CAT03', 'Motors & Robotics', 'Motors, drivers, servos, robotics and actuators', 'catalog03'],
    ['CAT04', 'Embedded & Communication', 'Microcontrollers, communication, interface and embedded parts', 'catalog04'],
    ['CAT05', 'Power & Prototyping', 'Power, batteries, connectors, breadboards and prototyping hardware', 'catalog05']
  ]
};

const COMPONENT_HEADERS = [
  'component_id','legacy_id','catalog_id','catalog_name','category','subcategory',
  'component_name','display_name','description','part_number','manufacturer','price','source',
  'original_image_url','image_url','verified_image_url','image_status','is_generic','duplicate_count',
  'verification_status','reviewer','review_notes','priority','active',
  'original_verification_status','original_is_generic','created_at','updated_at','last_updated_by'
];

const REVIEW_HEADERS = [
  'review_id','component_id','catalog_id','reviewer','action','field_changed',
  'old_value','new_value','comment','timestamp'
];

const CATALOG_HEADERS = [
  'catalog_id','catalog_name','description','html_route','active','component_count'
];

const CONFIG_HEADERS = ['key','value'];

function doGet(e) {
  if (e && e.parameter && e.parameter.page === 'import') {
    return HtmlService.createHtmlOutputFromFile('Import')
      .setTitle('ELECTRODY · Import Components');
  }
  const catalogId = e && e.parameter && e.parameter.catalog ? String(e.parameter.catalog).toUpperCase() : '';
  const t = HtmlService.createTemplateFromFile('Index');
  const info = getCatalogInfo(catalogId);
  t.catalogId = catalogId;
  t.catalogName = info ? info.catalog_name : 'All Catalogs';
  t.catalogDescription = info ? info.description : 'Live electronics component catalog';
  return t.evaluate()
    .setTitle('ELECTRODY · Live Component Catalog')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function doGetImport() {
  return HtmlService.createHtmlOutputFromFile('Import')
    .setTitle('ELECTRODY · Import Components');
}

function ss_() { return SpreadsheetApp.openById(APP.SPREADSHEET_ID); }
function sh_(name) { return ss_().getSheetByName(name); }

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('⚡ ELECTRODY')
    .addItem('Initialize / Repair System', 'setupSystem')
    .addItem('Update Catalog Counts', 'updateCatalogCounts')
    .addSeparator()
    .addItem('Open Import Page', 'showImportUrl')
    .addToUi();
}

function showImportUrl() {
  const url = ScriptApp.getService().getUrl();
  SpreadsheetApp.getUi().alert(url ? url + '?page=import' : 'Deploy the Apps Script as a Web App first.');
}

function setupSystem() {
  const ss = ss_();
  const wanted = Object.values(APP.SHEETS);
  const result = [];

  // If the workbook is truly blank, reuse Sheet1 as Components.
  const sheet1 = ss.getSheetByName('Sheet1');
  if (sheet1 && sheet1.getLastRow() === 0 && !ss.getSheetByName(APP.SHEETS.COMPONENTS)) {
    sheet1.setName(APP.SHEETS.COMPONENTS);
    result.push('Renamed empty Sheet1 to Components');
  }

  wanted.forEach(name => {
    if (!ss.getSheetByName(name)) {
      ss.insertSheet(name);
      result.push('Created ' + name);
    }
  });

  ensureHeaders_(sh_(APP.SHEETS.COMPONENTS), COMPONENT_HEADERS);
  ensureHeaders_(sh_(APP.SHEETS.REVIEW_LOG), REVIEW_HEADERS);
  ensureHeaders_(sh_(APP.SHEETS.CATALOGS), CATALOG_HEADERS);
  ensureHeaders_(sh_(APP.SHEETS.CONFIG), CONFIG_HEADERS);

  seedCatalogs_();
  seedConfig_();
  formatSheets_();

  return {success:true, message:'Setup complete', details:result};
}

function ensureHeaders_(sheet, headers) {
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1,1,1,headers.length).setValues([headers]);
    return;
  }
  const existing = sheet.getRange(1,1,1,Math.max(sheet.getLastColumn(), headers.length)).getValues()[0];
  headers.forEach((h,i) => { if (!existing[i]) sheet.getRange(1,i+1).setValue(h); });
}

function seedCatalogs_() {
  const s = sh_(APP.SHEETS.CATALOGS);
  if (s.getLastRow() > 1) return;
  s.getRange(2,1,APP.CATALOGS.length,6).setValues(APP.CATALOGS.map(x => [x[0],x[1],x[2],x[3],true,0]));
}

function seedConfig_() {
  const s = sh_(APP.SHEETS.CONFIG);
  if (s.getLastRow() > 1) return;
  s.getRange(2,1,5,2).setValues([
    ['SPREADSHEET_ID',APP.SPREADSHEET_ID],
    ['COMPONENTS_SHEET',APP.SHEETS.COMPONENTS],
    ['REVIEW_LOG_SHEET',APP.SHEETS.REVIEW_LOG],
    ['CATALOGS_SHEET',APP.SHEETS.CATALOGS],
    ['CONFIG_SHEET',APP.SHEETS.CONFIG]
  ]);
}

function formatSheets_() {
  Object.values(APP.SHEETS).forEach(name => {
    const s = sh_(name);
    s.setFrozenRows(1);
    if (s.getLastColumn()) s.getRange(1,1,1,s.getLastColumn()).setFontWeight('bold');
  });
}

function readObjects_(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(String);
  return values.slice(1).filter(r => r.some(v => v !== '')).map(r => {
    const o = {};
    headers.forEach((h,i) => o[h] = r[i] instanceof Date ? r[i].toISOString() : r[i]);
    return o;
  });
}

function getAllComponents() {
  return readObjects_(sh_(APP.SHEETS.COMPONENTS)).map(normalizeForFrontend_);
}

function getComponentsByCatalog(catalogId) {
  const all = getAllComponents();
  if (!catalogId) return addLocalIndex_(all);
  return addLocalIndex_(all.filter(x => String(x.catalog_id).toUpperCase() === String(catalogId).toUpperCase()));
}

function addLocalIndex_(items) {
  return items.map((x,i) => Object.assign({},x,{lidx:i+1}));
}

function normalizeForFrontend_(c) {
  const statusMap = {
    VERIFIED:'approved', BAD_IMAGE:'flagged', GENERIC_IMAGE:'flagged', DUPLICATE_IMAGE:'flagged', PENDING:'pending'
  };
  return {
    ...c,
    id: c.component_id,
    gidx: c.legacy_id || c.component_id,
    name: c.display_name || c.component_name || '',
    image: c.original_image_url || c.image_url || '',
    fixed_image: c.verified_image_url || c.image_url || c.original_image_url || '',
    status: statusMap[String(c.verification_status || 'PENDING').toUpperCase()] || 'pending',
    orig_status: statusMap[String(c.original_verification_status || 'PENDING').toUpperCase()] || 'pending',
    orig_gen: toBool_(c.original_is_generic),
    is_generic: toBool_(c.is_generic),
    dup_count: Number(c.duplicate_count || 1),
    price: Number(c.price || 0)
  };
}

function getComponent(componentId) {
  const all = getAllComponents();
  return all.find(x => String(x.component_id) === String(componentId)) || null;
}

function getCatalogInfo(catalogId) {
  const rows = readObjects_(sh_(APP.SHEETS.CATALOGS));
  return rows.find(x => String(x.catalog_id).toUpperCase() === String(catalogId || '').toUpperCase()) || null;
}

function getCatalogs() { return readObjects_(sh_(APP.SHEETS.CATALOGS)); }

function getDashboardStats(catalogId) {
  const c = catalogId ? getComponentsByCatalog(catalogId) : getAllComponents();
  return {
    total:c.length,
    approved:c.filter(x=>x.status==='approved').length,
    generic:c.filter(x=>x.is_generic && x.status!=='approved').length,
    duplicates:c.filter(x=>Number(x.dup_count)>1).length,
    flagged:c.filter(x=>x.status==='flagged').length,
    remaining:c.filter(x=>x.status!=='approved').length
  };
}

function updateImage(componentId, newUrl, reviewer) {
  newUrl = String(newUrl || '').trim();
  if (!/^https?:\/\//i.test(newUrl)) throw new Error('Image URL must begin with http:// or https://');
  return updateComponent(componentId, {
    image_url:newUrl,
    verified_image_url:newUrl,
    image_status:'VERIFIED',
    verification_status:'VERIFIED',
    is_generic:false
  }, reviewer, 'IMAGE_UPDATED');
}

function updateVerification(componentId, status, reviewer) {
  status = String(status || '').toUpperCase();
  if (!APP.STATUSES.includes(status)) throw new Error('Invalid verification status: '+status);
  const updates = {verification_status:status};
  if (status === 'VERIFIED') updates.is_generic = false;
  if (status === 'BAD_IMAGE') updates.image_status = 'BAD_IMAGE';
  return updateComponent(componentId, updates, reviewer, 'VERIFICATION_UPDATED');
}

function updateGeneric(componentId, value, reviewer) {
  return updateComponent(componentId, {is_generic:!!value}, reviewer, 'GENERIC_STATUS_UPDATED');
}

function updateComponent(componentId, updates, reviewer, actionName) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const s = sh_(APP.SHEETS.COMPONENTS);
    const values = s.getDataRange().getValues();
    const headers = values[0].map(String);
    const idCol = headers.indexOf('component_id');
    if (idCol < 0) throw new Error('component_id column is missing. Run setupSystem().');
    let row = -1;
    for (let i=1;i<values.length;i++) if (String(values[i][idCol]) === String(componentId)) { row=i+1; break; }
    if (row < 0) throw new Error('Component not found: '+componentId);

    const allowed = new Set([
      'catalog_id','catalog_name','category','subcategory','component_name','display_name','description',
      'part_number','manufacturer','price','source','image_url','verified_image_url','image_status',
      'is_generic','duplicate_count','verification_status','reviewer','review_notes','priority','active'
    ]);

    Object.keys(updates).forEach(k => { if (!allowed.has(k)) throw new Error('Field cannot be edited: '+k); });

    const now = new Date();
    const reviewerName = String(reviewer || 'Unknown').trim() || 'Unknown';
    const old = {};

    Object.keys(updates).forEach(field => {
      const col = headers.indexOf(field);
      if (col < 0) throw new Error('Missing field in Components sheet: '+field);
      old[field] = values[row-1][col];
      s.getRange(row,col+1).setValue(updates[field]);
    });

    setCell_(s,headers,row,'updated_at',now);
    setCell_(s,headers,row,'last_updated_by',reviewerName);
    setCell_(s,headers,row,'reviewer',reviewerName);

    Object.keys(updates).forEach(field => {
      addReviewLog_({
        component_id:componentId,
        catalog_id:getCell_(s,headers,row,'catalog_id'),
        reviewer:reviewerName,
        action:actionName || 'FIELD_UPDATED',
        field_changed:field,
        old_value:old[field],
        new_value:updates[field],
        comment:'',
        timestamp:now
      });
    });

    return {success:true, component:getComponent(componentId)};
  } finally { lock.releaseLock(); }
}

function autoFlagGeneric(catalogId, reviewer) {
  const items = getComponentsByCatalog(catalogId);
  let count = 0;
  items.forEach(x => {
    if (x.status !== 'approved' && x.is_generic) {
      updateComponent(x.component_id,{verification_status:'BAD_IMAGE',image_status:'GENERIC_IMAGE'},reviewer,'AUTO_FLAG_GENERIC');
      count++;
    }
  });
  return {success:true,count};
}

function resetCatalog(catalogId, reviewer) {
  const items = getComponentsByCatalog(catalogId);
  let count = 0;
  items.forEach(x => {
    updateComponent(x.component_id,{
      verification_status:String(x.original_verification_status || 'PENDING').toUpperCase(),
      is_generic:toBool_(x.original_is_generic),
      image_url:x.original_image_url || '',
      verified_image_url:'',
      image_status:'PENDING'
    },reviewer,'RESET_REVIEW');
    count++;
  });
  return {success:true,count};
}

function addReviewLog_(e) {
  sh_(APP.SHEETS.REVIEW_LOG).appendRow([
    'REV-'+Utilities.getUuid(),e.component_id,e.catalog_id,e.reviewer,e.action,e.field_changed,
    e.old_value,e.new_value,e.comment,e.timestamp
  ]);
}

function setCell_(sheet,headers,row,field,value) {
  const i=headers.indexOf(field); if(i>=0) sheet.getRange(row,i+1).setValue(value);
}
function getCell_(sheet,headers,row,field) {
  const i=headers.indexOf(field); return i>=0 ? sheet.getRange(row,i+1).getValue() : '';
}
function toBool_(v) { return v === true || String(v).toLowerCase() === 'true' || String(v) === '1'; }

function updateCatalogCounts() {
  const cs = sh_(APP.SHEETS.CATALOGS);
  const headers = cs.getRange(1,1,1,cs.getLastColumn()).getValues()[0];
  const idCol=headers.indexOf('catalog_id'), countCol=headers.indexOf('component_count');
  const comps=readObjects_(sh_(APP.SHEETS.COMPONENTS));
  const rows=cs.getDataRange().getValues();
  for(let i=1;i<rows.length;i++) {
    const id=rows[i][idCol];
    const n=comps.filter(c=>String(c.catalog_id)===String(id)).length;
    cs.getRange(i+1,countCol+1).setValue(n);
  }
  return true;
}

function generateComponentId_() {
  const comps=readObjects_(sh_(APP.SHEETS.COMPONENTS));
  let max=0;
  comps.forEach(c=>{
    const m=String(c.component_id||'').match(/^ELEC-(\d+)$/);
    if(m) max=Math.max(max,Number(m[1]));
  });
  return 'ELEC-'+String(max+1).padStart(6,'0');
}

function classifyCatalog_(name, category) {
  const s=(String(name)+' '+String(category)).toLowerCase();
  if(/motor|servo|stepper|robot|wheel|gear|driver|l298|l293|bts7960|actuator/.test(s)) return 'CAT03';
  if(/arduino|esp32|esp8266|raspberry|raspi|microcontroller|mcu|bluetooth|wifi|wi-fi|rf|gsm|gps|uart|rs232|rs485|can bus|i2c|spi|programmer|usb/.test(s)) return 'CAT04';
  if(/sensor|ultrasonic|imu|mpu6050|vl53|temperature|humidity|pressure|ir sensor|pir|gas|flame|ldr|turbidity|ph sensor|tds|accelerometer|gyroscope|joystick|relay module|display module/.test(s)) return 'CAT02';
  if(/battery|charger|tp4056|buck|boost|regulator|adapter|smps|power supply|connector|header|breadboard|protoboard|jumper|wire|terminal|fuse|holder|switch/.test(s)) return 'CAT05';
  return 'CAT01';
}

/**
 * Import JSON exported by the old Team HTML files.
 * Accepts either the old export format or an array of component objects.
 */
function importComponents(rows, defaultCatalogId, reviewer) {
  if (!Array.isArray(rows)) throw new Error('Import data must be an array.');
  if (!rows.length) return {success:true,imported:0,skipped:0,errors:[]};

  const s=sh_(APP.SHEETS.COMPONENTS);
  const headers=s.getRange(1,1,1,s.getLastColumn()).getValues()[0].map(String);
  const existing=readObjects_(s);
  const existingIds=new Set(existing.map(x=>String(x.component_id)));
  const now=new Date();
  const output=[];
  const errors=[];
  let skipped=0;

  rows.forEach((r,index)=>{
    try {
      const legacy=String(r.id || r.component_id || '').trim();
      let id=legacy;
      if (!id || existingIds.has(id)) id=generateComponentId_();
      while(existingIds.has(id)) id=generateComponentId_();
      existingIds.add(id);

      const name=String(r.name || r.component_name || r.display_name || '').trim();
      if(!name) throw new Error('Missing component name');

      const originalImage=String(r.original_image || r.image || r.original_image_url || '').trim();
      const verifiedImage=String(r.verified_image || r.fixed_image || r.verified_image_url || '').trim();
      const statusRaw=String(r.status || r.verification_status || 'pending').toLowerCase();
      const status=statusRaw==='approved' ? 'VERIFIED' : statusRaw==='flagged' ? 'BAD_IMAGE' : 'PENDING';
      const generic=toBool_(r.is_generic);
      const dup=Number(r.dup_count || r.duplicate_count || (r.is_duplicate ? 2 : 1));
      const catalogId=String(r.catalog_id || defaultCatalogId || classifyCatalog_(name,r.category));
      const catalogInfo=getCatalogInfo(catalogId) || {catalog_name:'Core Electronics'};

      const obj={
        component_id:id,
        legacy_id:legacy,
        catalog_id:catalogId,
        catalog_name:catalogInfo.catalog_name || catalogId,
        category:String(r.category || 'Electronic Components & Modules'),
        subcategory:String(r.subcategory || ''),
        component_name:name,
        display_name:String(r.display_name || name),
        description:String(r.description || ''),
        part_number:String(r.part_number || ''),
        manufacturer:String(r.manufacturer || ''),
        price:Number(r.price || 0),
        source:String(r.source || ''),
        original_image_url:originalImage,
        image_url:verifiedImage || originalImage,
        verified_image_url:verifiedImage,
        image_status:dup>1 ? 'DUPLICATE_IMAGE' : (generic ? 'GENERIC_IMAGE' : (verifiedImage ? 'VERIFIED' : 'PENDING')),
        is_generic:generic,
        duplicate_count:dup,
        verification_status:status,
        reviewer:String(reviewer || 'Importer'),
        review_notes:'Imported',
        priority:'NORMAL',
        active:true,
        original_verification_status:status,
        original_is_generic:generic,
        created_at:now,
        updated_at:now,
        last_updated_by:String(reviewer || 'Importer')
      };

      output.push(headers.map(h=>obj[h] === undefined ? '' : obj[h]));
    } catch(e) {
      errors.push({row:index+1,error:String(e.message || e)});
    }
  });

  if(output.length) s.getRange(s.getLastRow()+1,1,output.length,headers.length).setValues(output);
  updateCatalogCounts();
  return {success:true,imported:output.length,skipped,errors};
}

function exportCatalogJson(catalogId) {
  const data=getComponentsByCatalog(catalogId).map(x=>({
    component_id:x.component_id,
    legacy_id:x.legacy_id,
    catalog_id:x.catalog_id,
    catalog_name:x.catalog_name,
    category:x.category,
    subcategory:x.subcategory,
    name:x.name,
    price:x.price,
    source:x.source,
    original_image:x.original_image_url,
    verified_image:x.fixed_image,
    status:x.status,
    is_generic:x.is_generic,
    is_duplicate:Number(x.dup_count)>1,
    dup_count:x.dup_count
  }));
  return JSON.stringify(data,null,2);
}
