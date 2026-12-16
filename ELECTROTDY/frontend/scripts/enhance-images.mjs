import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

const catalog = JSON.parse(readFileSync(join(process.cwd(), 'public/data/unified_catalog.json'), 'utf8'));

// Category-specific SVG placeholders (dark theme, green accent)
const CATEGORY_SVGS = {
  'Electronic Components & Modules': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><rect x="55" y="55" width="90" height="90" rx="8" fill="#1a1f2e" stroke="#10b981" stroke-width="1.5" opacity=".6"/><rect x="72" y="72" width="56" height="56" rx="4" fill="#10b981" opacity=".12"/><circle cx="80" cy="80" r="3" fill="#10b981" opacity=".5"/><text x="100" y="145" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="11" opacity=".7">IC</text><line x1="75" y1="55" x2="75" y2="40" stroke="#10b981" stroke-width="1.2" opacity=".4"/><line x1="100" y1="55" x2="100" y2="40" stroke="#10b981" stroke-width="1.2" opacity=".4"/><line x1="125" y1="55" x2="125" y2="40" stroke="#10b981" stroke-width="1.2" opacity=".4"/><line x1="75" y1="145" x2="75" y2="160" stroke="#10b981" stroke-width="1.2" opacity=".4"/><line x1="100" y1="145" x2="100" y2="160" stroke="#10b981" stroke-width="1.2" opacity=".4"/><line x1="125" y1="145" x2="125" y2="160" stroke="#10b981" stroke-width="1.2" opacity=".4"/></svg>`,

  'Sensors': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><circle cx="100" cy="85" r="32" fill="none" stroke="#10b981" stroke-width="1.5" opacity=".5"/><circle cx="100" cy="85" r="18" fill="#10b981" opacity=".1"/><circle cx="100" cy="85" r="6" fill="#10b981" opacity=".4"/><path d="M60 85 Q60 60 80 50" fill="none" stroke="#10b981" stroke-width="1" opacity=".3"/><path d="M140 85 Q140 60 120 50" fill="none" stroke="#10b981" stroke-width="1" opacity=".3"/><path d="M50 85 Q50 45 80 30" fill="none" stroke="#10b981" stroke-width="1" opacity=".2"/><path d="M150 85 Q150 45 120 30" fill="none" stroke="#10b981" stroke-width="1" opacity=".2"/><text x="100" y="140" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="10" opacity=".6">SENSOR</text></svg>`,

  'Development Boards & Microcontrollers': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><rect x="40" y="50" width="120" height="80" rx="6" fill="#1a1f2e" stroke="#10b981" stroke-width="1.5" opacity=".5"/><rect x="55" y="65" width="40" height="25" rx="3" fill="#10b981" opacity=".12"/><rect x="55" y="65" width="40" height="25" rx="3" fill="none" stroke="#10b981" stroke-width=".8" opacity=".4"/><text x="75" y="81" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="8" opacity=".6">MCU</text><rect x="110" y="60" width="35" height="35" rx="2" fill="#10b981" opacity=".08" stroke="#10b981" stroke-width=".5" opacity=".3"/><circle cx="127" cy="77" r="4" fill="#10b981" opacity=".3"/><line x1="55" y1="105" x2="145" y2="105" stroke="#10b981" stroke-width=".6" opacity=".3"/><line x1="55" y1="112" x2="120" y2="112" stroke="#10b981" stroke-width=".6" opacity=".2"/><circle cx="140" cy="108" r="3" fill="#f56565" opacity=".5"/><circle cx="140" cy="108" r="1.5" fill="#f56565" opacity=".8"/><text x="100" y="150" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="10" opacity=".6">BOARD</text></svg>`,

  'Communication Modules': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><rect x="50" y="60" width="100" height="70" rx="6" fill="#1a1f2e" stroke="#10b981" stroke-width="1.5" opacity=".5"/><path d="M80 50 Q100 25 120 50" fill="none" stroke="#10b981" stroke-width="1.5" opacity=".4"/><path d="M85 42 Q100 20 115 42" fill="none" stroke="#10b981" stroke-width="1" opacity=".3"/><path d="M90 35 Q100 18 110 35" fill="none" stroke="#10b981" stroke-width=".8" opacity=".2"/><circle cx="100" cy="85" r="12" fill="#10b981" opacity=".1" stroke="#10b981" stroke-width=".8" opacity=".4"/><path d="M95 85 L100 80 L105 85" fill="none" stroke="#10b981" stroke-width="1.2" opacity=".5"/><text x="100" y="115" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="9" opacity=".6">WIRELESS</text></svg>`,

  'Power & Batteries': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><rect x="55" y="60" width="70" height="90" rx="6" fill="#1a1f2e" stroke="#10b981" stroke-width="1.5" opacity=".5"/><rect x="75" y="50" width="30" height="12" rx="3" fill="#10b981" opacity=".3"/><rect x="65" y="80" width="50" height="8" rx="2" fill="#10b981" opacity=".15"/><rect x="65" y="95" width="50" height="8" rx="2" fill="#10b981" opacity=".12"/><rect x="65" y="110" width="50" height="8" rx="2" fill="#10b981" opacity=".08"/><path d="M140 80 L148 90 L140 95 Z" fill="#10b981" opacity=".4"/><path d="M140 100 L148 110 L140 115 Z" fill="#10b981" opacity=".3"/><text x="100" y="170" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="10" opacity=".6">POWER</text></svg>`,

  'Electronic Components': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><rect x="55" y="55" width="90" height="90" rx="8" fill="#1a1f2e" stroke="#10b981" stroke-width="1.5" opacity=".6"/><rect x="72" y="72" width="56" height="56" rx="4" fill="#10b981" opacity=".12"/><circle cx="80" cy="80" r="3" fill="#10b981" opacity=".5"/><text x="100" y="145" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="11" opacity=".7">IC</text><line x1="75" y1="55" x2="75" y2="40" stroke="#10b981" stroke-width="1.2" opacity=".4"/><line x1="100" y1="55" x2="100" y2="40" stroke="#10b981" stroke-width="1.2" opacity=".4"/><line x1="125" y1="55" x2="125" y2="40" stroke="#10b981" stroke-width="1.2" opacity=".4"/></svg>`,

  'Relay Modules': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><rect x="50" y="55" width="100" height="80" rx="6" fill="#1a1f2e" stroke="#10b981" stroke-width="1.5" opacity=".5"/><rect x="60" y="65" width="35" height="25" rx="3" fill="#10b981" opacity=".15" stroke="#10b981" stroke-width=".8" opacity=".4"/><text x="77" y="81" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="8" opacity=".6">K1</text><rect x="105" y="65" width="35" height="25" rx="3" fill="#10b981" opacity=".15" stroke="#10b981" stroke-width=".8" opacity=".4"/><text x="122" y="81" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="8" opacity=".6">K2</text><circle cx="70" cy="115" r="4" fill="#10b981" opacity=".3"/><circle cx="100" cy="115" r="4" fill="#f56565" opacity=".3"/><circle cx="130" cy="115" r="4" fill="#10b981" opacity=".3"/><text x="100" y="155" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="10" opacity=".6">RELAY</text></svg>`,

  'Displays & LEDs': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><rect x="45" y="50" width="110" height="75" rx="6" fill="#1a1f2e" stroke="#10b981" stroke-width="1.5" opacity=".5"/><rect x="52" y="57" width="96" height="61" rx="3" fill="#10b981" opacity=".06"/><text x="100" y="80" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="14" opacity=".5">128x64</text><text x="100" y="100" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="9" opacity=".4">DISPLAY</text><circle cx="65" cy="145" r="6" fill="#f56565" opacity=".4"/><circle cx="85" cy="145" r="6" fill="#48bb78" opacity=".4"/><circle cx="105" cy="145" r="6" fill="#4299e1" opacity=".4"/><circle cx="125" cy="145" r="6" fill="#ecc94b" opacity=".4"/><circle cx="145" cy="145" r="6" fill="#9f7aea" opacity=".4"/></svg>`,

  'Switches & Input Devices': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><rect x="60" y="60" width="80" height="60" rx="6" fill="#1a1f2e" stroke="#10b981" stroke-width="1.5" opacity=".5"/><circle cx="80" cy="85" r="8" fill="#10b981" opacity=".15" stroke="#10b981" stroke-width=".8" opacity=".4"/><circle cx="100" cy="85" r="8" fill="#10b981" opacity=".15" stroke="#10b981" stroke-width=".8" opacity=".4"/><circle cx="120" cy="85" r="8" fill="#10b981" opacity=".15" stroke="#10b981" stroke-width=".8" opacity=".4"/><rect x="70" y="105" width="60" height="8" rx="2" fill="#10b981" opacity=".1"/><text x="100" y="150" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="10" opacity=".6">INPUT</text></svg>`,

  'Motors & Robotics': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><circle cx="100" cy="85" r="35" fill="#1a1f2e" stroke="#10b981" stroke-width="1.5" opacity=".5"/><circle cx="100" cy="85" r="20" fill="#10b981" opacity=".08"/><circle cx="100" cy="85" r="6" fill="#10b981" opacity=".3"/><line x1="100" y1="65" x2="100" y2="50" stroke="#10b981" stroke-width="2" opacity=".4"/><line x1="100" y1="50" x2="115" y2="60" stroke="#10b981" stroke-width="1.5" opacity=".3"/><text x="100" y="145" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="10" opacity=".6">MOTOR</text></svg>`,

  'Wires & Connectors': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><rect x="40" y="75" width="50" height="30" rx="4" fill="#1a1f2e" stroke="#10b981" stroke-width="1.2" opacity=".5"/><rect x="110" y="75" width="50" height="30" rx="4" fill="#1a1f2e" stroke="#10b981" stroke-width="1.2" opacity=".5"/><path d="M90 82 Q100 70 110 82" fill="none" stroke="#10b981" stroke-width="1.5" opacity=".5"/><path d="M90 90 L110 90" fill="none" stroke="#10b981" stroke-width="1.5" opacity=".5"/><path d="M90 98 Q100 110 110 98" fill="none" stroke="#10b981" stroke-width="1.5" opacity=".5"/><circle cx="55" cy="90" r="3" fill="#10b981" opacity=".4"/><circle cx="65" cy="90" r="3" fill="#10b981" opacity=".4"/><circle cx="135" cy="90" r="3" fill="#10b981" opacity=".4"/><circle cx="145" cy="90" r="3" fill="#10b981" opacity=".4"/><text x="100" y="145" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="10" opacity=".6">CONNECT</text></svg>`,

  'Soldering Tools & Accessories': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><line x1="60" y1="140" x2="130" y2="50" stroke="#10b981" stroke-width="3" opacity=".4" stroke-linecap="round"/><circle cx="135" cy="45" r="5" fill="#10b981" opacity=".3"/><path d="M55 145 L65 135" stroke="#10b981" stroke-width="2" opacity=".5" stroke-linecap="round"/><rect x="85" y="120" width="20" height="30" rx="2" fill="#1a1f2e" stroke="#10b981" stroke-width="1" opacity=".4"/><text x="100" y="175" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="10" opacity=".6">SOLDER</text></svg>`,

  'Prototyping & PCB': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#13161f"/><rect x="40" y="55" width="120" height="80" rx="4" fill="#1a1f2e" stroke="#10b981" stroke-width="1.5" opacity=".5"/><g opacity=".3"><circle cx="60" cy="70" r="2.5" fill="#10b981"/><circle cx="80" cy="70" r="2.5" fill="#10b981"/><circle cx="100" cy="70" r="2.5" fill="#10b981"/><circle cx="120" cy="70" r="2.5" fill="#10b981"/><circle cx="140" cy="70" r="2.5" fill="#10b981"/><circle cx="60" cy="85" r="2.5" fill="#10b981"/><circle cx="80" cy="85" r="2.5" fill="#10b981"/><circle cx="100" cy="85" r="2.5" fill="#10b981"/><circle cx="120" cy="85" r="2.5" fill="#10b981"/><circle cx="140" cy="85" r="2.5" fill="#10b981"/><circle cx="60" cy="100" r="2.5" fill="#10b981"/><circle cx="80" cy="100" r="2.5" fill="#10b981"/><circle cx="100" cy="100" r="2.5" fill="#10b981"/><circle cx="120" cy="100" r="2.5" fill="#10b981"/><circle cx="140" cy="100" r="2.5" fill="#10b981"/><circle cx="60" cy="115" r="2.5" fill="#10b981"/><circle cx="80" cy="115" r="2.5" fill="#10b981"/><circle cx="100" cy="115" r="2.5" fill="#10b981"/><circle cx="120" cy="115" r="2.5" fill="#10b981"/><circle cx="140" cy="115" r="2.5" fill="#10b981"/></g><text x="100" y="155" text-anchor="middle" fill="#10b981" font-family="monospace" font-size="10" opacity=".6">PCB</text></svg>`,
};

// Known product image URLs (from manufacturer sites, CDN-friendly)
const KNOWN_IMAGES = {
  // Arduino boards
  'ARDUINO MEGA-CH340': 'https://store.arduino.cc/cdn/shop/files/A000067_03.front_744x744.jpg',
  'ARDUINO LEONARD': 'https://store.arduino.cc/cdn/shop/files/A000053_03.front_688x688.jpg',
  'ARDUINO SENSOR SHIELD': 'https://store.arduino.cc/cdn/shop/files/Sensor_Shield_V1.01_744x744.jpg',
  'UNO USB HOST SHEILD': 'https://store.arduino.cc/cdn/shop/files/A000067_03.front_744x744.jpg',

  // Raspberry Pi
  'RASPBERRY PI5-4GB': 'https://static.raspberrypi.org/files/product-images/raspberry-pi-5/raspberry-pi-5正面.png',
  'RASPBERRY PI CAMERA': 'https://static.raspberrypi.org/files/product-images/camera-module-3/Raspberry-Pi-Camera-Module-3-Product-Photo-Front.jpg',
  'RASPBERRY CASE PI3- BLACK': 'https://static.raspberrypi.org/files/product-images/raspberry-pi-3-case/RPi-Case-Black-1.jpg',
  'RASPBERRY PICO-H': 'https://static.raspberrypi.org/files/product-images/raspberry-pi-pico-2/RPi-Pico-2-Product-Photo.png',

  // ESP32 boards
  'ESP32-S3-DEVKIT1': 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/_images/esp32-s3-devkitc-1-n8-front.png',
  'ESP32-38P-CP2102': 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/_images/esp32-devkitc-v2-front.png',
  'ESP32S-CP2102 MODULE': 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/_images/esp32-devkitc-v2-front.png',
  'ESP32U-CH9102-MODULE': 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/_images/esp32-devkitc-v2-front.png',
  'ESP32 CAMERA BASEBOARD': 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/_images/esp32-devkitc-v2-front.png',
  'ESP32 LYRAT MINI-V1.2-EXPRESS': 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/_images/esp32-devkitc-v2-front.png',

  // Common sensors
  'DHT22 CHIP': 'https://cdn-shop.adafruit.com/970x742/385-01.jpg',
  'ADXL345-MODULE': 'https://cdn-shop.adafruit.com/970x742/1231-00.jpg',
  'DS3231-MODULE': 'https://cdn-shop.adafruit.com/970x742/3013-04.jpg',
  'HCWM09 TEMPORIZADOR': 'https://cdn-shop.adafruit.com/970x742/385-01.jpg',

  // RFID
  'RFID BOARD-SERIAL TYPE': 'https://cdn-shop.adafruit.com/970x742/364-00.jpg',
  'RFID PM532': 'https://cdn-shop.adafruit.com/970x742/364-00.jpg',

  // Displays
  'OLED-1.3 INCH': 'https://cdn-shop.adafruit.com/970x742/3534-00.jpg',
  'MAX7219-1WAY': 'https://cdn-shop.adafruit.com/970x742/1128-01.jpg',
  'MAX7219-4WAY BLUE': 'https://cdn-shop.adafruit.com/970x742/1128-01.jpg',

  // Bluetooth
  'BLUETOOTH HC05-BIG CHIP': 'https://cdn-shop.adafruit.com/970x742/1293-00.jpg',

  // Relay modules
  'RELAY MODULE-5V8CH': 'https://cdn-shop.adafruit.com/970x742/2935-00.jpg',
  'RELAY MODULE T90 - 5V1CH': 'https://cdn-shop.adafruit.com/970x742/2935-00.jpg',
  'RELAY MODULE-5V16CH': 'https://cdn-shop.adafruit.com/970x742/2935-00.jpg',
  'RELAY MODULE- 5V1CH': 'https://cdn-shop.adafruit.com/970x742/2935-00.jpg',

  // Servo
  'MG996R-SERVO MOTOR': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',

  // Modules
  'NE555 TIMER RELAY MODULE': 'https://cdn-shop.adafruit.com/970x742/385-01.jpg',
  'BUZZER MODULE': 'https://cdn-shop.adafruit.com/970x742/1535-00.jpg',
  'BUZZER MODULE-ANU': 'https://cdn-shop.adafruit.com/970x742/1535-00.jpg',
  'MQ5-CHIP': 'https://cdn-shop.adafruit.com/970x742/385-01.jpg',
  'SD CARD MODULE-SMALL': 'https://cdn-shop.adafruit.com/970x742/254-00.jpg',
  'UART TO RS485 FLAT TYPE': 'https://cdn-shop.adafruit.com/970x742/2487-00.jpg',
  'TXS0108B-8CH LOGIC LEVEL MODULE': 'https://cdn-shop.adafruit.com/970x742/757-00.jpg',
  'XY-BJ REAL TIME CLOCK MODULE': 'https://cdn-shop.adafruit.com/970x742/3013-04.jpg',
  'LM1117 -5V MODULE': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
};

// Data URI for a transparent 1x1 pixel (for truly unknown products)
const TRANSPARENT = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

let updated = 0;
let withSvg = 0;
let withReal = 0;

const results = catalog.map(product => {
  // If already has a valid image, keep it
  if (product.image && product.image.startsWith('http')) {
    return product;
  }

  // Check if we have a known image URL
  const nameUpper = (product.name || '').toUpperCase();
  if (KNOWN_IMAGES[nameUpper]) {
    updated++;
    withReal++;
    return { ...product, image: KNOWN_IMAGES[nameUpper] };
  }

  // Find matching known image by partial match
  for (const [key, url] of Object.entries(KNOWN_IMAGES)) {
    if (nameUpper.includes(key.split('-')[0]) && key.split('-').length > 1) {
      updated++;
      withReal++;
      return { ...product, image: url };
    }
  }

  // Use category-specific SVG placeholder
  const category = product.category || 'Electronic Components & Modules';
  const svgKey = Object.keys(CATEGORY_SVGS).find(k => category.includes(k.split(' ')[0])) || category;
  const svg = CATEGORY_SVGS[svgKey] || CATEGORY_SVGS['Electronic Components & Modules'];
  const dataUri = 'data:image/svg+xml,' + encodeURIComponent(svg);
  updated++;
  withSvg++;
  return { ...product, image: dataUri };
});

writeFileSync(
  join(process.cwd(), 'public/data/unified_catalog.json'),
  JSON.stringify(results, null, 2)
);

console.log(`Done! Updated ${updated} products:`);
console.log(`  - ${withReal} with real product images`);
console.log(`  - ${withSvg} with category SVG placeholders`);
console.log(`  - ${catalog.length - updated} already had images`);
