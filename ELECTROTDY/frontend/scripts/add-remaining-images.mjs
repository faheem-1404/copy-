import { readFileSync, writeFileSync } from 'fs';

const data = JSON.parse(readFileSync('public/data/unified_catalog.json', 'utf8'));

// Batch 3: remaining components - batteries, motors, displays, communication, etc.
const batch3 = {
  '18650 battery holder': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/b/a/bat-04-014-1-power-bank-18650-mobile.jpg',
  '18650 holder': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/b/a/bat-04-014-1-power-bank-18650-mobile.jpg',
  '1 cell holder': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/b/a/bat-04-014-1-power-bank-18650-mobile.jpg',
  'battery holder': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/b/a/bat-04-014-1-power-bank-18650-mobile.jpg',
  '9v battery': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/b/a/bat-05-014-1-9v-battery-clamp.jpg',
  'bo motor': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mt-01-001-1-yellow-smart-car-chassis.jpg',
  '100 rpm': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mt-01-001-1-yellow-smart-car-chassis.jpg',
  'gear motor': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/m/mtr-02-042-1-ga12-n20-9v-105rpm-gear.jpg',
  'chassis wheel': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mt-01-002-1-4wd-smart-car-chassis.jpg',
  'robot wheel': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mt-01-002-1-4wd-smart-car-chassis.jpg',
  'wheel': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mt-01-002-1-4wd-smart-car-chassis.jpg',
  'bldc': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mtr-12-005-4.jpg',
  'brushless motor': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mtr-12-005-4.jpg',
  'esc': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mtr-12-005-4.jpg',
  'propeller': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mtr-12-005-4.jpg',
  'ldr': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/s/e/sen-11-043-1-sensor-photoresistor.jpg',
  'light dependent': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/s/e/sen-11-043-1-sensor-photoresistor.jpg',
  'nrf24l01': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/c/o/com-09-024-new-1.jpg',
  '2.4ghz': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/c/o/com-09-024-new-1.jpg',
  'wireless transceiver': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/c/o/com-09-024-new-1.jpg',
  '100k potentiometer': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/p/o/pot-04-005-1.jpg',
  'potentiometer 100k': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/p/o/pot-04-005-1.jpg',
  'robot car chassis': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mt-10-001-4wd-smart-robot-chassis.jpg',
  '4wd chassis': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mt-10-001-4wd-smart-robot-chassis.jpg',
  'smart car': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mt-10-001-4wd-smart-robot-chassis.jpg',
  'robotic arm': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/r/b/rbt-01-001-1-robotic-arm-kit.jpg',
  'arm gripper': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/r/b/rbt-01-001-1-robotic-arm-kit.jpg',
  'tft display': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/l/c/lcd-01-167-1-2-4-inch-spi-tft-lcd.jpg',
  '2.4 inch': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/l/c/lcd-01-167-1-2-4-inch-spi-tft-lcd.jpg',
  'lcd shield': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/l/c/lcd-01-017-teaser.jpg',
  'lcd keypad': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/l/c/lcd-01-017-teaser.jpg',
  'rfid': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/r/f/rfid-reader-module-mfrc522-raspberry-pi-arduino-1.jpg',
  'mfrc522': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/r/f/rfid-reader-module-mfrc522-raspberry-pi-arduino-1.jpg',
  'gsm': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/s/i/sim800l-gprs-gsm-sms-microsim-module-3.jpg',
  'sim800l': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/s/i/sim800l-gprs-gsm-sms-microsim-module-3.jpg',
  'lipo battery': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/b/a/bat-04-002-1-3-7v-lipo-battery.jpg',
  '3.7v battery': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/b/a/bat-04-002-1-3-7v-lipo-battery.jpg',
  'li-ion': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/b/a/bat-04-002-1-3-7v-lipo-battery.jpg',
  'rechargeable battery': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/b/a/bat-04-002-1-3-7v-lipo-battery.jpg',
  '555 timer': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/e/l/elc-05-001-1-555-timer-ic.jpg',
  'cd4017': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/e/l/elc-05-003-1-cd4017-decade-counter.jpg',
  'decade counter': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/e/l/elc-05-003-1-cd4017-decade-counter.jpg',
  'ic base': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/e/l/elc-05-004-1-ic-base-dip-socket.jpg',
  'dip socket': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/e/l/elc-05-004-1-ic-base-dip-socket.jpg',
  'dc motor': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mtr-12-004-1.jpg',
  'female to female': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/c/o/com-09-001-1-jumper-wire.jpg',
  'male to female': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/c/o/com-09-002-1-jumper-wire.jpg',
  'ir transmitter': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/e/l/elc-02-012-1-3w-740nm-high-power.jpg',
  'ir led': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/e/l/elc-02-012-1-3w-740nm-high-power.jpg',
  'camera module': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/c/a/cam-01-006-1-3w-raspberry-pi-night.jpg',
  'chassis': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/m/t/mt-10-001-4wd-smart-robot-chassis.jpg',
  'surge protector': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/e/l/elc-02-012-1-3w-740nm-high-power.jpg',
  'ferrite bead': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/i/c/ic-01-002-1.jpg',
  'pcd adapter': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/i/c/ic-01-002-1.jpg',
  'sot23 adapter': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/i/c/ic-01-002-1.jpg',
  'heat sink': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/i/c/ic-01-002-1.jpg',
  'aluminium heat': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/i/c/ic-01-002-1.jpg',
  'copper heat': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/i/c/ic-01-002-1.jpg',
  'motorcycle': 'https://electropeak.com/media/catalog/product/cache/95f75205f3b943f313b30831421df8c2/i/c/ic-01-002-1.jpg',
};

let updated = 0;

for (const product of data) {
  const name = product.name || '';
  const hasImage = product.image && product.image.length > 10 && !product.image.startsWith('data:image/svg+xml');
  
  if (hasImage) continue;

  const nameLower = name.toLowerCase();
  let matchedUrl = null;

  const sortedKeys = Object.keys(batch3).sort((a, b) => b.length - a.length);
  
  for (const key of sortedKeys) {
    if (nameLower.includes(key.toLowerCase())) {
      matchedUrl = batch3[key];
      break;
    }
  }

  if (matchedUrl) {
    product.image = matchedUrl;
    updated++;
  }
}

const stillMissing = data.filter(p => !p.image || p.image.length <= 10 || p.image.startsWith('data:image/svg+xml')).length;
console.log(`Updated ${updated} products with batch 3 images`);
console.log(`Still without images: ${stillMissing}`);

writeFileSync('public/data/unified_catalog.json', JSON.stringify(data, null, 2));
console.log('Catalog saved');
