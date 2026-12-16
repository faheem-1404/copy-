import { describe, it, expect } from 'vitest'
import { parseBom, parseQuantity, normalizeComponentName } from './bom-parser'

describe('bom-parser', () => {
  it('preserves BOM quantities and component identities without collapsing variants', () => {
    const items = parseBom('5 ESP32, 2 x HC-SR04, 3 x BME280, 2 L298N motor driver')
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ component: 'ESP32', qty: 5 }),
        expect.objectContaining({ component: 'HC-SR04', qty: 2 }),
        expect.objectContaining({ component: 'BME280', qty: 3 }),
        expect.objectContaining({ component: 'L298N motor driver', qty: 2 }),
      ]),
    )
  })

  it('does not interpret ESP32-WROOM-32 as qty 32 and preserves ESP32-CAM / JSN-SR04T / TB6612FNG / Waterproof DS18B20', () => {
    expect(parseBom('ESP32-WROOM-32')).toEqual([
      expect.objectContaining({ component: 'ESP32-WROOM-32', qty: 1 }),
    ])
    expect(parseBom('bro ESP32-CAM iruka?')).toEqual([
      expect.objectContaining({ component: 'ESP32-CAM', qty: 1 }),
    ])
    expect(parseBom('Do you have BME280 sensor?')).toEqual([
      expect.objectContaining({ component: 'BME280 sensor', qty: 1 }),
    ])
    expect(parseBom('JSN-SR04T waterproof ultrasonic sensor')).toEqual([
      expect.objectContaining({ component: 'JSN-SR04T waterproof ultrasonic sensor', qty: 1 }),
    ])
    expect(parseBom('TB6612FNG motor driver')).toEqual([
      expect.objectContaining({ component: 'TB6612FNG motor driver', qty: 1 }),
    ])
    expect(parseBom('Waterproof DS18B20')).toEqual([
      expect.objectContaining({ component: 'Waterproof DS18B20', qty: 1 }),
    ])
  })

  it('handles Unicode multiplication × and Tamil numerals', () => {
    expect(parseQuantity('ESP32 ×3')).toBe(3)
    expect(parseQuantity('௫ esp32')).toBe(5)
  })

  it('normalizes common variants without losing component identity', () => {
    expect(normalizeComponentName('esp-32')).toBe('ESP32')
    expect(normalizeComponentName('ESP32-CAM')).toBe('ESP32-CAM')
    expect(normalizeComponentName('HC-SR04')).toBe('HC-SR04')
  })

  it('skips delivery date and time slot lines', () => {
    const items = parseBom('2 ESP32, delivery: tomorrow, 2-4 PM')
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ component: 'ESP32', qty: 2 })
  })
})
