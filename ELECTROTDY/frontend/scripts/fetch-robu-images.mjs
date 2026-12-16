import { readFileSync, writeFileSync } from 'fs';
import { execSync } from 'child_process';

const data = JSON.parse(readFileSync('public/data/unified_catalog.json', 'utf8'));

const sensorProducts = data.filter(p => {
  const hasImage = p.image && p.image.length > 10 && !p.image.startsWith('data:image/svg+xml');
  const name = (p.name || '').toLowerCase();
  const isSensor = name.includes('sensor') || name.includes('dht') || name.includes('hx711') ||
    name.includes('mlx90614') || name.includes('bmp') || name.includes('mpu') ||
    name.includes('buzzer') || name.includes('load cell') || name.includes('acs712') ||
    name.includes('potentiometer') || name.includes('relay') || name.includes('servo') ||
    name.includes('stepper') || name.includes('encoder') || name.includes('transducer') ||
    name.includes('current sensor') || name.includes('thermocouple') || name.includes('ir sensor') ||
    name.includes('ultrasonic') || name.includes('laser') || name.includes('joystick') ||
    name.includes('accelerometer') || name.includes('gyroscope') || name.includes('compass') ||
    name.includes('hygrometer') || name.includes('gauge') || name.includes('flow meter') ||
    name.includes('reed switch') || name.includes('tilt') || name.includes('ecg') ||
    name.includes('flex sensor') || name.includes('colour sensor') || name.includes('color sensor') ||
    name.includes('fuel level') || name.includes('capacitive soil') || name.includes('soil moisture') ||
    name.includes('hall effect') || name.includes('light sensor') || name.includes('ambient light') ||
    name.includes('water level') || name.includes('air quality');
  return !hasImage && isSensor;
});

console.log(`Found ${sensorProducts.length} sensor products without images`);

// Try fetching product pages from robu.in and extract og:image
function fetchRobuImage(slug) {
  try {
    const html = execSync(`curl -sL --max-time 5 "https://robu.in/product/${slug}/" 2>/dev/null`, { maxBuffer: 2 * 1024 * 1024 }).toString();
    const ogMatch = html.match(/property="og:image"\s+content="([^"]+)"/);
    if (ogMatch && ogMatch[1] && !ogMatch[1].includes('place-holder')) {
      return ogMatch[1];
    }
    // Try JSON-LD
    const ldMatch = html.match(/"image"\s*:\s*\["([^"]+)"/);
    if (ldMatch && ldMatch[1]) {
      return ldMatch[1];
    }
  } catch (e) {}
  return null;
}

// Known slug patterns for common sensors
const slugGuesses = {
  'DHT22 AM2302 Digital Temperature and Humidity Sensor': 'dht22-am2302-digital-temperature-humidity-sensor',
  'DHT11 Digital Temperature and Humidity Sensor': 'dht11-digital-temperature-humidity-sensor',
  'HX711 24-Bit Precision AD Converter Weighing Sensor': 'hx711-24-bit-precision-ad-converter-weighing-sensor',
  'HX711 AD Converter Module For Arduino': 'hx711-ad-converter-module-for-arduino',
  'MLX90614 Infrared Thermometer Contactless Temperature Sensor': 'mlx90614-contactless-infrared-temperature-sensor',
  'MLX90614 ESF DCS Contactless Temperature Sensor': 'mlx90614-contactless-infrared-temperature-sensor',
  'BMP280 Digital Temperature Pressure Sensor': 'bmp280-digital-temperature-pressure-sensor',
  'BMP180 Digital Temperature Pressure Sensor': 'bmp180-digital-barometric-pressure-sensor',
  'MPU6050 3 Axis Accelerometer Gyroscope Module': 'mpu6050-3-axis-accelerometer-gyroscope-module',
  'ACS712 20A Current Sensor Module': 'acs712-20a-current-sensor-module',
  'ACS712 5A Current Sensor Module': 'acs712-5a-current-sensor-module',
  'ACS712 30A Current Sensor Module': 'acs712-30a-current-sensor-module',
  'Ultrasonic Sensor HC-SR04 Distance Measuring Module': 'ultrasonic-sensor-hc-sr04',
  'HC-SR04 Ultrasonic Distance Sensor': 'ultrasonic-sensor-hc-sr04',
  'Active Buzzer 5V For Arduino': 'active-buzzer-5v-for-arduino',
  'Passive Buzzer 5V For Arduino': 'passive-buzzer-5v-for-arduino',
  '5V Relay Module For Arduino': '5v-relay-module-for-arduino',
  'SG90 Micro Servo Motor For Arduino': 'sg90-micro-servo-motor-for-arduino',
  'NEMA 17 Stepper Motor': 'nema-17-stepper-motor',
  'A4988 Stepper Motor Driver Module': 'a4988-stepper-motor-driver-module',
  'IR Proximity Sensor Module': 'ir-proximity-sensor-module',
  'Capacitive Soil Moisture Sensor V1.2': 'capacitive-soil-moisture-sensor-v1-2',
  'Soil Moisture Sensor Module': 'soil-moisture-sensor-module',
  'BH1750 Light Sensor Module': 'bh1750-light-sensor-module',
  'TCS34725 Color Sensor Module': 'tcs34725-color-sensor-module',
  'Analog Joystick Module For Arduino': 'analog-joystick-module',
  'Laser Sensor Module': 'laser-sensor-module',
  'MAX6675 Thermocouple Module': 'max6675-thermocouple-module',
  'Reed Switch Module': 'reed-switch-module',
  'Tilt Sensor Module': 'tilt-sensor-module',
  'Rotary Encoder Module': 'rotary-encoder-module',
  'MQ2 Gas Sensor Module': 'mq2-gas-sensor-module',
  'MQ135 Gas Sensor Module': 'mq135-gas-sensor-module',
  'AD8232 ECG Sensor Module': 'ad8232-ecg-sensor-module',
  'AD8232 ECG Heart Rate Monitor Sensor': 'ad8232-ecg-sensor-module',
  'LM35 Temperature Sensor': 'lm35-temperature-sensor',
  'DS18B20 Waterproof Temperature Sensor': 'ds18b20-waterproof-temperature-sensor',
  'ADXL345 Accelerometer Sensor Module': 'adxl345-accelerometer-sensor-module',
  'Load Cell 1kg': 'load-cell-1kg',
  'Load Cell 5kg': 'load-cell-5kg',
  'Load Cell 10kg': 'load-cell-10kg',
  'Flex Sensor 4.5 inch': 'flex-sensor-4-5-inch',
  'Water Level Sensor Module': 'water-level-sensor-module',
  'TCS3200 Color Sensor Module': 'tcs3200-color-sensor-module',
};

// Test with a few known products first
console.log('\n--- Testing known slugs ---');
for (const [name, slug] of Object.entries(slugGuesses).slice(0, 5)) {
  const img = fetchRobuImage(slug);
  console.log(`${name}: ${img || 'NOT FOUND'}`);
}
