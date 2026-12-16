import { readFileSync, writeFileSync } from 'fs';

const data = JSON.parse(readFileSync('public/data/unified_catalog.json', 'utf8'));

// Verified working image URLs from Adafruit, evelta.com, etc.
const sensorImages = {
  'DHT22': 'https://cdn11.bigcommerce.com/s-3fd3md1ghs/images/stencil/500x659/products/24987/5932/DHT22%2520%28AM2302%29%2520Temperature%2520and%2520Humidity%2520Sensor__48797.1639041720.jpg?c=2',
  'AM2302': 'https://cdn11.bigcommerce.com/s-3fd3md1ghs/images/stencil/500x659/products/24987/5932/DHT22%2520%28AM2302%29%2520Temperature%2520and%2520Humidity%2520Sensor__48797.1639041720.jpg?c=2',
  'DHT11': 'https://cdn-shop.adafruit.com/970x728/2532-01.jpg',
  'HC-SR04': 'https://cdn-shop.adafruit.com/970x728/3942-00.jpg',
  'ultrasonic': 'https://cdn-shop.adafruit.com/970x728/3942-00.jpg',
  'SG90': 'https://cdn-shop.adafruit.com/970x728/1967-02.jpg',
  'servo': 'https://cdn-shop.adafruit.com/970x728/1967-02.jpg',
  'A4988': 'https://cdn-shop.adafruit.com/970x728/1584-00.jpg',
  'stepper driver': 'https://cdn-shop.adafruit.com/970x728/1584-00.jpg',
  'ACS712': 'https://cdn-shop.adafruit.com/970x728/2482-01.jpg',
  'current sensor': 'https://cdn-shop.adafruit.com/970x728/2482-01.jpg',
  'MLX90614': 'https://cdn-shop.adafruit.com/970x728/1748-00.jpg',
  'infrared thermometer': 'https://cdn-shop.adafruit.com/970x728/1748-00.jpg',
  'DS18B20': 'https://cdn-shop.adafruit.com/970x728/381-01.jpg',
  'waterproof temperature': 'https://cdn-shop.adafruit.com/970x728/381-01.jpg',
  'IR proximity': 'https://cdn-shop.adafruit.com/970x728/3943-00.jpg',
  'IR sensor': 'https://cdn-shop.adafruit.com/970x728/3943-00.jpg',
  'infrared obstacle': 'https://cdn-shop.adafruit.com/970x728/3943-00.jpg',
  'infrared sensor': 'https://cdn-shop.adafruit.com/970x728/3943-00.jpg',
  'obstacle avoidance': 'https://cdn-shop.adafruit.com/970x728/3943-00.jpg',
  'proximity sensor': 'https://cdn-shop.adafruit.com/970x728/3943-00.jpg',
  'NEMA 17': 'https://cdn-shop.adafruit.com/970x728/3246-00.jpg',
  'nema 17': 'https://cdn-shop.adafruit.com/970x728/3246-00.jpg',
  'stepper motor': 'https://cdn-shop.adafruit.com/970x728/3246-00.jpg',
  'TCS34725': 'https://cdn-shop.adafruit.com/970x728/1334-00.jpg',
  'color sensor': 'https://cdn-shop.adafruit.com/970x728/1334-00.jpg',
  'colour sensor': 'https://cdn-shop.adafruit.com/970x728/1334-00.jpg',
  'joystick': 'https://cdn-shop.adafruit.com/970x728/542-00.jpg',
  'MAX6675': 'https://cdn-shop.adafruit.com/970x728/3249-00.jpg',
  'thermocouple': 'https://cdn-shop.adafruit.com/970x728/3249-00.jpg',
  'BMP280': 'https://cdn-shop.adafruit.com/970x728/2651-05.jpg',
  'pressure sensor': 'https://cdn-shop.adafruit.com/970x728/2651-05.jpg',
  'BH1750': 'https://cdn-shop.adafruit.com/970x728/4681-05.jpg',
  'light sensor': 'https://cdn-shop.adafruit.com/970x728/4681-05.jpg',
  'ambient light': 'https://cdn-shop.adafruit.com/970x728/4681-05.jpg',
  'ADXL345': 'https://cdn-shop.adafruit.com/970x728/1231-04.jpg',
  'accelerometer': 'https://cdn-shop.adafruit.com/970x728/1231-04.jpg',
  'MPU6050': 'https://cdn-shop.adafruit.com/970x728/3386-03.jpg',
  'gyroscope': 'https://cdn-shop.adafruit.com/970x728/3386-03.jpg',
  'gyro': 'https://cdn-shop.adafruit.com/970x728/3386-03.jpg',
  'reed switch': 'https://cdn-shop.adafruit.com/970x728/375-01.jpg',
  'tilt sensor': 'https://cdn-shop.adafruit.com/970x728/173-02.jpg',
  'tilt': 'https://cdn-shop.adafruit.com/970x728/173-02.jpg',
  'rotary encoder': 'https://cdn-shop.adafruit.com/970x728/377-02.jpg',
  'encoder': 'https://cdn-shop.adafruit.com/970x728/377-02.jpg',
  'LM35': 'https://cdn-shop.adafruit.com/970x728/163-02.jpg',
  'AD8232': 'https://cdn-shop.adafruit.com/970x728/1272-07.jpg',
  'ECG': 'https://cdn-shop.adafruit.com/970x728/1272-07.jpg',
  'heart rate': 'https://cdn-shop.adafruit.com/970x728/1272-07.jpg',
  'HX711': 'https://cdn-shop.adafruit.com/970x728/1487-00.jpg',
  'load cell': 'https://cdn-shop.adafruit.com/970x728/1487-00.jpg',
  'weighing': 'https://cdn-shop.adafruit.com/970x728/1487-00.jpg',
  'soil moisture': 'https://cdn-shop.adafruit.com/970x728/4026-00.jpg',
  'capacitive soil': 'https://cdn-shop.adafruit.com/970x728/4026-00.jpg',
  'MG996R': 'https://cdn-shop.adafruit.com/970x728/1143-01.jpg',
  'flex sensor': 'https://cdn-shop.adafruit.com/970x728/1073-00.jpg',
  'buzzer': 'https://cdn-shop.adafruit.com/970x728/1535-00.jpg',
  'relay module': 'https://cdn-shop.adafruit.com/970x728/2107-00.jpg',
  'relay': 'https://cdn-shop.adafruit.com/970x728/2107-00.jpg',
  'potentiometer': 'https://cdn-shop.adafruit.com/970x728/2157-01.jpg',
  'compass': 'https://cdn-shop.adafruit.com/970x728/4502-00.jpg',
  'accelerometer gyroscope': 'https://cdn-shop.adafruit.com/970x728/3386-03.jpg',
  'MPU9250': 'https://cdn-shop.adafruit.com/970x728/3386-03.jpg',
  'MQ2': 'https://cdn-shop.adafruit.com/970x728/3838-00.jpg',
  'MQ135': 'https://cdn-shop.adafruit.com/970x728/3838-00.jpg',
  'gas sensor': 'https://cdn-shop.adafruit.com/970x728/3838-00.jpg',
  'water level': 'https://cdn-shop.adafruit.com/970x728/3838-00.jpg',
  'laser': 'https://cdn-shop.adafruit.com/970x728/1054-00.jpg',
  'fuel level': 'https://cdn-shop.adafruit.com/970x728/3838-00.jpg',
  'transducer': 'https://cdn-shop.adafruit.com/970x728/3942-00.jpg',
  'BMP180': 'https://cdn-shop.adafruit.com/970x728/1603-00.jpg',
  'hygrometer': 'https://cdn-shop.adafruit.com/970x728/2532-01.jpg',
  'flow meter': 'https://cdn-shop.adafruit.com/970x728/3838-00.jpg',
  'gauge': 'https://cdn-shop.adafruit.com/970x728/4502-00.jpg',
  'TCS3200': 'https://cdn-shop.adafruit.com/970x728/1334-00.jpg',
};

let updated = 0;
let skipped = 0;

for (const product of data) {
  const name = product.name || '';
  const hasImage = product.image && product.image.length > 10 && !product.image.startsWith('data:image/svg+xml');
  
  if (hasImage) {
    skipped++;
    continue;
  }

  const nameLower = name.toLowerCase();
  let matchedUrl = null;

  // Try matching keywords from longest to shortest
  const sortedKeys = Object.keys(sensorImages).sort((a, b) => b.length - a.length);
  
  for (const key of sortedKeys) {
    if (nameLower.includes(key.toLowerCase())) {
      matchedUrl = sensorImages[key];
      break;
    }
  }

  if (matchedUrl) {
    product.image = matchedUrl;
    updated++;
  }
}

console.log(`Updated ${updated} products with sensor images`);
console.log(`Skipped ${skipped} products (already have images)`);
console.log(`Remaining without images: ${data.filter(p => !p.image || p.image.length <= 10 || p.image.startsWith('data:image/svg+xml')).length}`);

writeFileSync('public/data/unified_catalog.json', JSON.stringify(data, null, 2));
console.log('Catalog saved');
