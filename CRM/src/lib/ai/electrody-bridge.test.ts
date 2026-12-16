import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  clearCatalogCache,
  getOwnerPhone,
  lookupOrderInElectrody,
  lookupCatalogMatches,
  lookupCatalogPrice,
  matchCatalogItems,
  normalizeHardwareName,
  resolveStockStatus,
  searchCatalogMatches,
} from './electrody-bridge'

const SAMPLE_CATALOG = [
  {
    id: 'om-esp32wroom',
    sku: 'ETD-ESP32-WROOM',
    name: 'ESP32-WROOM-32 Development Board',
    price: 380,
    inStock: true,
    stockQuantity: 14,
    category: 'Microcontrollers',
    enabled: true,
  },
  {
    id: 'om-esp32s3',
    sku: 'ETD-ESP32-S3',
    name: 'ESP32-S3 DevKitC-1',
    price: 650,
    inStock: true,
    stockQuantity: 6,
    category: 'Microcontrollers',
    enabled: true,
  },
  {
    id: 'om-esp32cam',
    sku: 'ETD-ESP32-CAM',
    name: 'ESP32-CAM WiFi Bluetooth Camera Module',
    price: 520,
    inStock: false,
    stockQuantity: 0,
    category: 'Microcontrollers',
    enabled: true,
  },
  {
    id: 'om-ds18b20',
    sku: 'ETD-DS18B20',
    name: 'DS18B20 Waterproof Temperature Sensor',
    price: 120,
    category: 'Sensors',
    enabled: true,
  },
  {
    id: 'om-lm35',
    sku: 'ETD-LM35',
    name: 'LM35 Precision Temperature Sensor',
    price: 75,
    inStock: true,
    stockQuantity: 25,
    category: 'Sensors',
    enabled: true,
  },
  {
    id: 'om-tb6612',
    sku: 'ETD-TB6612',
    name: 'TB6612FNG Dual Motor Driver',
    price: 190,
    inStock: true,
    stockQuantity: 10,
    category: 'Motor Drivers',
    enabled: true,
  },
  {
    id: 'om-l298n',
    sku: 'ETD-L298N',
    name: 'L298N Motor Driver Module',
    price: 145,
    inStock: true,
    stockQuantity: 20,
    category: 'Motor Drivers',
    enabled: true,
  },
]

beforeEach(() => {
  clearCatalogCache()
  vi.stubEnv('ELECTRODY_API_BASE', 'https://core.example.test')
  vi.stubEnv('ELEVENLABS_TOOL_SECRET', '')
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('explicit deployment configuration', () => {
  it('makes no catalog or order request without an explicit target, even with a tool secret', async () => {
    vi.stubEnv('ELECTRODY_API_BASE', '   ')
    vi.stubEnv('ELEVENLABS_TOOL_SECRET', 'test-only-secret')
    expect(await lookupCatalogMatches('esp32')).toEqual([])
    expect(await lookupOrderInElectrody('test-order')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not reuse cached catalog data after the target is removed', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => SAMPLE_CATALOG } as Response)
    expect(await lookupCatalogMatches('esp32')).not.toEqual([])
    vi.stubEnv('ELECTRODY_API_BASE', '')
    expect(await lookupCatalogMatches('esp32')).toEqual([])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not reuse another deployment catalog when the new target fails', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => SAMPLE_CATALOG } as Response)
    expect(await lookupCatalogMatches('esp32')).not.toEqual([])
    vi.stubEnv('ELECTRODY_API_BASE', 'https://another-core.example.test')
    vi.mocked(fetch).mockRejectedValueOnce(new Error('unavailable'))
    expect(await lookupCatalogMatches('esp32')).toEqual([])
  })

  it('requires an explicitly configured notification recipient', () => {
    vi.stubEnv('ELECTRODY_OWNER_PHONE', '')
    expect(getOwnerPhone()).toBe('')
    vi.stubEnv('ELECTRODY_OWNER_PHONE', '+1 (202) 555-0100')
    expect(getOwnerPhone()).toBe('12025550100')
  })
})

describe('normalizeHardwareName', () => {
  it('preserves ESP32-WROOM-32 identity instead of replacing with generic synonym', () => {
    const normalized = normalizeHardwareName('ESP32-WROOM-32 Development Board')
    expect(normalized).toContain('esp32-wroom-32')
    expect(normalized).toContain('development board')
    expect(normalized).toContain('esp32')
    expect(normalized).toContain('devkit')
  })

  it('does not cross-link unrelated motor drivers', () => {
    const tb = normalizeHardwareName('TB6612FNG Dual Motor Driver')
    const l298 = normalizeHardwareName('L298N Motor Driver Module')
    expect(tb).not.toContain('l298n')
    expect(l298).not.toContain('tb6612')
  })
})

describe('resolveStockStatus', () => {
  it('never treats unknown stock as in_stock', () => {
    expect(resolveStockStatus({})).toBe('unknown')
    expect(resolveStockStatus({ inStock: undefined, stockQuantity: null })).toBe('unknown')
  })

  it('distinguishes in_stock and out_of_stock accurately', () => {
    expect(resolveStockStatus({ inStock: true, stockQuantity: 5 })).toBe('in_stock')
    expect(resolveStockStatus({ inStock: false, stockQuantity: 0 })).toBe('out_of_stock')
    expect(resolveStockStatus({ stockQuantity: 0 })).toBe('out_of_stock')
  })
})

describe('matchCatalogItems & multi-match retrieval', () => {
  it('matches ESP32-WROOM-32 when searching for "esp32"', () => {
    const matches = matchCatalogItems(SAMPLE_CATALOG, 'esp32', 5)
    expect(matches.length).toBeGreaterThanOrEqual(2)
    expect(matches.some((m) => m.sku === 'ETD-ESP32-WROOM')).toBe(true)
    expect(matches.some((m) => m.sku === 'ETD-ESP32-S3')).toBe(true)
  })

  it('returns multiple variants for disambiguation (e.g. temperature sensor)', () => {
    const matches = matchCatalogItems(SAMPLE_CATALOG, 'temperature sensor', 5)
    expect(matches.length).toBe(2)
    const skus = matches.map((m) => m.sku)
    expect(skus).toContain('ETD-DS18B20')
    expect(skus).toContain('ETD-LM35')
  })

  it('preserves unknown stock as unknown (inStock: false) rather than in_stock', () => {
    const matches = matchCatalogItems(SAMPLE_CATALOG, 'ds18b20', 5)
    expect(matches).toHaveLength(1)
    expect(matches[0].stockStatus).toBe('unknown')
    expect(matches[0].inStock).toBe(false)
  })

  it('returns not_found with empty matches and no invented price for unknown products', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => SAMPLE_CATALOG,
      }),
    )

    const result = await searchCatalogMatches('quantum flux capacitor 9000', 5)
    expect(result.status).toBe('not_found')
    expect(result.matches).toEqual([])
    expect(await lookupCatalogPrice('quantum flux capacitor 9000')).toBeNull()
  })

  it('lookupCatalogMatches returns multiple candidates from live catalog', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => SAMPLE_CATALOG,
      }),
    )

    const matches = await lookupCatalogMatches('esp32', 5)
    expect(matches.length).toBeGreaterThanOrEqual(2)
  })

  it('strips punctuation in queries like "bme280?", "ESP32-CAM.", and "HC-SR04!"', () => {
    const extended = [
      ...SAMPLE_CATALOG,
      {
        id: 'om-bme280',
        sku: 'ETD-BME280',
        name: 'BME280 Pressure Temperature Humidity Sensor',
        price: 210,
        inStock: true,
        stockQuantity: 12,
        category: 'Sensors',
        enabled: true,
      },
      {
        id: 'om-hcsr04',
        sku: 'ETD-HCSR04',
        name: 'HC-SR04 Ultrasonic Sensor',
        price: 65,
        inStock: true,
        stockQuantity: 30,
        category: 'Sensors',
        enabled: true,
      },
    ]
    expect(matchCatalogItems(extended, 'bme280?', 5)[0]?.sku).toBe('ETD-BME280')
    expect(matchCatalogItems(extended, 'ESP32-CAM.', 5)[0]?.sku).toBe('ETD-ESP32-CAM')
    expect(matchCatalogItems(extended, 'HC-SR04!', 5)[0]?.sku).toBe('ETD-HCSR04')
  })
})
