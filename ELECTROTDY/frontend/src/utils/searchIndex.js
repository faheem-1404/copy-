/**
 * Single source of truth for catalog search.
 *
 * Previously Header (autocomplete) and App (grid) each had their own copy of
 * the matcher with *different* normalisation — Header stripped hyphens, App did
 * not — so the dropdown and the results grid could disagree about whether a
 * query matched.
 *
 * Ranking is tiered and deliberately diversified. A flat relevance sort let
 * prefix matches saturate every slot, so typing from the middle of a word
 * returned nothing at all: "relay" had 7 prefix vs 19 infix matches, and the
 * 7-item dropdown showed only the prefix ones. Each tier now gets guaranteed
 * slots so infix/word-boundary hits are always represented.
 *
 * Tier order (strongest first):
 *   0 exact     - name or SKU equals the query
 *   1 prefix    - name starts with the query
 *   2 word      - query starts a word inside the name/SKU ("sr04" in "HC-SR04")
 *   3 infix     - query appears anywhere, incl. category / MPN / interfaces
 */

import { extractSpecs, formatSku } from './specExtractor';

/** Lowercase and flatten separators so "hc-sr04" === "HC SR04" === "hc_sr04". */
export function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[-_/.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function searchTerms(query) {
  const q = normalizeText(query);
  return q ? q.split(' ').filter(Boolean) : [];
}

// Pre-computed per product. extractSpecs() parses the name on every call, and
// App used to invoke it for all 1,115 products on *every keystroke*.
const indexCache = new Map();

function buildEntry(product) {
  const specs = extractSpecs(product);
  const name = normalizeText(product.name);
  const sku = normalizeText(formatSku(product.id));
  const id = normalizeText(product.id);
  const category = normalizeText(product.category);
  const description = normalizeText(product.description);
  // Original/merged wording preserved by the catalog normaliser. Keeps old
  // verbose phrasing searchable after names are shortened, and keeps the
  // alternate listings of a merged duplicate findable.
  const legacy = normalizeText(product.searchText);

  return {
    product,
    name,
    sku,
    id,
    category,
    description,
    legacy,
    // MPN + bus/interfaces, so "i2c" or "328p" find parts that only mention it
    // in the technical spec rather than the title.
    tech: normalizeText([specs.mpn, ...(specs.interfaces || [])].join(' ')),
    // Everything the matcher can look at, in one string. Lets the pre-filter
    // reject a product with a couple of `includes()` calls before any of the
    // scoring regexes run.
    haystack: [name, sku, id, category, description, legacy,
               normalizeText([specs.mpn, ...(specs.interfaces || [])].join(' '))]
      .join(' \u0001 '),
  };
}

function entryFor(product) {
  const key = product?.id ?? product?.name;
  const cached = indexCache.get(key);
  if (cached) return cached;
  const entry = buildEntry(product);
  indexCache.set(key, entry);
  return entry;
}

/** Clears the memoised index. Call if the catalog is swapped at runtime. */
export function clearSearchIndex() {
  indexCache.clear();
}


/**
 * Common user typos in electronics and robotics components.
 * Automatically maps common misspellings or phonetic spellings to standard catalog terms.
 */
const COMMON_TYPOS = {
  arduno: 'arduino',
  aduino: 'arduino',
  ardunio: 'arduino',
  audrino: 'arduino',
  resister: 'resistor',
  resisters: 'resistor',
  capaciter: 'capacitor',
  capaciters: 'capacitor',
  capasitor: 'capacitor',
  motar: 'motor',
  motars: 'motor',
  moters: 'motor',
  senser: 'sensor',
  sensers: 'sensor',
  blutooth: 'bluetooth',
  bluetoth: 'bluetooth',
  raspbery: 'raspberry',
  rasberry: 'raspberry',
  soldring: 'soldering',
  solder: 'soldering',
  conector: 'connector',
  conectors: 'connector',
  breadbord: 'breadboard',
  breadbords: 'breadboard',
  transister: 'transistor',
  transisters: 'transistor',
  diod: 'diode',
  diods: 'diode',
  ultrasonik: 'ultrasonic',
  buzer: 'buzzer',
  buzers: 'buzzer',
  servomotor: 'servo',
  servos: 'servo',
  batry: 'battery',
  battry: 'battery',
  batery: 'battery',
  batteries: 'battery',
  relays: 'relay',
  potentiomtr: 'potentiometer',
  potentiometre: 'potentiometer',
  oleds: 'oled',
  displays: 'display',
  nodemcu: 'nodemcu',
  stlink: 'st-link',
};

/**
 * Query synonyms. Typing "rpi" must find "Raspberry Pi", and "sr04" must find
 * "HC-SR04". Without this, a perfectly reasonable abbreviation returns nothing.
 * Keys are a matched term; values are extra terms that should also count as a
 * hit for it.
 */
const SYNONYMS = {
  rpi: ['raspberry', 'raspberrypi'],
  gpio: ['expansion', 'devkit'],
  expansion: ['gpio'],
  devkit: ['development board', 'dev kit', 'devkit v1', 'devkit'],
  raspberry: ['rpi'],
  arduino: ['uno', 'nano', 'mega', 'microcontroller', 'development board'],
  uno: ['arduino uno', 'uno r3', 'uno r4'],
  nano: ['arduino nano', 'nano v3'],
  mega: ['arduino mega', 'mega 2560'],
  esp32: ['esp 32', 'esp-32', 'esp-wroom-32', 'devkit'],
  esp8266: ['esp 8266', 'esp-8266', 'nodemcu'],
  bluetooth: ['ble', 'hc05', 'hc-05', 'hc06'],
  sensor: ['sensors', 'module', 'detector'],
  resistor: ['resistors', 'ohm', '1/4w'],
  capacitor: ['capacitors', 'electrolytic', 'ceramic'],
  diode: ['diodes', 'rectifier', '1n4007', 'zener'],
  ultrasonic: ['sr04', 'distance'],
  distance: ['ultrasonic', 'sr04'],
  sr04: ['ultrasonic'],
  gyro: ['mpu6050', 'accelerometer'],
  accelerometer: ['mpu6050', 'gyro'],
  imu: ['mpu6050'],
  motion: ['pir'],
  pir: ['motion'],
  mic: ['microphone'],
  microphone: ['mic'],
  speaker: ['audio'],
  temp: ['temperature'],
  temperature: ['temp'],
  humidity: ['dht11', 'dht22'],
  display: ['oled', 'lcd', 'tft'],
  oled: ['display'],
  lcd: ['display'],
  battery: ['18650', 'lipo', 'li ion'],
  lipo: ['battery', 'li ion'],
  wire: ['jumper', 'dupont'],
  jumper: ['wire', 'dupont'],
  dupont: ['jumper', 'wire'],
  breadboard: ['bread board', 'solderless'],
  stepper: ['stepper motor', 'driver'],
  motor: ['motor'],
  servo: ['sg90', 'mg995', 'towerpro'],
  sg90: ['servo'],
  mg995: ['servo'],
  relay: ['relay'],
  potentiometer: ['pot', 'trimmer'],
  pot: ['potentiometer'],
  buzzer: ['buzzer'],
  fan: ['cooling fan'],
  charger: ['charging', 'tp4056'],
  charging: ['charger', 'tp4056'],
  transistor: ['bc547', '2n2222'],
  dc: ['direct current'],
  adapter: ['adaptor', 'smps'],
  adaptor: ['adapter', 'smps'],
  devkitc: ['dev kit c', 'devkitc'],
};

/**
 * A query term containing a digit is a part code, not a category word.
 */
const CODE_LIKE = /\d/;

/**
 * Short terms only count at a word boundary.
 *
 * Without this, plain substring matching produced obviously wrong results:
 * "mic" matched "Micro:Bit" (and never found a single microphone module),
 * "led" matched "QLED", and "tx" matched "VTX". Three-letter queries are far
 * too ambiguous to be allowed to match inside an unrelated word.
 *
 * Longer terms are exempt, because typing part-way through a word is normal
 * and useful: "ultraso" must still reach "ultrasonic", "servo" must reach
 * "servomotor". The rule is therefore about *length*, not position.
 */
const MIN_MIDWORD_LEN = 5;

function matchesTerm(text, term) {
  if (!term) return false;
  if (text.includes(term) && term.length >= MIN_MIDWORD_LEN) return true;
  let from = 0;
  for (;;) {
    const at = text.indexOf(term, from);
    if (at === -1) return false;
    const before = at === 0 ? '' : text[at - 1];
    const after = at + term.length >= text.length ? '' : text[at + term.length];
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true;
    from = at + 1;
  }
}

/**
 * Prefix match that respects the same short-term rule: "mic" must not match
 * "micro:bit", but "led" must still match "led 5mm" and "tx" must match
 * "tx rx module".
 */
function startsWithWord(text, term) {
  if (!term || !text.startsWith(term)) return false;
  if (term.length >= MIN_MIDWORD_LEN) return true;
  const after = term.length >= text.length ? '' : text[term.length];
  return !/[a-z0-9]/.test(after);
}

/** Extra terms implied by a query term (including auto-corrected typos). */
function variantsFor(term) {
  const corrected = COMMON_TYPOS[term] || term;
  const extra = SYNONYMS[corrected] || SYNONYMS[term];
  if (!extra) {
    return corrected !== term ? [term, corrected] : [term];
  }
  return Array.from(new Set([term, corrected, ...extra]));
}

/**
 * Accessory nouns. "HC-SR04 Sensor Holder", "SR04 Case" and "HC-SR04 Mounting
 * Bracket" all match the query "sr04" through the synonym expansion, and were
 * outranking the actual sensor. A product whose ONLY reason for matching is one
 * of these nouns is demoted, never allowed to lead.
 */
const ACCESSORY_NOUNS = [
  'holder', 'case', 'cases', 'cover', 'bracket', 'mount', 'mounting', 'stand',
  'cable', 'cables', 'wire', 'wires', 'shield', 'shields', 'kit', 'kits',
  'adapter', 'coupler', 'connector', 'connectors', 'screw', 'screws', 'nut',
  'nuts', 'bag', 'box', 'strip', 'tape', 'label', 'probe', 'probes', 'clamp',
  'antenna', 'goggles', 'goggle', 'standoff', 'standoffs', 'spacer', 'spacers',
  'acrylic', 'heatsink', 'heat sink', 'enclosure', 'chassis'
];

/**
 * Pre-compiled once. This used to build a `new RegExp` for every noun and for
 * the component-noun test on *every call*, i.e. ~30 RegExp objects per product
 * per keystroke - over 100,000 object allocations for a single search across
 * the catalog. Compiling at module load makes it a plain `.test()` call.
 */
const ACCESSORY_NOUN_RX = ACCESSORY_NOUNS.map((n) => [n, new RegExp(`\\b${n}\\b`)]);
const COMPONENT_NOUN_RX = /\b(sensor|motor|servo|module|board|display|camera|relay|driver|led|ic|chip)\b/;

/**
 * A "development kit" is the product, not an accessory to one. Without this,
 * "Esp32 Dev kit V1" was demoted: "kit" is an accessory noun and the tail after
 * the model token contains no component noun, so the actual board sank to
 * tier 4.5 and ranked below unrelated products that merely mentioned ESP32 in
 * their description.
 */
const DEV_KIT_RX = /\b(dev|development|eval|evaluation)\s*-?\s*kit\b/;

/** True when the name reads as an accessory rather than the part itself. */
function isAccessoryOnly(entry) {
  if (DEV_KIT_RX.test(entry.name)) return false;
  const words = entry.name.split(' ').filter(Boolean);
  if (!words.length) return false;
  // Strip a leading model token ("hc-sr04", "mg995") before looking for nouns.
  const tail = words.slice(1).join(' ');
  const nouns = ACCESSORY_NOUN_RX.filter(([, rx]) => rx.test(tail));
  if (!nouns.length) return false;
  // If a real component noun is also present it is not accessory-only.
  return !COMPONENT_NOUN_RX.test(tail);
}

const TIER = { EXACT: 0, PREFIX: 1, WORD: 2, INFIX: 3 };
const TIER_COUNT = 4;

/** Full two tiers of demotion: ensures accessories never outrank actual components */
const ACCESSORY_PENALTY = 2.0;

/**
 * Well-known reference designs.
 *
 * Someone typing "esp32 devkit" means the Espressif reference board, not the
 * priciest board that happens to contain those words. Price-descending ordering
 * alone is wrong for this: it put an ₹1,573 ESP32-C6 variant and a ₹753 camera
 * board above the DevKit, which are not what anybody is looking for.
 *
 * Each entry is a specific model token rather than a category word, so a
 * product only qualifies when its own name carries the reference design's
 * actual part number. The bonus is large enough to outrank price within the
 * same tier, but it is still tier-gated: it promotes a genuine match, it cannot
 * drag an accessory or an unrelated description match to the top.
 *
 * This is deliberately curated. Adding a token is a judgement that a part is
 * the one people mean when they type its name - "esp32" or "sensor" would be
 * wrong and would swamp the ranking.
 */
const NOTABLE_MODELS = [
  // ESP32 / ESP8266 reference boards
  // `dev[\s-]?kit` rather than `devkit`: vendors write this both ways
  // ("DevKitC", "Dev kit V1"), and a space-separated name would otherwise fail
  // to match its own model number.
  { rx: /\besp32[\s-]?dev[\s-]?kit\s*v?\s*1\b/i, key: 'ESP32_DEVKIT_V1', label: 'ESP32 DevKit V1' },
  { rx: /\besp32[\s-]?dev[\s-]?kit\s*c\b/i, label: 'ESP32 DevKitC' },
  { rx: /\besp32[\s-]?dev[\s-]?kit\b/i, label: 'ESP32 DevKit' },
  { rx: /\besp[\s-]?wroom[\s-]?32\b/i, label: 'ESP-WROOM-32' },
  { rx: /\besp32[\s-]?cam\b/i, label: 'ESP32-CAM' },
  { rx: /\bnodemcu\b/i, label: 'NodeMCU' },
  { rx: /\bd1\s*mini\b/i, label: 'D1 mini' },
  // Arduino family. `not` keeps the bare model words from matching a different
  // product that happens to contain them: without it, "nano" led with a
  // Rs.45,999 Jetson Nano and "uno" with the Rs.6,745 UNO Q - neither of which
  // is what someone typing that word means.
  { rx: /\buno\s*r3\b/i, label: 'Arduino Uno R3' },
  { rx: /\buno\s*r4\b/i, label: 'Arduino Uno R4' },
  { rx: /\bmega\s*2560\b/i, label: 'Arduino Mega 2560' },
  { rx: /\bnano\s*v?3\b/i, label: 'Arduino Nano v3' },
  { rx: /\bpro\s*mini\b/i, label: 'Arduino Pro Mini' },
  { rx: /\buno\b/i, not: /\buno\s*q\b/i, label: 'Arduino Uno' },
  { rx: /\bnano\b/i, not: /\bjetson\b|\bpluto\b|\bpludo\b/i, label: 'Arduino Nano' },
  // Single board computers
  { rx: /\braspberry\s*pi\s*5\b/i, label: 'Raspberry Pi 5' },
  { rx: /\braspberry\s*pi\s*4\b/i, label: 'Raspberry Pi 4' },
  { rx: /\braspberry\s*pi\s*pico\b/i, label: 'Raspberry Pi Pico' },
  // Sensors that people name exactly
  { rx: /\bhc[\s-]?sr04\b/i, label: 'HC-SR04' },
  { rx: /\bdht22\b/i, label: 'DHT22' },
  { rx: /\bdht11\b/i, label: 'DHT11' },
  { rx: /\bbme\s?280\b/i, label: 'BME280' },
  { rx: /\bbme\s?680\b/i, label: 'BME680' },
  { rx: /\bmpu[\s-]?6050\b/i, label: 'MPU-6050' },
  { rx: /\bmpu[\s-]?9250\b/i, label: 'MPU-9250' },
  { rx: /\bina\s?219\b/i, label: 'INA219' },
  // Actuators and drivers
  { rx: /\bsg90\b/i, label: 'SG90' },
  { rx: /\bmg995\b/i, label: 'MG995' },
  { rx: /\bl298n\b/i, label: 'L298N' },
  { rx: /\btb6612\b/i, label: 'TB6612' },
  { rx: /\ba4988\b/i, label: 'A4988' },
  { rx: /\bdrv\s?8825\b/i, label: 'DRV8825' },
  { rx: /\bnema\s?17\b/i, label: 'NEMA 17' },
  { rx: /\bdrone\s?998\b/i, label: 'Drone-998' },
];

const NOTABLE_BONUS = 1000;

/**
 * How much a reference design leads its tier. 1 is the default.
 *
 * Needed because the bonus used to be flat, which meant two products could both
 * score +1000 and fall back to the price tie-break. Searching "esp32" led with
 * an Rs.632 ESP32-CAM programmer board instead of the Rs.480 DevKit V1: both
 * are notable models, so both earned the same bonus, and the more expensive one
 * then won. A higher weight marks the board people actually mean when they type
 * the family name, so it leads rather than ties.
 */
const NOTABLE_WEIGHT = { ESP32_DEVKIT_V1: 1.5 };

/** Score bonus for a product whose name carries a well-known model number. */
function notableBoost(entry) {
  const name = entry.product.name || '';
  // Only the head of the name counts. Vendors put the model number first and
  // the description after it, so "Arduino UNO R3 Board + CNC Shield…" is a UNO
  // while "DFRobot Beetle BLE - The Smallest Board Based on Arduino Uno" is a
  // Beetle that merely mentions UNO. Matching the whole name promoted the
  // description instead of the product.
  const head = name.slice(0, 40);
  for (const { rx, not, key } of NOTABLE_MODELS) {
    if (not && not.test(name)) continue;
    if (rx.test(head)) return Math.round(NOTABLE_BONUS * (NOTABLE_WEIGHT[key] ?? 1));
  }
  return 0;
}

/**
 * Cheap first pass. If a term (or any of its synonyms) does not appear
 * anywhere in the product's text, no tier can possibly match - EXACT, PREFIX
 * and WORD are all strict subsets of "appears somewhere". Rejecting here costs
 * a couple of substring checks instead of ~40 regex tests.
 */
function canMatch(entry, terms) {
  for (const term of terms) {
    const variants = CODE_LIKE.test(term) ? [term] : variantsFor(term);
    if (!variants.some((v) => entry.haystack.includes(v))) return false;
  }
  return true;
}

/**
 * Scores one product against the already-split terms.
 * Returns { tier, score } or null when any term fails to match.
 */
const STARTER_KIT_QUERY_PATTERNS = [
  /\belectronics\s+starter\s+kit\b/i,
  /\barduino\s+starter\s+kit\b/i,
  /\bbeginner\s+electronics\s+kit\b/i,
  /\brobotics\s+starter\s+kit\b/i,
  /\besp32\s+kit\b/i,
  /\bengineering\s+student\s+kit\b/i,
  /\biot\s+starter\s+kit\b/i,
  /\barduino\s+esp32\s+combo\b/i,
  /\bstudent\s+project\s+kit\b/i,
];

function isStarterKitIntent(rawQuery) {
  return STARTER_KIT_QUERY_PATTERNS.some((rx) => rx.test(rawQuery));
}

function scoreEntry(entry, terms, rawQuery) {
  // Dedicated kit-intent boost for the flagship ELECTRODY Ultimate Electronics Starter Kit
  // so approved kit queries surface it first without affecting individual component searches.
  if (entry.product?.id === 'kit-001' && isStarterKitIntent(rawQuery)) {
    return { tier: TIER.EXACT, score: 2500, notable: NOTABLE_BONUS };
  }
  if (!terms.length) return null;
  if (!canMatch(entry, terms)) return null;

  let tier = TIER.INFIX;
  let score = 0;

  for (const term of terms) {
    let termTier = null;

    // A term matches if it, or any synonym implied by it, is present.
    //
    // Part codes ("sr04", "dht22", "mpu6050") never expand. The synonyms map
    // them to their generic category word ("sr04" -> "ultrasonic"), which matched
    // any product whose *description* merely mentioned the category: searching
    // "sr04" returned 34 hits led by a Rs.1,42,349 weather sensor, while the one
    // real HC-SR04 module sat at position 25. A code is a specific request, so
    // it is matched literally; the generic word still finds the code both ways
    // ("ultrasonic" -> "sr04"), which is the useful direction.
    const variants = CODE_LIKE.test(term) ? [term] : variantsFor(term);
    const hit = (predicate) => variants.some(predicate);

    if (entry.name === rawQuery || entry.sku === rawQuery) {
      termTier = TIER.EXACT;
    } else if (hit((v) => startsWithWord(entry.name, v))) {
      // Word-boundary aware: "micro:bit ..." startsWith("mic"), so a plain
      // startsWith ranked every Micro:Bit board above every microphone.
      termTier = TIER.PREFIX;
    } else if (
      hit((v) =>
        // "sr04" inside "hc sr04" — matches at a word boundary, not mid-word.
        entry.name.includes(` ${v}`) ||
        // The SKU check needs the same word-boundary rule as everything else.
        // Micro:Bit's SKU is ETD-MICROBI, so a bare `sku.includes("mic")` is
        // what kept "mic" returning Micro:Bit boards instead of microphones.
        matchesTerm(entry.sku, v) ||
        entry.id.startsWith(v)
      )
    ) {
      termTier = TIER.WORD;
    } else if (
      hit((v) =>
        matchesTerm(entry.name, v) ||
        matchesTerm(entry.sku, v) ||
        matchesTerm(entry.category, v) ||
        matchesTerm(entry.tech, v) ||
        matchesTerm(entry.description, v) ||
        matchesTerm(entry.legacy, v)
      )
    ) {
      termTier = TIER.INFIX;
    }

    if (termTier === null) return null; // every term must match (AND semantics)
    // The weakest link decides the tier, so a single infix term caps the result.
    if (termTier > tier) tier = termTier;
    score += 100 - termTier * 10;
  }

  if (entry.product.inStock) score += 5;

  // A well-known reference design leads its tier regardless of price, but only
  // among genuine matches - the bonus is added after tiering, so it reorders
  // within a strength level and never promotes an unrelated hit.
  const notable = notableBoost(entry);
  if (notable) score += notable;

  // Accessories sink below the real part rather than disappearing: a search
  // for "sr04" should still let you reach the holder, just not before the sensor.
  if (isAccessoryOnly(entry)) {
    tier += ACCESSORY_PENALTY;
    score -= 50;
  }
  return { tier, score, notable };
}

/**
 * Ranked search. Slots are reserved per tier so that strong prefix matches do
 * not crowd out every mid-word match.
 *
 * `priceFirst` breaks ties *within* a tier so the most expensive of equally
 * relevant matches leads — the customer asked for the priciest option on top
 * when hunting for a premium variant. It deliberately does NOT override the
 * tier order: a Rs.1,42,349 kit that merely mentions "ultrasonic" in its
 * description must never displace the Rs.78 HC-SR04 sensor that literally is
 * one. Pass `false` for strict relevance ordering.
 */
let lastMatchCount = 0;

export function searchCatalog(products, query, options = {}) {
  const {
    limit = 12,
    // Reserved slots for prefix+exact results before infix results are allowed in.
    strongSlots = 5,
    priceFirst = true,
  } = options;

  const terms = searchTerms(query);
  if (!terms.length || !Array.isArray(products) || products.length === 0) return [];

  const rawQuery = normalizeText(query);
  // The accessory penalty makes tiers fractional, so bucket by integer part.
  const buckets = new Map();
  // Counted here rather than by a separate countMatches() scan. The caller
  // needs both the top results and the total, and walking the catalog twice
  // doubled the cost of every keystroke for no benefit.
  let matchCount = 0;

  for (const product of products) {
    const scored = scoreEntry(entryFor(product), terms, rawQuery);
    if (!scored) continue;
    matchCount += 1;
    const key = Math.floor(scored.tier);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ product, tier: scored.tier, score: scored.score });
  }
  lastMatchCount = matchCount;

  for (const bucket of buckets.values()) {
    bucket.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (priceFirst) {
        const pa = Number(a.product.price) || 0;
        const pb = Number(b.product.price) || 0;
        if (pb !== pa) return pb - pa; // most expensive first
      }
      // Stable, predictable tie-break.
      return String(a.product.name || '').localeCompare(String(b.product.name || ''));
    });
  }

  const tierKeys = [...buckets.keys()].sort((x, y) => x - y);
  const takeFrom = (tierKey, max) => {
    const bucket = buckets.get(tierKey);
    let taken = 0;
    while (bucket && taken < max && bucket.length && picked.length < limit) {
      picked.push(bucket.shift());
      taken += 1;
    }
  };

  const picked = [];
  takeFrom(tierKeys[0], strongSlots);
  takeFrom(tierKeys[1], Math.max(0, strongSlots - picked.length));

  // Everything else fills the remaining slots, best tier first.
  for (const key of tierKeys.slice(2)) {
    const bucket = buckets.get(key);
    while (bucket && bucket.length && picked.length < limit) {
      picked.push(bucket.shift());
    }
  }

  return picked.map((entry) => entry.product);
}

/**
 * Match count from the most recent searchCatalog() call.
 *
 * Exported for diagnostics only. App derives its own count from the length of
 * the ranked list it builds, so it does not depend on this - a module-level
 * "last call" global is a footgun once more than one component can search.
 */
export function lastSearchCount() {
  return lastMatchCount;
}

/** Total number of matches, for the "showing X of Y" line. */
export function countMatches(products, query) {
  const terms = searchTerms(query);
  if (!terms.length || !Array.isArray(products)) return 0;
  const rawQuery = normalizeText(query);
  let total = 0;
  for (const product of products) {
    if (scoreEntry(entryFor(product), terms, rawQuery)) total += 1;
  }
  return total;
}

/**
 * Build the memoised index for the whole catalog, in chunks, while the browser
 * is idle.
 *
 * The index is built lazily per product, so the very first search after a page
 * load paid for all ~3,460 entries at once - measured at over 500 ms of
 * blocking work, which is exactly when a shopper is most likely to be typing.
 * Doing it in small slices between idle callbacks moves that cost off the
 * first keystroke entirely.
 */
export function warmSearchIndex(products, slice = 300) {
  if (!Array.isArray(products) || !products.length) return;
  let index = 0;
  const schedule =
    typeof requestIdleCallback === 'function' ? requestIdleCallback : (fn) => setTimeout(fn, 0);
  const step = () => {
    const end = Math.min(index + slice, products.length);
    for (; index < end; index += 1) entryFor(products[index]);
    if (index < products.length) schedule(step);
  };
  schedule(step);
}

/** Cheap predicate for the results grid, using the memoised index. */
export function matchesQuery(product, query) {
  const terms = searchTerms(query);
  if (!terms.length) return true;
  return Boolean(scoreEntry(entryFor(product), terms, normalizeText(query)));
}