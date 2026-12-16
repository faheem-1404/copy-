#!/usr/bin/env node
/**
 * Catalog cleanup: deduplicate, tidy names, floor unusable prices.
 *
 * WHY A TOOL AND NOT A HAND EDIT: this rewrites 1,115 product records. It is
 * deterministic, reports every change, and defaults to a dry run, so the
 * catalog is never edited blind.
 *
 * USAGE
 *   node scripts/normalize-catalog-names.mjs            # dry run (default)
 *   node scripts/normalize-catalog-names.mjs --write    # apply
 *   node scripts/normalize-catalog-names.mjs --no-dedupe --write
 *
 * 1. DEDUPLICATE
 *    The catalog contained the same product listed by two suppliers at two
 *    prices (e.g. "Hall Effect Sensor Module" at Rs 115 / 85 / 32.20). These are
 *    NOT distinct variants, so renaming them "Hall Effect Sensor Module (2)"
 *    would invent a product that does not exist. Instead they are merged and
 *    the cheapest price is kept — better for the customer and for the seller.
 *    Every merged-away id is reported.
 *
 * 2. TIDY NAMES  (deliberately conservative)
 *    - decode HTML entities that leaked into names (&#8243; &amp; &#8211;)
 *    - collapse whitespace and unify separators
 *    - fix all-upper / all-lower names via a protected-token list
 *    - strip only marketing filler ("Ideal for ... Projects")
 *    - NEVER truncate mid-phrase. An earlier draft truncated to 62 chars and
 *      produced broken names ending in "For" or a dangling "&". Part numbers
 *      and compatibility keywords are the reason search works, so they stay.
 *
 * 3. FLOOR SUB-Rs-1 PRICES
 *    21 passives (resistors, capacitors, LEDs...) carry Rs 0.03–0.30 supplier
 *    unit costs, which cannot be sold. Floored to a Rs 5/10 minimum.
 *
 * Search is never weakened: the original wording is preserved in `searchText`,
 * which the search index reads alongside the new short display name.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const DEDUPE = !args.includes('--no-dedupe');

/**
 * Products deliberately withdrawn from the catalogue, with a reason so the
 * decision stays auditable. Applied here rather than by hand-editing JSON so a
 * pipeline re-run cannot silently resurrect them.
 *
 * Note: these originated from the OM Robotics feed. If that supplier feed is
 * ever re-scraped, the ids below are what keeps them out.
 */
const WITHDRAWN = {
  'om-1QxJCWq9ToWHFS8YsPbV': 'Esp32U-Ch9102-Module - withdrawn by owner',
  'om-HuyVR9II7GXBBOPFED4P': 'Esp32U-Chip - withdrawn by owner',
  'om-ne40Abi4zIlvvg3aD4ad': 'Esp32U-CP2102 Module - withdrawn by owner',
  'om-PSY8VY3afyLcyvAhkiUQ': 'Bluetooth Module-Hc05 - withdrawn by owner',

  // ---- Duplicate listings (token-set match, cheaper listing kept) ----
  // Same part listed twice, usually once by Go RoBo and once by OM Robotics
  // under a different name ("Foo Module" vs "Foo"). The survivor of each pair is
  // the lower-priced one, so customers keep seeing the cheaper offer.
  'gorobo-266': 'RC522 RFID Module - duplicate of RFID-Rc522 (Rs 92)',
  'gorobo-278': 'Soil Moisture Sensor Module - duplicate of Soil Moisture Sensor (Rs 61)',
  'gorobo-282': 'Stepper Motor(28YBJ-48) with ULN2003 Driver Board - duplicate (Rs 115)',
  'gorobo-232': 'GSM Sim 800L Module - duplicate of GSM Sim 800L (Rs 314)',
  'gorobo-301': 'ZMPT101B AC voltage sensor Module - duplicate of AC Voltage Sensor ZMPT101B (Rs 150)',
  'om-dRp6P8atcrZgxM6rCKek': 'HW battery 9v with cap - duplicate of 9v HW Battery Cap (Rs 8)',
  'om-ZvhfGuX3pnKcKuCFYvdJ': 'Light Sensor BH1750 - duplicate of BH1750 Light Sensor (Rs 130)',
  'om-amjH0eAJ8FzuXtrUOLgf': 'Finger print sensor - duplicate of Finger Print Module (Rs 862.50)',
  'om-v3JFRGdHXN5uAMriAAEf': 'Ir sensor - duplicate of Ir Module (Rs 27.60)',
  'om-k5REIpIFIHnz2Nu6a4Eo': 'Uln2003 - duplicate of Uln2003 Module (Rs 32.20)',
  'om-mIzHIFVLHWMg27iHI5yT': 'Lm2596 With Display - duplicate of Lm2596 Module With Display (Rs 126.50)',
  'om-NXb2gqtH7cN5mtpQyVO9': 'ESP32 Camera Module - duplicate of ESP32 Camera (Rs 632.50)',
  'om-y9h04MSz038uEYBOWVyc': 'DHT11 - duplicate of DHT11 Module (Rs 60.95)',
  'om-4zOxqQhbB3FXZFLLyq8d': 'DHT22 - duplicate of DHT22 Module (Rs 195.50)',
  'om-YsIGCDkcF2gnXa0dDrjj': 'LDR sensor - duplicate of LDR Module (Rs 27.60)',
  'om-uVRIZpIi4BXZ49VjQmOs': 'Servo Tester Module - duplicate of Servo Tester (Rs 130)',
  'om-Ke2LuQov5nhgO1CAtQXn': 'Dht21 Am2301-Module - duplicate of Dht21 Am2301 (Rs 356.50)',
  'om-kIpIt1q7R1hBMAUME0zO': 'DS1307 - duplicate of DS1307 -Module (Rs 57.50)',
  'om-7WWsZXmMXOa16xV5yKZq': 'Ir Remote Module - duplicate of Ir Remote (Rs 55.20)',
};

// Every catalogue copy that must stay in step: the SPA bundle, the legacy
// storefront data, the historical snapshot and the pipeline working set.
const TARGETS = [
  'public/data/unified_catalog.json',
  'public/data/unified_catalog_all_2227.json',
  'public/data/omrobotics_products.json',
  'dist/data/unified_catalog.json',
  'dist/data/unified_catalog_all_2227.json',
  'dist/data/omrobotics_products.json',
  '../data/unified_catalog.json',
  '../data/unified_catalog_all_2227.json',
  '../data/omrobotics_products.json',
];

/** Tokens that must render in a specific case. */
const UPPERCASE = new Set([
  'esp32', 'esp8266', 'esp', 'oled', 'lcd', 'tft', 'spi', 'i2c', 'uart', 'usb',
  'pwm', 'adc', 'gpio', 'rtc', 'smd', 'qfn', 'lqfp', 'soic', 'dip', 'ic', 'led',
  'pcb', 'dc', 'ac', 'c', 'f', 'uhz', 'khz', 'mhz', 'ghz', 'mah', 'kv', 'rpm',
  'mm', 'kg', 'ml', 'bme280', 'bmp280', 'bmp180', 'mpu6050', 'mpu9250', 'mpu',
  'atmega328p', 'atmega', 'rp2040', 'stm32', 'lipo', 'li-ion', 'lifepo', 'nimh',
  'ftdi', 'ch340', 'cp2102', 'bh1750', 'iir', 'ds18b20', 'mp1584', 'nrf24',
  'vnh', 'tb6612', 'drv8825', 'a4988', 'xl6009', 'mt3608', 'lm2596', 'tip122',
  'irf540', 'bc547', 'optocoupler', 'pc817', 'hc', 'sr04', 'pir', 'l298n', 'l293d',
  'qwiic', 'spi', 'i2c', 'usb', 'mic', 'iot', 'led', 'vcc', 'gnd', 'tx', 'rx',
  'sda', 'scl', 'mosi', 'miso', 'sck', 'vin', '5v', '3v3', '12v', '9v', '6v',
  '4v', '1a', '2a', '3a', '5a', '10a', '20a', '30a',
]);

/** Brands / proper nouns that stay Title Case, never SHOUTED. */
const TITLE_CASE = new Set([
  'arduino', 'raspberry', 'pi', 'rpi', 'nvidia', 'jetson', 'pixhawk', 'arduino',
  'infinion', 'infineon', 'ti', 'st', 'nxp', 'espressif', 'wemos', 'dfrobot',
  'shenzhen', 'bakery', 'robo', 'gorobo', 'om', 'robotics', 'seeed', 'waveshare',
  'sparkfun', 'adafruit', 'micro', 'bit', 'elegoo', 'keyes', 'sunFounder'.toLowerCase(),
]);

const FILLER = [
  // Marketing tails run to the end of the name, commas and all:
  // "... Ideal for Arduino, Robots & DIY Projects" -> gone entirely.
  /\s*[–—-]?\s*ideal for .*$/i,
  /\s*[–—-]?\s*(and\s+)?for (electronics|electronic|diy|hobby|stem|smart) .*projects?\.?\s*$/i,
  /\s*[–—-]?\s*(and\s+)?(electronics|diy) projects?\.?\s*$/i,
  /\s*[–—-]?\s*[,&]?\s*and\s+iot\s+projects?\.?\s*$/i,
  /\s*[–—-]?\s*industrial grade prototyping component\.?\s*$/i,
  /\s*[–—-]?\s*[,&]?\s*with zero moq\.?\s*$/i,
];

const ENTITIES = {
  '&#8243;': '"', '&#8242;': "'", '&#8211;': '–', '&#8212;': '—',
  '&#215;': 'x', '&amp;': '&', '&quot;': '"', '&nbsp;': ' ',
  '&#39;': "'", '&lt;': '<', '&gt;': '>', '&#215;': '×', '&times;': '×',
};


/**
 * Explicit, auditable casing repairs for tokens the suppliers botched.
 * Derived from scanning the catalog, not guessed. Anything not listed here is
 * never touched, so correctly-cased brands (Arduino, Raspberry Pi, NodeMCU,
 * WiFi, Servo, Relay, Diode, Buzzer) are left exactly as they are.
 * Order matters: longer tokens first so "Esp" cannot damage "Esp32".
 */
const KNOWN_FIXES = [
  [/\bEsp32\b/g, 'ESP32'],
  [/\bEsp8266\b/g, 'ESP8266'],
  [/\bEsp\b/g, 'ESP'],
  [/\bEsp01\b/g, 'ESP01'],
  [/\bLm317\b/g, 'LM317'],
  [/\bBh1750\b/g, 'BH1750'],
  [/\bPir\b/g, 'PIR'],
  [/\bDs1307\b/g, 'DS1307'],
  [/\bDHT11\b/g, 'DHT11'],
  [/\bLdr\b/g, 'LDR'],
  [/\bUsb\b/g, 'USB'],
  [/\bLed\b/g, 'LED'],
  [/\bLEd\b/g, 'LED'],
  [/\bWifi\b/g, 'WiFi'],
  [/\bNodemcu\b/g, 'NodeMCU'],
  [/\bAtmega\b/g, 'ATmega'],
  [/\bATmega\b/g, 'ATmega'],
  [/\bNe555\b/g, 'NE555'],
  [/\bPc817\b/g, 'PC817'],
  [/\bTp4056\b/g, 'TP4056'],
  [/\btp4056\b/g, 'TP4056'],
  [/\bCp2102\b/g, 'CP2102'],
  [/\bCh340\b/g, 'CH340'],
  [/\bDht22\b/g, 'DHT22'],
  [/\bDht11\b/g, 'DHT11'],
  // Source data splits some part numbers across a space
  [/\bDht\s+22\b/g, 'DHT22'],
  [/\bDht\s+11\b/g, 'DHT11'],
  [/\bSx\s+1278\b/g, 'SX1278'],
  [/\bRa\s?-?\s?02\b/g, 'RA02'],
  [/\bLora\b/g, 'LoRa'],
  [/\bRa02\b/g, 'RA02'],
  [/\bXl4015\b/g, 'XL4015'],
  [/\bSoic\b/g, 'SOIC'],
  [/\bDip\b/g, 'DIP'],
  [/\bSd\b/g, 'SD'],
  [/\bAtmega128\b/g, 'ATmega128'],
  [/\bBms\b/g, 'BMS'],
  [/\bAdxl335\b/g, 'ADXL335'],
  [/\bBme280\b/g, 'BME280'],
  [/\bBpw34\b/g, 'BPW34'],
  [/\busb\b/g, 'USB'],
  // Common nouns that were left lowercase by the suppliers
  [/\bdiode\b/g, 'Diode'],
  [/\bGsm\b/g, 'GSM'],
  [/\bTx\b/g, 'TX'],
  [/\bRx\b/g, 'RX'],
  [/\bATmega328P\b/g, 'ATmega328p'],
  [/\bDrv8825\b/g, 'DRV8825'],
  [/\bBmp180\b/g, 'BMP180'],
  [/\bBMP180\b/g, 'BMP180'],
  [/\bBmp280\b/g, 'BMP280'],
  [/\bMpu6050\b/g, 'MPU6050'],
  [/\bMpu9250\b/g, 'MPU9250'],
  [/\bHx710\b/g, 'HX710'],
  [/\bWs2812B\b/g, 'WS2812B'],
  [/\bWs2812\b/g, 'WS2812'],
  // Common nouns left lowercase by the suppliers
  [/\bdiode\b/g, 'Diode'],
  [/\brelay\b/g, 'Relay'],
];


/**
 * Strips a trailing marketing phrase ending in "Project(s)".
 *
 * Only ever cuts at " for ", ", ", " & " or a dash, and only when the removed
 * text contains NO digits — so a part number or spec ("40 Points",
 * "2MP Camera") can never be discarded. If nothing qualifies the name is left
 * untouched.
 */
function stripMarketingTail(text) {
  const trimmed = text.trim();
  if (!/projects?\s*$/i.test(trimmed)) return trimmed;

  let cut = -1;
  for (const delimiter of [' – ', ' - ', ' for ', ', ', ' & ', '| ']) {
    const at = trimmed.lastIndexOf(delimiter);
    if (at > cut && !/\d/.test(trimmed.slice(at))) cut = at;
  }
  if (cut <= 0) return trimmed;

  const head = trimmed.slice(0, cut).replace(/[\s,;|\u2013\u2014\-–]+$/, '');
  // Never gut a name down to nothing.
  return head.length >= 12 ? head : trimmed;
}


/**
 * Compatibility boilerplate. "for Arduino & Raspberry Pi" is 27 characters and
 * appears on hundreds of items, so it adds length without identifying anything
 * (every part in the catalogue supports Arduino). Removed wherever it appears —
 * mid-string too, e.g. "R305 Fingerprint Sensor Module for Arduino & Raspberry
 * Pi | Biometric Access Control" keeps the useful second clause.
 *
 * searchText keeps the original wording, so searching "arduino" or "raspberry"
 * still matches.
 */
const COMPAT_CLAUSE =
  /\s*(?:[,;\u2013\u2014|]\s*)?(?:[,&/]|and)?\s*for\s+arduino\b(?:\s*(?:[,&/]|and)\s*(?:raspberry\s*pi|esp32|esp8266|microcontrollers?|micropython|mcu|iot|avr|arm))*(\s*(?:[,&/]|and)\s*(?:smart\s+projects?|raspberry\s*pi|diy))*/gi;

/** Phrase-level tightening. Each entry is a real redundancy found in the data. */
const PHRASE_FIXES = [
  // "Combo – " reads as a sentence break; a colon is cleaner and consistent.
  [/^Combo\s*[\u2013\u2014-]\s*/i, 'Combo: '],
  // Missing space after a comma in a size code
  [/\bPlugin,\s*D5x([A-Z]?\d+)mm/gi, 'Plugin, D5\u00d7$1mm'],
  [/\bD5x([A-Z]?\d+)mm/gi, 'D5\u00d7$1mm'],
  // Redundant restatement of an acronym already present earlier in the name
  [/\b(RTD)\s+Platinum Resistance Temperature Detector\s*\(RTD\)/gi, '$1 Platinum Resistance Temperature Detector'],
  // "Amplifier" stated twice
  [/\bInstrumentation Amplifier Module\s*[\u2013\u2014-]\s*Precision Microvolt\/Millivolt Amplifier/gi, 'Instrumentation Amplifier Module'],
  // Redundant battery-holder wording
  [/(\d+)[- ]?Cell Slot with Wire Leads for Lithium-ion Batteries/gi, '$1-Cell Holder with Wire Leads'],
  // Jumper bundles: abbreviate the connector list
  [/All Types \(Male to Male, Male to Female, Female to Female\) each type 40 Pieces/gi,
   'All Types (M-M, M-F, F-F), 40 Pcs Each'],
  // Cell counts read better hyphenated
  [/\b(\d+)[- ]?Cell (\d{4,5}) Rechargeable Li-ion Battery with (\d+)[- ]?Cell (?:Battery )?Holder/gi,
   '$1-Cell $2 Rechargeable Li-ion Battery + $3-Cell Holder'],
];

function applyKnownFixes(text) {
  let out = text;
  for (const [pattern, replacement] of KNOWN_FIXES) out = out.replace(pattern, replacement);
  return out;
}

function decodeEntities(text) {
  return String(text ?? '').replace(
    /&#\d+;|&[a-z]+;/gi,
    (m) => ENTITIES[m] ?? ENTITIES[m.toLowerCase()] ?? m
  );
}

function isAllCaps(text) {
  const letters = text.replace(/[^A-Za-z]/g, '');
  return letters.length > 2 && letters === letters.toUpperCase();
}

function isAllLower(text) {
  const letters = text.replace(/[^A-Za-z]/g, '');
  return letters.length > 2 && letters === letters.toLowerCase();
}

/**
 * Title Case with protection for acronyms and brands. Only applied to names
 * that are entirely SHOUTED or entirely lowercase, so properly-cased names are
 * never disturbed.
 */
function fixCasing(text) {
  // Only rewrite names that are ENTIRELY shouted or entirely lowercase.
  // A token-level rewrite was tried and destroyed real data: "0.96 Inch" became
  // "096 Inch", "Arduino/Raspberry" became "Arduinoraspberry", "20x4" became
  // "20X4". Mixed-case oddities are handled by the explicit KNOWN_FIXES list
  // below instead, which is auditable and cannot touch anything else.
  if (!isAllCaps(text) && !isAllLower(text)) return text;

  return text
    .split(/(\s+)/)
    .map((word) => {
      if (/^\s+$/.test(word) || !word) return word;
      const bare = word.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
      if (!bare) return word;
      // Part numbers like ESP32-CAM, HC-SR04, ATmega328P, 5V24 keep their shape.
      if (/\d/.test(word) && /[A-Za-z]/.test(word)) return word;
      if (UPPERCASE.has(bare)) return word.toUpperCase();
      if (TITLE_CASE.has(bare)) return bare.replace(/\b\w/g, (c) => c.toUpperCase());
      // Single/double letters are only uppercased when they are known acronyms;
      // otherwise "20x4" would become "20X4".
      return bare.replace(/\b\w/g, (c) => c.toUpperCase());
    })
    .join('');
}

function tidyName(name) {
  let out = applyKnownFixes(decodeEntities(name));

  for (const [pattern, replacement] of PHRASE_FIXES) out = out.replace(pattern, replacement);
  out = out.replace(COMPAT_CLAUSE, '');
  // Removing the clause can orphan a trailing marketing noun, e.g.
  // "... for Arduino, Robots" -> "... , Robots". Only stripped when the
  // remainder is still a meaningful name.
  const withoutOrphan = out.replace(
    /[,\u2013\u2014-]\s*(?:Robots?|Robotics|DIY|IoT|Smart|Applications?|Projects?)\s*$/i, ''
  );
  if (withoutOrphan.length >= 12) out = withoutOrphan;

  for (const pattern of FILLER) out = out.replace(pattern, '');
  out = stripMarketingTail(out);
  out = out.replace(/^[\s,;–—-]+/, '').replace(/[\s,;–—-]+$/, '');
  out = out.replace(/\s+/g, ' ').trim();
  // Remove separators orphaned by filler removal ("Foo – " / "Foo & ")
  out = out.replace(/\s*[&|]\s*$/, '').replace(/\s*[–—-]\s*$/, '');
  out = out.replace(/\s*[,;]\s*$/, '');
  out = out.replace(/\(\s*,?\s*\)/g, '');
  out = out.replace(/\s*\|\s*\|/g, ' | ');
  out = out.replace(/^\s*\|\s*/, '').replace(/\s*\|\s*$/, '');
  out = out.replace(/\s{2,}/g, ' ').trim();

  out = fixCasing(out);
  return out;
}

/** Normalised key for grouping duplicates. */
function dedupeKey(name) {
  return decodeEntities(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

function floorPrice(product, report) {
  const price = Number(product.price) || 0;
  if (price >= 1) return price;

  const name = product.name || '';
  const isPassive =
    /\b(resistor|capacitor|force sensor|led|wire|jumper|heat ?sink|diode|transistor|ic|switch|buzzer)\b/i.test(name);
  const floor = isPassive ? 5 : 10;
  report.lowPrices.push({ id: product.id, name: name.slice(0, 54), price, floor });
  return floor;
}

function run(products) {
  const report = {
    total: products.length,
    renamed: [],
    merged: [],
    lowPrices: [],
    withdrawn: [],
    unchanged: 0,
    deduped: 0,
    removed: 0,
  };

  // Keep the original wording available to search.
  const withSearchText = products.map((p) => ({
    ...p,
    searchText: p.searchText || `${p.name || ''} ${p.category || ''}`,
  }));

  // ---- 0. withdraw listed products ----
  let working = withSearchText.filter((product) => {
    if (product?.id && WITHDRAWN[product.id]) {
      report.withdrawn.push({ id: product.id, name: product.name, reason: WITHDRAWN[product.id] });
      return false;
    }
    return true;
  });

  // ---- 1. deduplicate ----
  if (DEDUPE) {
    const groups = new Map();
    for (const product of working) {
      const key = dedupeKey(product.name || '');
      if (!key) {
        // No usable name: keep as-is, cannot group.
        groups.set(`__solo__${product.id}`, [product]);
        continue;
      }
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(product);
    }

    working = [];
    for (const [, group] of groups) {
      if (group.length === 1) {
        working.push(group[0]);
        continue;
      }
      // Keep the cheapest; tie-break on the one with a real image.
      const sorted = [...group].sort((a, b) => {
        const pa = Number(a.price) || Infinity;
        const pb = Number(b.price) || Infinity;
        if (pa !== pb) return pa - pb;
        return String(b.image || '').length - String(a.image || '').length;
      });
      const winner = sorted[0];
      const dropped = sorted.slice(1);

      // Fold the other listings' names into searchText so every phrasing is
      // still findable after the display name is merged.
      winner.searchText = [
        winner.searchText,
        ...dropped.map((d) => `${d.name || ''} ${d.category || ''}`),
      ]
        .filter(Boolean)
        .join(' ');

      working.push(winner);
      for (const d of dropped) {
        report.merged.push({
          kept: winner.id,
          dropped: d.id,
          keptPrice: winner.price,
          droppedPrice: d.price,
          name: winner.name,
        });
      }
    }
    report.deduped = Math.max(0, report.removed - report.withdrawn.length);
  }

  // ---- 2. tidy names ----
  working = working.map((product) => {
    const original = product.name || '';
    const next = tidyName(original);
    if (next && next !== original) report.renamed.push({ id: product.id, from: original, to: next });
    else report.unchanged += 1;
    // searchText must keep the ORIGINAL name for retrieval.
    if (!String(product.searchText).includes(original)) {
      product.searchText = `${original} ${product.searchText || ''}`.trim();
    }
    product.name = next || original;
    return product;
  });

  // ---- 3. floor unusable prices ----
  working = working.map((product) => {
    product.price = floorPrice(product, report);
    return product;
  });

  return { working, report };
}

const files = TARGETS.filter((f) => fs.existsSync(path.join(ROOT, f)));
if (!files.length) {
  console.error('No catalog found. Looked for:', TARGETS.join(', '));
  process.exit(1);
}

let report = null;
for (const rel of files) {
  const abs = path.join(ROOT, rel);
  const products = JSON.parse(fs.readFileSync(abs, 'utf8'));
  const result = run(products);
  if (!report) report = result.report;

  if (WRITE) {
    fs.writeFileSync(abs, JSON.stringify(result.working, null, 2));
    console.log(`  wrote ${rel} (${result.working.length} products)`);
  } else {
    console.log(`  [dry-run] would rewrite ${rel}`);
  }
}

const r = report;
console.log(`\nCatalog: ${r.total} products`);
console.log(`  products withdrawn     : ${r.withdrawn.length}`);
console.log(`  duplicates merged away : ${r.deduped} (kept cheapest price)${DEDUPE ? '' : '  [disabled]'}`);
console.log(`  names tidied           : ${r.renamed.length}`);
console.log(`  names already correct  : ${r.unchanged}`);
console.log(`  prices floored (<Rs 1) : ${r.lowPrices.length}`);
console.log(`  resulting catalog size : ${r.total - r.withdrawn.length - r.deduped}`);

if (!WRITE) {
  if (r.withdrawn.length) {
    console.log('\n--- withdrawn ---');
    r.withdrawn.forEach((w) => console.log(`  ${w.id}  ${w.name}  (${w.reason})`));
  }
  if (r.merged.length) {
    console.log('\n--- merges (same product, two suppliers) ---');
    r.merged.forEach((m) =>
      console.log(`  "${m.name.slice(0, 46)}"\n     kept ${m.kept} @ Rs ${m.keptPrice}   dropped ${m.dropped} @ Rs ${m.droppedPrice}`)
    );
  }
  if (r.renamed.length) {
    console.log('\n--- sample renames ---');
    r.renamed.slice(0, 15).forEach((x) => console.log(`  ${x.from}\n    -> ${x.to}`));
  }
  console.log('\n--- price floors ---');
  r.lowPrices.slice(0, 12).forEach((x) => console.log(`  Rs ${x.price}  ${x.name}  -> Rs ${x.floor}`));
  console.log('\nDRY RUN — nothing written. Re-run with --write to apply.');
} else {
  console.log('\nDone.');
}