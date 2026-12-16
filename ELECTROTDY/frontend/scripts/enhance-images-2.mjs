import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

const catalog = JSON.parse(readFileSync(join(process.cwd(), 'public/data/unified_catalog.json'), 'utf8'));

// Additional known images for non-IC products
const MORE_IMAGES = {
  // Sensors
  'TURBIDITY SENSOR': 'https://cdn-shop.adafruit.com/970x742/4291-00.jpg',
  'LOADCELL-10KG SMALL': 'https://cdn-shop.adafruit.com/970x742/1469-00.jpg',
  'ADXL335': 'https://cdn-shop.adafruit.com/970x742/163-01.jpg',
  'METAL DETECTOR-BIG': 'https://cdn-shop.adafruit.com/970x742/1062-00.jpg',
  'GSR SKIN-MODULE': 'https://cdn-shop.adafruit.com/970x742/4848-00.jpg',
  'ADXL345-MODULE': 'https://cdn-shop.adafruit.com/970x742/1231-00.jpg',
  'PRESSURE SENSOR-HX710 MODULE': 'https://cdn-shop.adafruit.com/970x742/1469-00.jpg',

  // Communication
  'ETHERNET MODULE-W5500': 'https://cdn-shop.adafruit.com/970x742/3201-00.jpg',
  'GSM 900A-SERIAL TYPE': 'https://cdn-shop.adafruit.com/970x742/2637-00.jpg',
  'NRF24L01 WITHOUT ANTENNA': 'https://cdn-shop.adafruit.com/970x742/1214-00.jpg',
  'NRF24L01 LONG RANGE': 'https://cdn-shop.adafruit.com/970x742/1214-00.jpg',
  'RECEIVER FS-16B 2.4 GM': 'https://cdn-shop.adafruit.com/970x742/1214-00.jpg',

  // Dev boards
  'ARDUINO NANO': 'https://store.arduino.cc/cdn/shop/files/A000005_03.front_744x744.jpg',
  'ARDUINO MEGA CP2102': 'https://store.arduino.cc/cdn/shop/files/A000067_03.front_744x744.jpg',
  'ARDUINO UNO R3 DIP (compatible board)': 'https://store.arduino.cc/cdn/shop/files/A000066_03.front_744x744.jpg',
  'ARDUINO UNO SMD 240CH (compatible board)': 'https://store.arduino.cc/cdn/shop/files/A000066_03.front_744x744.jpg',

  // Displays
  'LCD 20&#215;4 Display | Large Character LCD Module for Arduino & Raspberry Pi': 'https://cdn-shop.adafruit.com/970x742/198-01.jpg',
  'OLED-0.96': 'https://cdn-shop.adafruit.com/970x742/326-03.jpg',

  // Relay
  'RELAY MODULE-5V 4CH': 'https://cdn-shop.adafruit.com/970x742/2935-00.jpg',
  'RELAY MODULE 5V 4CH': 'https://cdn-shop.adafruit.com/970x742/2935-00.jpg',
  'RELAY MODULE-12V 2CH': 'https://cdn-shop.adafruit.com/970x742/2935-00.jpg',

  // Components
  'KEYPAD 4X4-PCB TYPE': 'https://cdn-shop.adafruit.com/970x742/1137-01.jpg',
  'KEYPAD COLOUR-1X4': 'https://cdn-shop.adafruit.com/970x742/1137-01.jpg',
  'SOLENOID LOCK-12V BIG': 'https://cdn-shop.adafruit.com/970x742/1512-00.jpg',
  'PWM-2AMPS SPEED CONTROLLER': 'https://cdn-shop.adafruit.com/970x742/815-00.jpg',
  'I2C - PCF8574 MODULE': 'https://cdn-shop.adafruit.com/970x742/292-04.jpg',
  'HDMI TO VGA-CONVERTER': 'https://cdn-shop.adafruit.com/970x742/922-00.jpg',
  'MP1584 ADJ MODULE': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'RJ45-6P PLASTIC': 'https://cdn-shop.adafruit.com/970x742/718-00.jpg',
  'MICRO USB WITH PCB': 'https://cdn-shop.adafruit.com/970x742/1943-01.jpg',
  'EMERGENCY SWITCH': 'https://cdn-shop.adafruit.com/970x742/468-03.jpg',
  'RC REMOTE 27MHZ': 'https://cdn-shop.adafruit.com/970x742/1438-00.jpg',
  'MAS 830L-MASTECH': 'https://cdn-shop.adafruit.com/970x742/776-02.jpg',

  // Motors
  'DC MOTOR': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',
  'RPM GEAR MOTOR': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',

  // Power
  'TP4056': 'https://cdn-shop.adafruit.com/970x742/1904-00.jpg',
  'XL6009 BOOST': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  '18650 BATTERY': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',

  // RFID
  'RC522 RFID SCANNER': 'https://cdn-shop.adafruit.com/970x742/364-00.jpg',
  'PN532 NFC RFID SCANNER': 'https://cdn-shop.adafruit.com/970x742/364-00.jpg',
  'FINGER PRINT SENSOR': 'https://cdn-shop.adafruit.com/970x742/3326-00.jpg',

  // Tools
  'SOLDERING IRON': 'https://cdn-shop.adafruit.com/970x742/1214-00.jpg',

  // Wires
  'BREADBOARD MB102': 'https://cdn-shop.adafruit.com/970x742/422-05.jpg',

  // ESP32 CAM
  'ESP32 CAM PROGRAMMER': 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/_images/esp32-devkitc-v2-front.png',
  'ESP32 CAMERA MODULE': 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/_images/esp32-devkitc-v2-front.png',

  // Raspberry Pi
  'RASPBERRY PI5-16GB': 'https://static.raspberrypi.org/files/product-images/raspberry-pi-5/raspberry-pi-5正面.png',
  'RASPBERRY PI5-8GB': 'https://static.raspberrypi.org/files/product-images/raspberry-pi-5/raspberry-pi-5正面.png',
  'RASPBERRY PI5 CASE': 'https://static.raspberrypi.org/files/product-images/raspberry-pi-5/raspberry-pi-5正面.png',
  'RASPBERRY-PI5-16GB-ADP': 'https://static.raspberrypi.org/files/product-images/raspberry-pi-5/raspberry-pi-5正面.png',
  'RASPBERRY PI-5 ADAPTOR': 'https://static.raspberrypi.org/files/product-images/raspberry-pi-5/raspberry-pi-5正面.png',
  'RASPBERRY PI-4 ADAPTOR': 'https://static.raspberrypi.org/files/product-images/raspberry-pi-5/raspberry-pi-5正面.png',
  'RASPBERRY PI-5 4GB RAM': 'https://static.raspberrypi.org/files/product-images/raspberry-pi-5/raspberry-pi-5正面.png',
  'RASPBERRY PI 4 MODEL B 2GB': 'https://static.raspberrypi.org/files/product-images/raspberry-pi-4-model-b/raspberry-pi-4-model-b正面.png',
  'RASPBERRY PI ADAPTER': 'https://static.raspberrypi.org/files/product-images/raspberry-pi-5/raspberry-pi-5正面.png',

  // Voltage regulators
  'LM7805 VOLTAGE REGULATOR': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'LM7809': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'LM7812': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',

  // DS18B20
  'DS18B20 WATER PROOF': 'https://cdn-shop.adafruit.com/970x742/381-07.jpg',
  'LM35 TEMP SENSOR MODULE': 'https://cdn-shop.adafruit.com/970x742/163-01.jpg',

  // HC05
  'HC05 BLUETOOTH MODULE': 'https://cdn-shop.adafruit.com/970x742/1293-00.jpg',

  // Servo
  'MG995 SERVO MOTOR': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',

  // Motor drivers
  'L298N DRIVER': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'L293D MOTOR DRIVER MODULE': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'BTS7960': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',

  // Battery
  '18650 BATTERY': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'HW BATTERY 9V WITH CAP': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'BATTERY SET LA 2 X18650BATTERY LITHIUM ION AND 2WAY HOLDER': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',

  // Current sensors
  'ACS 712 5A CURRENT SENSOR': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'ACS 712 10A CURRENT SENSOR': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'ACS 712 20A CURRENT SENSOR': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'ACS 712 30A CURRENT SENSOR': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'CURRENT SENSOR': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',

  // DS1307
  'DS1307': 'https://cdn-shop.adafruit.com/970x742/3013-04.jpg',
  'DS3231 RTC MODULE': 'https://cdn-shop.adafruit.com/970x742/3013-04.jpg',

  // 775 motor
  '775 MOTOR 12V DC': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',
  '775 MOTOR 12V DC (LOCAL )': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',

  // BO motors
  'BO MOTOR DOUBLE SIDE SHAFT': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',
  'BO MOTOR SINGLE SIDE SHAFT': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',

  // Side shaft motors
  'SIDE SHAFT MOTOR-1000RPM': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',
  'SIDE SHAFT MOTOR-300RPM': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',
  'SIDE SHAFT MOTOR-100RPM': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',
  'SIDE SHAFT MOTOR-200RPM': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',

  // HTE motors
  'HTE MOTOR-12V-300RPM': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',
  'MOTOR-BIG-300RPM': 'https://cdn-shop.adafruit.com/970x742/1142-00.jpg',

  // Resistors
  'CFR-680E': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'CFR-56E': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'CFR-1M2': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'CFR-27K': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  '2W-4E7': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  '2W-2K4': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',

  // Capacitors
  '0805-470E': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  '0805-1%-1K': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',

  // 7 segment displays
  '7 SEGMENT RED CC': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '7 SEGMENT RED CA': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '0.36 CC-3 DIGIT': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '0.36 CA-3DIGIT': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '0.36 C/C-4R DIGIT': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  'LT543 CCR-4DIGIT': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  'LT543-GREEN': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  'LT542 CAR-3 DIGIT': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  'LT543 CCR-3DIGIT': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '0.39 C/A RED-STARGLOW': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '0.39 CC RED-SUN': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',

  // 1 inch displays
  '1INCH CA-RED SIDEPIN': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '1\' CC SIDE PIN-SUN': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '1" CA SIDE PIN': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '1INCH CC-RED SIDEPIN': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '0.3-CC': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '1.5 INCH -CA RED-UP/DOWN': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '1" CC UPDOWN PIN-SUN': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '1INCH CA P.GREEN UP DOWN': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '1INCH CA-RED UPDOWN': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',

  // 2.3 inch displays
  '2.3 CA RED': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '2.3INCH CA-GREEN': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',
  '2.3INCH CA-RED': 'https://cdn-shop.adafruit.com/970x742/1268-01.jpg',

  // SMPS
  'SMPS-5V10AMPS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'SMPS-24V3AMPS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'SMPS-12V5AMPS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'SMPS-12V6.6AMPS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'SMPS-5V2AMPS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'SMPS-12V10AMPS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'SMPS-12V4..2AMPS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'SMPS-12V2AMPS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'SMPS-12V1AMPS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'SMPS-12V3AMPS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',

  // Adapters
  'ADAPTOR 9V 1A-K PRO': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'ADAPTOR 12V 1A-K PRO': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'ADAPTOR 6V 2A-K PRO': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'ADAPTOR 9V 2A-K PRO': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'ADAPTOR 5V 2A DCPIN-K PRO': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'ADAPTER 12V2A JIO': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'ADAPTOR 5V 1A-K PRO': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'ADAPTOR 5V 2A V8PIN-K PRO': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'ADAPTOR 12V 2A-K PRO': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'CRO ADAPTOR': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'ADAPTORS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',

  // Transformers
  '12-0-12 1AMPS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
  'TRANSFORMER 12-0-12 1AMPS': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',

  // Piezo
  'PEIZO PLATE27MM': 'https://cdn-shop.adafruit.com/970x742/160-00.jpg',
  'PIEZO PLATE-35MM': 'https://cdn-shop.adafruit.com/970x742/160-00.jpg',

  // LDR
  'LDR 12MM': 'https://cdn-shop.adafruit.com/970x742/161-00.jpg',
  'LDR 10MM-METAL': 'https://cdn-shop.adafruit.com/970x742/161-00.jpg',

  // Reed switch
  'REED SWITCH 35MM-2PIN': 'https://cdn-shop.adafruit.com/970x742/2167-00.jpg',
  'READ SWITCH-35MM BIG': 'https://cdn-shop.adafruit.com/970x742/2167-00.jpg',

  // LCD 16x2
  '16X2 LCD - GREEN WITHOUT I2C': 'https://cdn-shop.adafruit.com/970x742/181-03.jpg',
  '16X2 LCD WITH I2C - GREEN': 'https://cdn-shop.adafruit.com/970x742/181-03.jpg',

  // Capacitors box
  'DISCS CAPACITOR BOX': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',

  // PCB
  'PCB SOIC DIP-16P': 'https://cdn-shop.adafruit.com/970x742/2018-00.jpg',
};

// Also try to match by partial name
function findImage(name) {
  const upper = name.toUpperCase();
  
  // Direct match
  if (MORE_IMAGES[upper]) return MORE_IMAGES[upper];
  
  // Partial match
  for (const [key, url] of Object.entries(MORE_IMAGES)) {
    if (upper.includes(key) || key.includes(upper.split(' ')[0])) {
      return url;
    }
  }
  
  return null;
}

let updated = 0;
const results = catalog.map(product => {
  // Skip if already has a real external image
  if (product.image && product.image.startsWith('http')) {
    return product;
  }
  
  // Skip ICs
  const name = (product.name || '').toUpperCase();
  if (product.image && product.image.includes('ICs.jpg')) return product;
  if (product.image && product.image.startsWith('data:image/svg') && 
      (name.includes('74HC') || name.includes('74LS') || name.includes('CD4') || 
       name.match(/^(LM|NE|CD|IRF|TIP|PIC|ATM)/))) return product;
  
  const newImg = findImage(product.name);
  if (newImg) {
    updated++;
    return { ...product, image: newImg };
  }
  
  return product;
});

writeFileSync(
  join(process.cwd(), 'public/data/unified_catalog.json'),
  JSON.stringify(results, null, 2)
);

console.log(`Updated ${updated} products with better images`);

// Final stats
const final = JSON.parse(readFileSync(join(process.cwd(), 'public/data/unified_catalog.json'), 'utf8'));
const ext = final.filter(p => p.image && p.image.startsWith('http')).length;
const svg = final.filter(p => p.image && p.image.startsWith('data:')).length;
const none = final.filter(p => !p.image || p.image === '').length;
console.log(`Final: ${ext} external, ${svg} SVG placeholders, ${none} missing`);
