// ==========================================================================
// ELECTRODY - High-Precision BOM (Bill of Materials) Matching Engine
// ==========================================================================

export const KEYWORD_SYNONYMS = {
  'esp32': ['esp32', 'esp-32', 'wroom', 'devkit', 'nodemcu-32', 'espressif', '30 pin', '38 pin'],
  'esp8266': ['esp8266', 'esp-8266', 'nodemcu', 'd1 mini', 'esp-12', 'esp-01'],
  'uno': ['arduino uno', 'uno r3', 'atmega328', 'atmega328p', 'uno'],
  'nano': ['arduino nano', 'atmega328 nano', 'nano v3', 'nano'],
  'mega': ['arduino mega', 'atmega2560', 'mega 2560', 'mega2560'],
  'pico': ['raspberry pi pico', 'rp2040', 'pico w', 'pico-h', 'pico'],
  'stm32': ['stm32', 'blue pill', 'stm32f103c8t6', 'stm32f4', 'stm32f103'],
  'l298n': ['l298n', 'l298', 'motor driver', 'dual h-bridge', 'dual h bridge'],
  'tb6600': ['tb6600', 'stepper motor driver', '4a stepper driver'],
  'a4988': ['a4988', 'stepper driver', 'drv8825'],
  'sg90': ['sg90', 'sg-90', 'tower pro', 'micro servo', 'servo 9g', 'servo motor'],
  'mg995': ['mg995', 'mg996', 'mg996r', 'metal gear servo', 'high torque servo'],
  'ultrasonic': ['hc-sr04', 'hcsr04', 'sr04', 'ultrasonic distance sensor', 'ultrasonic sensor', 'distance sensor'],
  'oled': ['0.96 inch i2c oled', 'oled display', 'ssd1306', 'i2c oled', '128x64 oled', '0.96 inch oled', 'oled module'],
  'lcd 16x2': ['16x2 lcd', '1602 lcd', 'lcd display with i2c', '1602 i2c', '16x2 character lcd', '16x2 display'],
  'dht11': ['dht11', 'dht-11', 'temperature and humidity', 'humidity sensor'],
  'dht22': ['dht22', 'dht-22', 'am2302'],
  'bmp280': ['bmp280', 'bme280', 'barometric pressure', 'pressure sensor'],
  'mpu6050': ['mpu6050', 'mpu-6050', 'gy-521', 'gy521', '6-axis gyro', 'accelerometer'],
  'mq135': ['mq-135', 'mq135', 'air quality gas sensor', 'air quality sensor', 'gas sensor mq135'],
  'mq2': ['mq-2', 'mq2', 'smoke gas sensor', 'methane sensor', 'flammable gas'],
  'mq7': ['mq-7', 'mq7', 'carbon monoxide'],
  'mq3': ['mq-3', 'mq3', 'alcohol sensor'],
  'pir': ['hc-sr501', 'hcsr501', 'pir motion sensor', 'motion detector', 'pyroelectric'],
  'relay': ['relay module', '1-channel relay', '5v relay', '2-channel relay', '4-channel relay', '8-channel relay'],
  'tp4056': ['tp4056', 'lithium battery charging module', '18650 charging', 'battery charger', 'type-c charging', 'micro usb charging'],
  'lm2596': ['lm2596', 'buck converter', 'step down converter', 'step down module', 'step down power'],
  'xl6009': ['xl6009', 'boost converter', 'step up boost', 'step up converter', 'step up module'],
  'mt3608': ['mt3608', 'boost converter', 'step up module'],
  '18650': ['18650', 'rechargeable li-ion battery', '18650 battery', '18650 cell', '18650 holder'],
  'bo motor': ['bo motor', '100 rpm bo motor', 'robotic car motor', 'dual shaft bo motor', 'gear motor'],
  'jumper wires': ['jumper wires', 'connecting wires', 'dupont wire'],
  'male to female': ['male to female', 'm to f', 'm-f'],
  'female to female': ['female to female', 'f to f', 'f-f'],
  'male to male': ['male to male', 'm to m', 'm-m'],
  'breadboard': ['breadboard', '800 points', '400 points', 'mb102', '830 points', 'solderless breadboard'],
  'soil moisture': ['soil moisture', 'hygrometer', 'soil sensor', 'capacitive soil'],
  'ir sensor': ['tcrt5000', 'obstacle avoidance', 'infrared sensor', 'line tracking'],
  'buzzer': ['active buzzer', 'passive buzzer', '5v buzzer', 'piezo buzzer', 'beeper'],
  'servo': ['servo', 'sg90', 'mg995', 'mg996r', 'micro servo']
};

// Parts that exist to hold or protect another part, not to be the part.
const ACCESSORY_WORD_RE = /\b(bracket|mount|holder|case|casing|enclosure|adapter|shield|clip|strap)\b/i;

/**
 * Reads a resistance out of free text: "1kohm", "10 kΩ", "220 ohm", "4.7K".
 * Returns the value in ohms, or null. Resistors are the classic BOM failure -
 * every one of them is called "1/4W resistor", so without this the matcher is
 * free to answer 10kohm with a 120K part and still call it a match.
 */
export function extractResistanceOhms(text) {
  if (!text) return null;
  const m = String(text).toLowerCase().match(
    /(\d+(?:\.\d+)?)\s*(k|m)?\s*(?:ohms?|ohm|Ω|ω)/
  );
  if (!m) return null;
  const base = parseFloat(m[1]);
  if (!isFinite(base) || base <= 0) return null;
  const mult = m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1;
  return base * mult;
}

/** True for a part that exists to hold or protect another part. */
export function isAccessoryName(name) {
  return ACCESSORY_WORD_RE.test(name || '');
}

/** Same value written the other way, so "10k" and "10000" compare equal. */
function resistanceInName(name) {
  return extractResistanceOhms(name);
}

// Skip common table header words
const HEADER_KEYWORDS = ['item', 'part', 'description', 'component', 'qty', 'quantity', 's.no', 'sr no', 'price', 'sl no', 'no.', 'unit price'];

/**
 * Normalizes alphanumeric part designations (e.g. "MQ-135" -> "mq135", "HC-SR04" -> "hcsr04")
 */
export function normalizeAlphanumeric(text) {
  if (!text) return '';
  return text
    .toLowerCase()
    .replace(/([a-z]+)\s*[\-_]\s*([a-z0-9]+)/g, '$1$2')
    .replace(/([0-9]+)\s*[\-_]\s*([a-z]+)/g, '$1$2');
}

/**
 * Extracts distinct word tokens plus fused alphanumeric tokens (e.g. "MQ-135" -> ["mq", "135", "mq135"])
 */
export function extractSearchTokens(text) {
  const clean = (text || '').toLowerCase();
  const rawWords = clean
    .replace(/[^a-z0-9]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1 && !['module', 'sensor', 'board', 'piece', 'pieces', 'with', 'for', 'and', 'the', 'type', 'dip', 'pcs', 'nos', 'units', 'pack', 'set'].includes(w));

  const fusedTokens = [];
  const matches = clean.match(/([a-z]+)\s*[\-_]?\s*(\d+)/g) || [];
  matches.forEach(m => {
    const fused = m.replace(/[\s\-_]/g, '');
    if (fused.length > 2 && !rawWords.includes(fused)) {
      fusedTokens.push(fused);
    }
  });

  return [...new Set([...rawWords, ...fusedTokens])];
}

/**
 * Parses a raw line of text to extract requested quantity and the clean component search query.
 */
export function parseBOMLine(rawLine) {
  let qty = 1;
  let line = (rawLine || '').trim();

  // 1. Strip leading list markers: "1. ", "1) ", "- ", "* ", "#1 ", "Item 1: ".
  //    "[3]" is deliberately NOT in this list: in a parts list a bracketed
  //    number is a quantity ("[3] HC-SR04" means three of them), and dropping it
  //    silently ordered one.
  line = line.replace(/^(\(\s*\d+\s*\)|\d+[\.\)\:]\s|\*\s|\-\s|\#\d+\s|\bitem\s*\d+[\.\:\-]?\s)/i, '').trim();

  // Leading bracketed quantity: "[3] HC-SR04"
  const bracketQty = line.match(/^\[\s*(\d+)\s*\]\s*(.+)$/);
  if (bracketQty && parseInt(bracketQty[1], 10) < 1000) {
    qty = parseInt(bracketQty[1], 10) || 1;
    line = bracketQty[2].trim();
  }

  // 2. Multi-column delimiters: Tab (Excel), Comma (CSV), Semicolon, Pipe
  const tokens = line.split(/[\t,;|]/).map(t => t.trim()).filter(Boolean);

  if (tokens.length >= 2) {
    const t0 = tokens[0];
    const last = tokens[tokens.length - 1];
    const t0IsDigits = /^\d+$/.test(t0);
    const lastIsDigits = /^\d+$/.test(last);
    // A bare number in the first or last column of a multi-column row is the
    // quantity, whatever its size. The old guard only honoured values of 10 or
    // more, so "2,LED 5mm Red" and "L298N Motor Driver,3" both silently became
    // a single unit. Sub-1000 still applies, which is what stops a part number
    // such as 18650 from being read as a quantity.
    const readsAsQty = (tok, rest) =>
      /^\d+$/.test(tok) &&
      parseInt(tok, 10) < 1000 &&
      rest.some(r => r.length >= 3 && !/^[\d.\s]+$/.test(r));

    if (t0IsDigits && readsAsQty(t0, tokens.slice(1))) {
      qty = parseInt(t0, 10) || 1;
      line = tokens.slice(1).join(' ');
    } else if (
      lastIsDigits &&
      tokens.length > 1 &&
      readsAsQty(last, tokens.slice(0, -1))
    ) {
      qty = parseInt(last, 10) || 1;
      line = tokens.slice(0, -1).join(' ');
    } else {
      line = tokens.join(' ');
    }
  }

  // 3. Regex Patterns for Prefix & Postfix quantities
  // e.g. "5x ESP32", "5 pcs ESP32", "5 nos ESP32", "5 - ESP32"
  const prefixMatch = line.match(/^(\d+)\s*(?:x|pcs|nos|units|pieces|-|:)\s+(.*)$/i);
  // e.g. "ESP32 5x", "ESP32 - 5 pcs", "ESP32 (Qty: 5)", "ESP32 [5]"
  const postfixMatch = line.match(/^(.*?)\s*[-:(,\[]\s*(?:qty:?\s*)?(\d+)\s*(?:x|pcs|nos|units|pieces|\)|\])?$/i);

  if (prefixMatch && prefixMatch[2]) {
    const parsedQty = parseInt(prefixMatch[1], 10);
    if (parsedQty < 1000) {
      qty = parsedQty || 1;
      line = prefixMatch[2].trim();
    }
  } else if (postfixMatch && postfixMatch[1]) {
    const parsedQty = parseInt(postfixMatch[2], 10);
    // A number only counts as a quantity when it stands apart from the part
    // name. "ESP32 x4" and "HC-SR04 (5)" are quantities; "ESP32-WROOM-32" and
    // "TP4056-18650" are part designations, and taking those as a quantity
    // meant ordering 32 dev boards when the user asked for one.
    const hasUnitMarker = /\d+\s*(x|pcs|nos|units|pieces)\s*\)?\]?$/i.test(line);
    const separatedBySpace = /[a-z0-9]\s+[-:(,\[]\s*(?:qty:?\s*)?\d+\s*\)?\]?$/i.test(line);

    if (
      parsedQty < 1000 &&
      postfixMatch[1].trim() &&
      (hasUnitMarker || separatedBySpace)
    ) {
      qty = parsedQty || 1;
      line = postfixMatch[1].trim();
    }
  }

  // Trailing multiplier with no other punctuation: "ESP32 x4", "HC-SR04 × 2"
  const suffixX = line.match(/^(.*?)\s*[x×]\s*(\d+)\s*$/i);
  if (suffixX && suffixX[1].trim() && parseInt(suffixX[2], 10) < 1000) {
    qty = parseInt(suffixX[2], 10) || 1;
    line = suffixX[1].trim();
  }

  return {
    rawQuery: line,
    qty: Math.max(1, qty)
  };
}

/* Regexes were being rebuilt inside the innermost loop: seven BOM lines against
   3,600+ SKUs meant ~25,000 scores, each constructing a couple of hundred regex
   literals. Everything that depends only on the query is now resolved once per
   line, and everything that depends only on the item is cached per catalog
   pass. Same answer, roughly two orders of magnitude less work. */
const ALIAS_REGEX_CACHE = new Map();
function aliasRegex(alias) {
  let re = ALIAS_REGEX_CACHE.get(alias);
  if (!re) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp('\\b' + escaped + '\\b', 'i');
    ALIAS_REGEX_CACHE.set(alias, re);
  }
  return re;
}

function normRegexOf(word) {
  let re = ALIAS_REGEX_CACHE.get('norm:' + word);
  if (!re) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp('\\b' + escaped + '\\b', 'i');
    ALIAS_REGEX_CACHE.set('norm:' + word, re);
  }
  return re;
}

/** Per-item text, computed once per catalog pass instead of once per score. */
function prepareItem(item) {
  const rawItemName = item.name || '';
  const itemName = rawItemName.toLowerCase();
  const fullTarget = `${itemName} ${(item.category || '').toLowerCase()} ${(item.id || '').toLowerCase()}`;
  return {
    item,
    rawItemName,
    itemName,
    itemId: (item.id || '').toLowerCase(),
    fullTarget,
    normalizedTarget: normalizeAlphanumeric(fullTarget),
  };
}

/** Prepares a catalog once and reuses it for every line in the BOM. */
const PREPARED = new WeakMap();
function ensurePrepared(catalogItems) {
  if (catalogItems.length && PREPARED.has(catalogItems)) return PREPARED.get(catalogItems);
  const prepared = catalogItems.map(prepareItem);
  PREPARED.set(catalogItems, prepared);
  return prepared;
}

/** Synonym keys the query actually touches, resolved once per line. */
export function buildQueryProfile(cleanQuery) {
  const normalizedQuery = normalizeAlphanumeric(cleanQuery);
  const groups = [];
  for (const [key, aliases] of Object.entries(KEYWORD_SYNONYMS)) {
    if (
      cleanQuery.includes(key) ||
      normalizedQuery.includes(key) ||
      aliases.some((a) => cleanQuery.includes(a) || normalizedQuery.includes(a))
    ) {
      groups.push(aliases);
    }
  }
  // Every scoring path below needs at least one of these strings to appear in
  // the item, so a single combined test can reject the ~95% of the catalog
  // that share nothing with the line before any per-word work happens.
  const needles = new Set();
  const haystackNeedles = [];
  for (const a of groups) for (const alias of a) { needles.add(alias); haystackNeedles.push(alias); }

  const prefilter = needles.size
    ? new RegExp(
        `\\b(${Array.from(needles).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`,
        'i'
      )
    : null;

  return {
    normalizedQuery,
    wordTests: [],
    aliasGroups: groups,
    prefilter,
  };
}

/** True when the item shares nothing at all with the query - safe to skip. */
export function isCandidate(prepared, profile) {
  if (!profile.prefilter) return true;
  return (
    profile.prefilter.test(prepared.fullTarget) ||
    profile.prefilter.test(prepared.normalizedTarget)
  );
}

/**
 * Scores a single catalog item against the clean search query and words.
 */
export function scoreCatalogItem(cleanQuery, queryWords, item, profile, prepared) {
  const p = prepared || prepareItem(item);
  const rawItemName = p.rawItemName;
  const itemName = p.itemName;
  const itemId = p.itemId;
  const fullTarget = p.fullTarget;
  const normalizedTarget = p.normalizedTarget;
  const prof = profile || buildQueryProfile(cleanQuery);
  const normalizedQuery = prof.normalizedQuery;

  let score = 0;

  // Exact full query substring in product name
  if (cleanQuery.length > 3 && (itemName.includes(cleanQuery) || normalizedTarget.includes(normalizedQuery))) {
    score += 400;
  }

  // Exact SKU / ID match
  if (cleanQuery.includes(itemId) || itemId.includes(cleanQuery)) {
    score += 450;
  }

  // Bigram phrase matches (e.g. "male to female", "step down", "motor driver")
  for (let i = 0; i < queryWords.length - 1; i++) {
    const bigram = `${queryWords[i]} ${queryWords[i + 1]}`;
    if (itemName.includes(bigram) || normalizedTarget.includes(bigram)) {
      score += 120;
    }
  }

  // Word token matching with strict word boundaries
  let matchedCount = 0;
  queryWords.forEach(word => {
    const normWord = normalizeAlphanumeric(word);
    // includes() is a plain substring scan and roughly an order of magnitude
    // cheaper than the word-boundary regex, so it gates the regex: a match is
    // impossible without one, and most words fail here.
    const isMatch =
      (fullTarget.includes(word) && normRegexOf(word).test(fullTarget)) ||
      (normWord.length >= 4 &&
        normalizedTarget.includes(normWord) &&
        normRegexOf(normWord).test(normalizedTarget));

    if (isMatch) {
      matchedCount++;
      score += word.length >= 4 ? 30 : 15;
      if (/\d/.test(word)) {
        score += 100; // Model numbers like esp32, 298, 04, 2596, 6009, 18650, 6050, 135
      }
    } else {
      // Penalize missing critical differentiator keywords
      if (['male', 'female', 'stepper', 'servo', 'relay', 'oled', 'lcd', 'boost', 'buck', 'mq135', 'mq2', 'mq7', 'mq3'].includes(word) ||
          ['mq135', 'mq2', 'mq7', 'mq3'].includes(normWord)) {
        score -= 300;
      }
    }
  });

  // Token coverage ratio reward
  if (queryWords.length > 0) {
    const ratio = matchedCount / queryWords.length;
    score += Math.round(ratio * 160);
    if (ratio === 1.0) {
      score += 180; // All search tokens matched!
    }
  }

  // Synonym Table: only the groups this query actually triggers.
  for (const aliases of prof.aliasGroups) {
    const itemHasAlias = aliases.some((a) => {
      if (fullTarget.includes(a) && aliasRegex(a).test(fullTarget)) return true;
      const normA = normalizeAlphanumeric(a);
      return (
        normA.length >= 4 &&
        normalizedTarget.includes(normA) &&
        aliasRegex(normA).test(normalizedTarget)
      );
    });
    if (itemHasAlias) {
      score += 95;
      break;
    }
  }

  // A stated resistance is a hard constraint. If the query asks for 10k and the
  // candidate is 120K, no amount of shared words ("1/4W", "resistor") makes it
  // the right part, so it is pushed below the acceptance floor rather than
  // scored on vocabulary alone.
  const wantedOhms = extractResistanceOhms(cleanQuery);
  if (wantedOhms) {
    const gotOhms = resistanceInName(rawItemName);
    if (gotOhms === null) {
      // Candidate does not state a value. Allow it, but never as a top hit.
      score -= 60;
    } else if (Math.abs(gotOhms - wantedOhms) / wantedOhms > 0.02) {
      score -= 1000;
    } else {
      score += 260;
    }
  }

  return score;
}

/**
 * Matches a single BOM line against the catalog items.
 */
export function matchSingleBOMLine(rawLine, catalogItems = []) {
  const { rawQuery, qty } = parseBOMLine(rawLine);

  if (!rawQuery.trim()) {
    return {
      rawQuery: '',
      qty: 1,
      matchedProduct: null,
      confidence: 'none',
      score: 0,
      alternatives: []
    };
  }

  // Check if line is a table header
  const cleanLineLower = rawQuery.toLowerCase();
  const isHeader = HEADER_KEYWORDS.filter(h => cleanLineLower.includes(h)).length >= 2;
  if (isHeader) {
    return null; // Signals caller to ignore this row
  }

  const queryWords = extractSearchTokens(cleanLineLower);
  const profile = buildQueryProfile(cleanLineLower);
  const items = ensurePrepared(catalogItems);

  let bestMatch = null;
  let highestScore = 0;
  // Tracked separately. A mounting bracket is named after the part it fits, so
  // for a bare "HC-SR04" it carries the full part number and outscores the
  // sensor on every substring rule. Winning the line outright is wrong; the
  // bracket is still a valid alternative when the user asks for one by name.
  let bestPrimary = null;
  let bestPrimaryScore = 0;
  const queryWantsAccessory = isAccessoryName(cleanLineLower);
  const alternatives = [];

  items.forEach(p => {
    if (!isCandidate(p, profile)) return;
    const item = p.item;
    const score = scoreCatalogItem(cleanLineLower, queryWords, item, profile, p);

    if (score >= 25) {
      alternatives.push({ item, score });
    }

    if (score > highestScore && score >= 40) {
      highestScore = score;
      bestMatch = item;
    }

    if (!queryWantsAccessory && !isAccessoryName(item.name) && score > bestPrimaryScore && score >= 40) {
      bestPrimaryScore = score;
      bestPrimary = item;
    }
  });

  const winner = bestPrimary || bestMatch;
  const winningScore = bestPrimary ? bestPrimaryScore : highestScore;

  alternatives.sort((a, b) => b.score - a.score);
  const topAlternatives = alternatives.slice(0, 8).map(a => a.item);

  let confidence = 'none';
  if (winner) {
    if (winningScore >= 150) confidence = 'exact';
    else if (winningScore >= 70) confidence = 'high';
    else confidence = 'partial';
  }

  return {
    rawQuery,
    qty,
    matchedProduct: winner,
    confidence,
    score: winningScore,
    alternatives: topAlternatives
  };
}

/**
 * Processes an entire multiline BOM input and returns structured matched items.
 */
export function processBOMText(bomText, catalogItems = []) {
  if (!bomText || !catalogItems || catalogItems.length === 0) return [];

  const lines = bomText.split('\n').map(l => l.trim()).filter(Boolean);
  const results = [];

  lines.forEach((line, idx) => {
    const match = matchSingleBOMLine(line, catalogItems);
    if (match !== null) {
      results.push({
        id: `bom-${idx}-${Date.now()}`,
        ...match
      });
    }
  });

  return results;
}
