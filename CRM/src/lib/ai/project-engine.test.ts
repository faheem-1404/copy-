import { describe, expect, it } from 'vitest'
import { checkCompatibility, getProjectPlan, type DeviceEvidence } from './project-engine'
import { executeProjectRecommendation } from './tools/recommend-project'

describe('grounded project recommendations and compatibility', () => {
  it('provides role-based plans for the supported projects without asserting product facts', () => {
    const projects = ['smart_irrigation', 'obstacle_robot', 'weather_station', 'home_automation', 'smart_dustbin', 'raspberry_pi_vision', 'wireless_sensor_network', 'plant_monitoring']
    for (const project of projects) {
      const result = executeProjectRecommendation({ project })
      expect(result.ok).toBe(true)
      expect(result.data?.status).toBe('requirements_plan')
      expect(result.data?.roles).toBeTruthy()
      expect(result.data?.instruction).toContain('No price or stock is asserted')
    }
  })

  it('requires human clarification for unsupported projects', () => {
    expect(executeProjectRecommendation({ project: 'autonomous_drone' }).ok).toBe(false)
    expect(getProjectPlan('autonomous_drone')).toBeNull()
  })

  it('reports unknown when sourced specifications are absent', () => {
    expect(checkCompatibility({}).status).toBe('unknown')
  })

  it('flags a documented 5V peripheral as unsafe for a 3.3V-tolerant controller without a level shifter', () => {
    const controller: DeviceEvidence = {
      logicVoltage: { value: 3.3, source: 'controller datasheet', verified: true },
      inputTolerance: { value: 3.3, source: 'controller datasheet absolute maximum', verified: true },
      interfaces: { value: ['I2C'], source: 'controller datasheet', verified: true },
      maxCurrentMa: { value: 20, source: 'controller datasheet', verified: true },
    }
    const peripheral: DeviceEvidence = {
      logicVoltage: { value: 5, source: 'sensor datasheet', verified: true },
      interfaces: { value: ['I2C'], source: 'sensor datasheet', verified: true },
      operatingCurrentMa: { value: 10, source: 'sensor datasheet', verified: true },
    }
    const result = checkCompatibility({ controller, peripheral })
    expect(result.status).toBe('incompatible')
    expect(result.checks.find((item) => item.check === 'logic_voltage')?.status).toBe('fail')
    expect(result.checks.find((item) => item.check === 'interface')?.status).toBe('pass')
  })

  it('recognizes a shared interface and current within a documented limit', () => {
    const result = checkCompatibility({
      controller: {
        logicVoltage: { value: 3.3, source: 'board datasheet', verified: true },
        inputTolerance: { value: 3.3, source: 'board datasheet', verified: true },
        interfaces: { value: ['I2C', 'SPI'], source: 'board datasheet', verified: true },
        maxCurrentMa: { value: 100, source: 'driver datasheet', verified: true },
        supplyCurrentMa: { value: 200, source: 'supply datasheet', verified: true },
        supplyVoltage: { value: [3.3, 5], source: 'supply datasheet', verified: true },
        gpioCount: { value: 8, source: 'board pinout', verified: true },
        connectors: { value: ['JST-PH'], source: 'board datasheet', verified: true },
      },
      peripheral: {
        logicVoltage: { value: 3.3, source: 'module datasheet', verified: true },
        interfaces: { value: ['I2C'], source: 'module datasheet', verified: true },
        operatingCurrentMa: { value: 25, source: 'module datasheet', verified: true },
        operatingVoltage: { value: [3, 3.6], source: 'module datasheet', verified: true },
        gpioRequired: { value: 2, source: 'module pinout', verified: true },
        connectors: { value: ['JST-PH'], source: 'module datasheet', verified: true },
      },
    })
    expect(result.status).toBe('compatible')
  })

  it('flags non-overlapping documented power ranges and insufficient GPIO', () => {
    const result = checkCompatibility({
      controller: {
        logicVoltage: { value: 3.3, source: 'board datasheet', verified: true },
        inputTolerance: { value: 3.3, source: 'board datasheet', verified: true },
        interfaces: { value: ['I2C'], source: 'board datasheet', verified: true },
        maxCurrentMa: { value: 100, source: 'driver datasheet', verified: true },
        supplyVoltage: { value: [3.3, 5], source: 'supply datasheet', verified: true },
        gpioCount: { value: 2, source: 'board pinout', verified: true },
      },
      peripheral: {
        logicVoltage: { value: 3.3, source: 'module datasheet', verified: true },
        interfaces: { value: ['I2C'], source: 'module datasheet', verified: true },
        operatingVoltage: { value: [9, 12], source: 'motor datasheet', verified: true },
        gpioRequired: { value: 3, source: 'module pinout', verified: true },
      },
    })
    expect(result.status).toBe('incompatible')
    expect(result.checks.find((item) => item.check === 'power_voltage')?.status).toBe('fail')
    expect(result.checks.find((item) => item.check === 'gpio_capacity')?.status).toBe('fail')
  })
})
