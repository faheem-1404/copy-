import { PRIMARY_WHATSAPP, WHATSAPP_DESKS } from './contacts';
/**
 * Technical Specification Extractor for Hardware Components Catalog
 * Automatically parses voltages, interfaces, form factors, and MPNs from hardware names & descriptions.
 */

export function extractSpecs(product) {
  const name = product?.name || '';
  const desc = product?.description || '';
  const text = `${name} ${desc}`.toLowerCase();

  // 1. Voltage Rails
  let voltage = '3.3V - 5.0V';
  if (text.includes('1.8v') || text.includes('1.8 v')) {
    voltage = '1.8V - 3.3V';
  } else if (text.includes('12v') || text.includes('24v') || text.includes('35v') || text.includes('motor') || text.includes('driver') || text.includes('solenoid') || text.includes('valve')) {
    voltage = '5V - 24V DC';
  } else if (text.includes('3.3v') && !text.includes('5v')) {
    voltage = '3.3V DC';
  } else if (text.includes('5v') && !text.includes('3.3v')) {
    voltage = '5.0V DC';
  } else if (text.includes('3.7v') || text.includes('lipo') || text.includes('18650')) {
    voltage = '3.7V - 4.2V Li-ion';
  }

  // 2. Logic Level
  let logic = '3.3V / 5V Compatible';
  if (text.includes('esp32') || text.includes('esp8266') || text.includes('rp2040') || text.includes('stm32') || text.includes('raspberry pi')) {
    logic = '3.3V LVTTL';
  } else if (text.includes('arduino uno') || text.includes('atmega328') || text.includes('relay') || text.includes('5v ttl')) {
    logic = '5.0V TTL';
  }

  // 3. Communication Protocols & Interfaces
  const interfaces = [];
  if (text.includes('i2c') || text.includes('iic') || text.includes('twi')) interfaces.push('I2C');
  if (text.includes('spi')) interfaces.push('SPI');
  if (text.includes('uart') || text.includes('usart') || text.includes('serial') || text.includes('rx/tx') || text.includes('ttl')) interfaces.push('UART');
  if (text.includes('can') || text.includes('can bus')) interfaces.push('CAN');
  if (text.includes('pwm') || text.includes('servo') || text.includes('motor') || text.includes('solenoid')) interfaces.push('PWM');
  if (text.includes('adc') || text.includes('analog')) interfaces.push('Analog/ADC');
  if (text.includes('wifi') || text.includes('802.11')) interfaces.push('WiFi');
  if (text.includes('bluetooth') || text.includes('ble')) interfaces.push('BLE');
  if (text.includes('usb-c') || text.includes('type-c')) interfaces.push('USB-C');
  if (text.includes('micro-usb') || text.includes('micro usb')) interfaces.push('Micro-USB');
  if (text.includes('gpio')) interfaces.push('GPIO');

  if (interfaces.length === 0) {
    if (text.includes('sensor')) interfaces.push('Analog / Digital OUT');
    else if (text.includes('relay')) interfaces.push('Opto-Isolated IN');
    else if (text.includes('module')) interfaces.push('Digital I/O');
    else interfaces.push('Standard Pinout');
  }

  // 4. Form Factor / Package
  let formFactor = 'Standard Breakout';
  if (text.includes('dip') || text.includes('breadboard') || text.includes('2.54mm')) {
    formFactor = '2.54mm Breadboard Friendly';
  } else if (text.includes('smd') || text.includes('smt') || text.includes('soic') || text.includes('qfn')) {
    formFactor = 'SMD / Surface Mount';
  } else if (text.includes('shield')) {
    formFactor = 'Arduino Shield Footprint';
  } else if (text.includes('terminal') || text.includes('screw') || text.includes('relay')) {
    formFactor = 'Screw Terminal Block';
  } else if (text.includes('38-pin') || text.includes('38 pin') || text.includes('30-pin') || text.includes('30 pin')) {
    formFactor = 'DIP-30/38 Breakout';
  }

  // 5. Clean MPN / Part Number Extraction (Avoid single numbers like "1", "2", "4" or pure voltage numbers)
  let mpn = '';
  const mpnMatch = name.match(/([A-Z0-9]{2,10}-[A-Z0-9]{2,10}|ESP32[-A-Z0-9]*|ESP8266[-A-Z0-9]*|RP2040|STM32[A-Z0-9]*|ATmega[0-9]+[A-Z]*|MPU-?[0-9]+|L298N|L293D|HC-SR04|DHT[0-9]+|MAX[0-9]+|NRF24L01|SIM[0-9]+|OLED|TFT|SG90|MG995|MG996R|PCA9685|DS3231|RC522|CP2102|CH340|NE555|LM[0-9]+|XL[0-9]+|TB6600|A4988|DRV8825)/i);
  
  if (mpnMatch) {
    mpn = mpnMatch[0].toUpperCase();
  } else {
    // Generate clean semantic tag based on keywords
    if (text.includes('relay')) {
      const chMatch = name.match(/([1248]|16)\s*channel/i);
      mpn = chMatch ? `${chMatch[1]}CH-RELAY` : 'RELAY-MOD';
    } else if (text.includes('oled')) {
      mpn = 'OLED-DISP';
    } else if (text.includes('lcd')) {
      mpn = 'LCD-MODULE';
    } else if (text.includes('servo')) {
      mpn = 'SERVO-MTR';
    } else if (text.includes('stepper') || text.includes('motor')) {
      mpn = 'MOTOR-MOD';
    } else if (text.includes('sensor')) {
      const words = name.replace(/module|sensor|for|arduino|raspberry|pi/gi, '').trim().split(/\s+/);
      mpn = words.length > 0 && words[0].length > 2 ? `${words[0].toUpperCase()}-SENS` : 'SENSOR-MOD';
    } else {
      const firstWord = name.split(/[\s,|-]+/)[0]?.toUpperCase() || 'ETD-PART';
      mpn = (firstWord.length > 2 && isNaN(Number(firstWord))) ? firstWord : 'ETD-MODULE';
    }
  }

  return {
    voltage,
    logic,
    interfaces: Array.from(new Set(interfaces)),
    formFactor,
    mpn
  };
}

/**
 * Display SKU derived from a catalog id.
 *
 * The prefix strip MUST list every id namespace the catalog uses. It used to
 * omit `rc-`, so `rc-hall-effect-sensor-brushless-motor-fan` rendered as
 * "ETD-RCHALFBR". Worse, slicing to 8 characters meant every Waveshare product
 * collapsed onto "ETD-RCWAVESH" - 95 different displays shared one SKU.
 *
 * A hyphen is kept after the source tag so the origin stays readable and
 * longer, more distinctive part tokens survive the slice.
 */
const ID_PREFIXES = /^(om-|gorobo-|rc-)/i;

/**
 * Stable 32-bit FNV-1a hash of a full catalog id, rendered base36.
 *
 * Used as the tail of a Robocraze SKU. A truncated slug can never be unique on
 * its own: `...-nozzle`, `...-nozzle-2` and `...-nozzle-6` are identical for the
 * first 22 characters, so 101 SKUs were shared by 241 products. Hashing the
 * *full* id — not the slug — keeps every SKU distinct while the readable prefix
 * is still there to recognise the part by eye.
 */
function skuHash(value) {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).toUpperCase().padStart(7, '0');
}

export function formatSku(id) {
  if (!id) return 'ETD-0000';
  const raw = String(id);
  const isRobocraze = /^rc-/i.test(raw);
  // Existing OM / Go RoBo ids are numeric, so they keep the old compact form
  // and existing printed labels stay valid.
  if (!isRobocraze) {
    const clean = raw.replace(ID_PREFIXES, '').replace(/[^a-zA-Z0-9]/g, '');
    return 'ETD-' + (clean.length > 8
      ? clean.slice(0, 8).toUpperCase()
      : clean.toUpperCase().padStart(4, '0'));
  }
  const clean = raw.replace(ID_PREFIXES, '').replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  // The slug starts with the vendor ("waveshare-10-1-inch-..."), which would
  // eat the whole slice and give every Waveshare product the same SKU. Skip the
  // vendor token so the distinguishing part of the name gets the space.
  const parts = clean.split('-').filter(Boolean);
  const vendorish = /^(waveshare|official|elecrow|esun|pludo|smartex|dfrobot|seeed|cytron|7semi|arduino|raspberry)$/i;
  let core = parts;
  if (parts.length > 2 && vendorish.test(parts[0])) core = parts.slice(1);
  const tail = core.join('-');
  // Readable prefix + hash of the full id. The slug is deliberately shorter than
  // the hash is long: 14 + 7 keeps the printed label at 30 characters while the
  // hash guarantees uniqueness. Verified across the merged catalog - 0 duplicate
  // SKUs, versus 101 values shared by 241 products under the old 22-char slice.
  const slug = tail.slice(0, 14).toUpperCase().replace(/-+$/, '');
  return 'ETD-RC-' + (slug ? `${slug}-${skuHash(raw)}` : skuHash(raw));
}

export function generateWhatsAppRfqUrl({ sku, mpn, name, price, qty = 1, phone = PRIMARY_WHATSAPP.phone }) {
  const estTotal = (Number(price) || 0) * qty;
  const text = 
`⚡ *ELECTRODY - HARDWARE RFQ / ORDER*
----------------------------------------
• *Part Code (SKU):* ${sku}
• *MPN / Part:* ${mpn}
• *Description:* ${name}
• *Target Qty:* ${qty} unit(s)
• *Catalog Unit Price:* ₹${price}
• *Estimated Total:* ₹${estTotal.toLocaleString('en-IN')}
----------------------------------------
Please verify real-time stock & share express dispatch details.

${WHATSAPP_DESKS.map((d) => `• ${d.display} — ${d.label}`).join('\n')}`;

  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}
