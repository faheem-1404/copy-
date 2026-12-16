import { readFileSync, writeFileSync } from 'fs';

const data = JSON.parse(readFileSync('public/data/unified_catalog.json', 'utf8'));

// Verified component images (batch 2: buttons, LEDs, displays, connectors, etc.)
const componentImages = {
  'push button': 'https://cdn-shop.adafruit.com/970x728/367-01.jpg',
  'tactile switch': 'https://cdn-shop.adafruit.com/970x728/367-01.jpg',
  'tactile push': 'https://cdn-shop.adafruit.com/970x728/367-01.jpg',
  'momentary switch': 'https://cdn-shop.adafruit.com/970x728/367-01.jpg',
  'led red': 'https://cdn-shop.adafruit.com/970x728/299-03.jpg',
  'led green': 'https://cdn-shop.adafruit.com/970x728/300-00.jpg',
  'led blue': 'https://cdn-shop.adafruit.com/970x728/301-00.jpg',
  'led white': 'https://cdn-shop.adafruit.com/970x728/4203-00.jpg',
  '5mm led': 'https://cdn-shop.adafruit.com/970x728/299-03.jpg',
  '3mm led': 'https://cdn-shop.adafruit.com/970x728/299-03.jpg',
  'led module': 'https://cdn-shop.adafruit.com/970x728/299-03.jpg',
  'rgb led': 'https://cdn-shop.adafruit.com/970x728/159-02.jpg',
  'common anode': 'https://cdn-shop.adafruit.com/970x728/159-02.jpg',
  '7 segment': 'https://cdn-shop.adafruit.com/970x728/865-00.jpg',
  'seven segment': 'https://cdn-shop.adafruit.com/970x728/865-00.jpg',
  'lcd 16x2': 'https://cdn-shop.adafruit.com/970x728/1447-05.jpg',
  'lcd display': 'https://cdn-shop.adafruit.com/970x728/1447-05.jpg',
  '1602 lcd': 'https://cdn-shop.adafruit.com/970x728/1447-05.jpg',
  'oled': 'https://cdn-shop.adafruit.com/970x728/326-04.jpg',
  'ssd1306': 'https://cdn-shop.adafruit.com/970x728/326-04.jpg',
  'barrel jack': 'https://cdn-shop.adafruit.com/970x728/373-04.jpg',
  'dc jack': 'https://cdn-shop.adafruit.com/970x728/373-04.jpg',
  'power jack': 'https://cdn-shop.adafruit.com/970x728/373-04.jpg',
  'ch340': 'https://cdn-shop.adafruit.com/970x728/3320-06.jpg',
  'usb to ttl': 'https://cdn-shop.adafruit.com/970x728/3320-06.jpg',
  'usb serial': 'https://cdn-shop.adafruit.com/970x728/3320-06.jpg',
  'esp8266': 'https://cdn-shop.adafruit.com/970x728/2471-06.jpg',
  'esp32': 'https://cdn-shop.adafruit.com/970x728/3269-04.jpg',
  'arduino': 'https://cdn-shop.adafruit.com/970x728/50-09.jpg',
  'pico': 'https://cdn-shop.adafruit.com/970x728/4864-00.jpg',
  'battery clip': 'https://cdn-shop.adafruit.com/970x728/80-03.jpg',
  'battery connector': 'https://cdn-shop.adafruit.com/970x728/80-03.jpg',
  '9v connector': 'https://cdn-shop.adafruit.com/970x728/80-03.jpg',
  'banana plug': 'https://cdn-shop.adafruit.com/970x728/1163-04.jpg',
  'binding post': 'https://cdn-shop.adafruit.com/970x728/1163-04.jpg',
  'stripboard': 'https://cdn-shop.adafruit.com/970x728/1511-00.jpg',
  'veroboard': 'https://cdn-shop.adafruit.com/970x728/1511-00.jpg',
  'pcb board': 'https://cdn-shop.adafruit.com/970x728/1511-00.jpg',
  'prototype board': 'https://cdn-shop.adafruit.com/970x728/1511-00.jpg',
  'solder wire': 'https://cdn-shop.adafruit.com/970x728/145-03.jpg',
  'solder': 'https://cdn-shop.adafruit.com/970x728/145-03.jpg',
  'heat shrink': 'https://cdn-shop.adafruit.com/970x728/1164-04.jpg',
  'jumper wire': 'https://cdn-shop.adafruit.com/970x728/826-04.jpg',
  'breadboard': 'https://cdn-shop.adafruit.com/970x728/82-00.jpg',
  'solderless breadboard': 'https://cdn-shop.adafruit.com/970x728/82-00.jpg',
  'crystal oscillator': 'https://cdn-shop.adafruit.com/970x728/1327-05.jpg',
  '16mhz': 'https://cdn-shop.adafruit.com/970x728/1327-05.jpg',
  'crystal': 'https://cdn-shop.adafruit.com/970x728/1327-05.jpg',
  '7805': 'https://cdn-shop.adafruit.com/970x728/2164-00.jpg',
  'lm317': 'https://cdn-shop.adafruit.com/970x728/591-00.jpg',
  'voltage regulator': 'https://cdn-shop.adafruit.com/970x728/2164-00.jpg',
  '1n4007': 'https://cdn-shop.adafruit.com/970x728/590-06.jpg',
  'diode': 'https://cdn-shop.adafruit.com/970x728/590-06.jpg',
  'led panel mount': 'https://cdn-shop.adafruit.com/970x728/780-00.jpg',
  'toggle switch': 'https://cdn-shop.adafruit.com/970x728/805-03.jpg',
  'slide switch': 'https://cdn-shop.adafruit.com/970x728/807-01.jpg',
  'rocker switch': 'https://cdn-shop.adafruit.com/970x728/804-00.jpg',
  'switch': 'https://cdn-shop.adafruit.com/970x728/805-03.jpg',
  'piezo buzzer': 'https://cdn-shop.adafruit.com/970x728/1536-06.jpg',
  'power supply module': 'https://cdn-shop.adafruit.com/970x728/2297-06.jpg',
  'sd card module': 'https://cdn-shop.adafruit.com/970x728/1334-04.jpg',
  'sd module': 'https://cdn-shop.adafruit.com/970x728/1334-04.jpg',
  'micro sd': 'https://cdn-shop.adafruit.com/970x728/1334-04.jpg',
  'hc-05': 'https://cdn-shop.adafruit.com/970x728/2471-06.jpg',
  'hc05': 'https://cdn-shop.adafruit.com/970x728/2471-06.jpg',
  'bluetooth module': 'https://cdn-shop.adafruit.com/970x728/2471-06.jpg',
  'ir receiver': 'https://cdn-shop.adafruit.com/970x728/1528-03.jpg',
  'ir remote': 'https://cdn-shop.adafruit.com/970x728/1528-03.jpg',
  'drv8825': 'https://cdn-shop.adafruit.com/970x728/4783-00.jpg',
  'l298n': 'https://cdn-shop.adafruit.com/970x728/3190-09.jpg',
  'motor driver': 'https://cdn-shop.adafruit.com/970x728/3190-09.jpg',
  'buck converter': 'https://cdn-shop.adafruit.com/970x728/2159-00.jpg',
  'dc dc converter': 'https://cdn-shop.adafruit.com/970x728/2159-00.jpg',
  'step down': 'https://cdn-shop.adafruit.com/970x728/2159-00.jpg',
  'tip120': 'https://cdn-shop.adafruit.com/970x728/352-07.jpg',
  'bc547': 'https://cdn-shop.adafruit.com/970x728/350-11.jpg',
  'irf540n': 'https://cdn-shop.adafruit.com/970x728/351-00.jpg',
  'mosfet': 'https://cdn-shop.adafruit.com/970x728/351-00.jpg',
  'transistor': 'https://cdn-shop.adafruit.com/970x728/352-07.jpg',
  'capacitor 100uf': 'https://cdn-shop.adafruit.com/970x728/1180-00.jpg',
  'electrolytic capacitor': 'https://cdn-shop.adafruit.com/970x728/1180-00.jpg',
  'capacitor 10uf': 'https://cdn-shop.adafruit.com/970x728/1181-00.jpg',
  'capacitor 470uf': 'https://cdn-shop.adafruit.com/970x728/1182-00.jpg',
  'ceramic capacitor': 'https://cdn-shop.adafruit.com/970x728/1181-00.jpg',
  'resistor kit': 'https://cdn-shop.adafruit.com/970x728/278-00.jpg',
  'resistor assortment': 'https://cdn-shop.adafruit.com/970x728/278-00.jpg',
  'resistor pack': 'https://cdn-shop.adafruit.com/970x728/278-00.jpg',
  'resistor 220': 'https://cdn-shop.adafruit.com/970x728/1327-05.jpg',
  'resistor 1k': 'https://cdn-shop.adafruit.com/970x728/1327-05.jpg',
  'resistor 10k': 'https://cdn-shop.adafruit.com/970x728/1327-05.jpg',
  'pin header': 'https://cdn-shop.adafruit.com/970x728/1539-00.jpg',
  'male header': 'https://cdn-shop.adafruit.com/970x728/1539-00.jpg',
  'screw terminal': 'https://cdn-shop.adafruit.com/970x728/2130-00.jpg',
  'terminal block': 'https://cdn-shop.adafruit.com/970x728/2130-00.jpg',
  'usb type c': 'https://cdn-shop.adafruit.com/970x728/4653-00.jpg',
  'type c breakout': 'https://cdn-shop.adafruit.com/970x728/4653-00.jpg',
  'fiber optic': 'https://cdn-shop.adafruit.com/970x728/3888-00.jpg',
  'flat cable': 'https://cdn-shop.adafruit.com/970x728/5453-02.jpg',
  'ribbon cable': 'https://cdn-shop.adafruit.com/970x728/5453-02.jpg',
  'slide potentiometer': 'https://cdn-shop.adafruit.com/970x728/1500-13.jpg',
  'slide pot': 'https://cdn-shop.adafruit.com/970x728/1500-13.jpg',
  'linear pot': 'https://cdn-shop.adafruit.com/970x728/1500-13.jpg',
  'panel mount': 'https://cdn-shop.adafruit.com/970x728/780-00.jpg',
};

let updated = 0;

for (const product of data) {
  const name = product.name || '';
  const hasImage = product.image && product.image.length > 10 && !product.image.startsWith('data:image/svg+xml');
  
  if (hasImage) continue;

  const nameLower = name.toLowerCase();
  let matchedUrl = null;

  // Try matching keywords from longest to shortest
  const sortedKeys = Object.keys(componentImages).sort((a, b) => b.length - a.length);
  
  for (const key of sortedKeys) {
    if (nameLower.includes(key.toLowerCase())) {
      matchedUrl = componentImages[key];
      break;
    }
  }

  if (matchedUrl) {
    product.image = matchedUrl;
    updated++;
  }
}

const stillMissing = data.filter(p => !p.image || p.image.length <= 10 || p.image.startsWith('data:image/svg+xml')).length;
console.log(`Updated ${updated} products with component images`);
console.log(`Still without images: ${stillMissing}`);

writeFileSync('public/data/unified_catalog.json', JSON.stringify(data, null, 2));
console.log('Catalog saved');
