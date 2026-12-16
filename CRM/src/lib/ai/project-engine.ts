export type ProjectKind = 'smart_irrigation' | 'obstacle_robot' | 'weather_station' | 'home_automation' | 'smart_dustbin' | 'raspberry_pi_vision' | 'wireless_sensor_network' | 'plant_monitoring'

export type ProjectPlan = {
  project: ProjectKind
  title: string
  roles: Array<{ role: string; purpose: string; catalogQuery: string; optional?: boolean }>
  questions: string[]
  evidenceLimit: string
}

const plans: Record<ProjectKind, Omit<ProjectPlan, 'project'>> = {
  smart_irrigation: { title: 'Smart irrigation', roles: [
    { role: 'controller', purpose: 'Read sensors and control the system', catalogQuery: 'microcontroller development board' },
    { role: 'soil_sensor', purpose: 'Measure soil moisture', catalogQuery: 'soil moisture sensor' },
    { role: 'pump_or_valve', purpose: 'Move or control water', catalogQuery: 'water pump or solenoid valve' },
    { role: 'driver', purpose: 'Switch the pump or valve safely', catalogQuery: 'motor relay driver module' },
    { role: 'power', purpose: 'Power controller and load', catalogQuery: 'regulated power supply' },
  ], questions: ['What water flow or pressure is needed?', 'What voltage and current does the pump or valve require?', 'Is the installation outdoors?'], evidenceLimit: 'Role suggestions only. Confirm sensor, load, enclosure, and power ratings from verified datasheets.' },
  obstacle_robot: { title: 'Obstacle-avoiding robot', roles: [
    { role: 'controller', purpose: 'Read distance sensors and control motion', catalogQuery: 'microcontroller development board' },
    { role: 'distance_sensor', purpose: 'Detect obstacles', catalogQuery: 'distance sensor ultrasonic infrared' },
    { role: 'motor_driver', purpose: 'Drive the selected motors', catalogQuery: 'dual motor driver module' },
    { role: 'motors', purpose: 'Move the robot', catalogQuery: 'DC geared motor' },
    { role: 'power_and_chassis', purpose: 'Support the motors and electronics', catalogQuery: 'robot chassis battery holder' },
  ], questions: ['What motor voltage and stall current are required?', 'What speed and chassis size do you need?', 'What battery runtime is expected?'], evidenceLimit: 'Do not select a driver or battery until motor voltage/current and battery configuration are verified.' },
  weather_station: { title: 'Weather station', roles: [
    { role: 'controller', purpose: 'Collect measurements', catalogQuery: 'microcontroller development board' },
    { role: 'environmental_sensor', purpose: 'Measure requested weather values', catalogQuery: 'temperature humidity pressure sensor' },
    { role: 'communications', purpose: 'Send readings to the chosen receiver', catalogQuery: 'wireless communication module' },
    { role: 'power_and_enclosure', purpose: 'Power and protect the station', catalogQuery: 'power supply weatherproof enclosure' },
  ], questions: ['Which readings are required?', 'How often should readings be sent?', 'What communication range and outdoor rating are needed?'], evidenceLimit: 'Sensor ranges, accuracy, bus, and environmental rating must come from verified product evidence.' },
  home_automation: { title: 'Home automation', roles: [
    { role: 'controller', purpose: 'Run automation logic', catalogQuery: 'microcontroller development board' },
    { role: 'sensors', purpose: 'Detect the requested home conditions', catalogQuery: 'home automation sensor module' },
    { role: 'switching', purpose: 'Switch the specified load', catalogQuery: 'relay switching module' },
    { role: 'communications_and_power', purpose: 'Connect and power the system', catalogQuery: 'wireless module regulated power supply' },
  ], questions: ['Which loads will be switched and at what mains/load rating?', 'Which wireless protocol is required?', 'Should the system work without internet?'], evidenceLimit: 'Mains switching requires explicit voltage/current ratings, isolation evidence, and qualified installation.' },
  smart_dustbin: { title: 'Smart dustbin', roles: [
    { role: 'controller', purpose: 'Read sensors and control the lid', catalogQuery: 'microcontroller development board' },
    { role: 'proximity_sensor', purpose: 'Detect a user or fill level', catalogQuery: 'distance sensor infrared proximity sensor' },
    { role: 'actuator_and_driver', purpose: 'Move the lid', catalogQuery: 'servo motor driver module' },
    { role: 'power_and_enclosure', purpose: 'Power and protect the mechanism', catalogQuery: 'regulated power supply enclosure' },
  ], questions: ['What lid mass and opening angle are required?', 'Will the bin be used indoors or outdoors?', 'What battery runtime is expected?'], evidenceLimit: 'Actuator torque, current, and mechanical fit are unknown until specifications are supplied.' },
  raspberry_pi_vision: { title: 'Raspberry Pi computer vision', roles: [
    { role: 'single_board_computer', purpose: 'Run the vision workload', catalogQuery: 'Raspberry Pi single board computer' },
    { role: 'camera', purpose: 'Capture images or video', catalogQuery: 'Raspberry Pi camera module' },
    { role: 'power_and_storage', purpose: 'Power the board and store the operating system/data', catalogQuery: 'Raspberry Pi power supply microSD card' },
    { role: 'cooling_and_case', purpose: 'Manage heat and protect the board', catalogQuery: 'Raspberry Pi heatsink case' },
  ], questions: ['Which board generation and camera interface are required?', 'What resolution, frame rate, and vision workload?', 'What storage and operating conditions?'], evidenceLimit: 'Board compatibility, camera interface, power supply, and thermal needs must match the exact board revision.' },
  wireless_sensor_network: { title: 'Wireless sensor network', roles: [
    { role: 'sensor_node', purpose: 'Collect measurements at each location', catalogQuery: 'low power microcontroller sensor node' },
    { role: 'sensors', purpose: 'Measure the requested values', catalogQuery: 'environment sensor module' },
    { role: 'radio', purpose: 'Communicate between nodes and gateway', catalogQuery: 'wireless transceiver module' },
    { role: 'gateway_and_power', purpose: 'Receive data and power the network', catalogQuery: 'wireless gateway power supply battery' },
  ], questions: ['How many nodes, what range, and what data rate?', 'Which radio protocol and legal region?', 'What battery life and gateway connectivity?'], evidenceLimit: 'Radio range, protocol, antenna, and power claims require source-backed specifications.' },
  plant_monitoring: { title: 'Plant monitoring', roles: [
    { role: 'controller', purpose: 'Collect readings and report them', catalogQuery: 'microcontroller development board' },
    { role: 'soil_and_environment_sensors', purpose: 'Measure soil and ambient conditions', catalogQuery: 'soil moisture temperature humidity sensor' },
    { role: 'communications', purpose: 'Send readings to the user or gateway', catalogQuery: 'wireless communication module' },
    { role: 'optional_irrigation', purpose: 'Automate watering if requested', catalogQuery: 'water pump relay driver module', optional: true },
    { role: 'power_and_enclosure', purpose: 'Power and protect the system', catalogQuery: 'regulated power supply enclosure' },
  ], questions: ['Which plants and measurements matter?', 'Do you want monitoring only or automated watering?', 'What connectivity and power source are available?'], evidenceLimit: 'Choose sensors and watering hardware only after environment, power, and load details are known.' },
}

export function getProjectPlan(project: string): ProjectPlan | null {
  if (!Object.hasOwn(plans, project)) return null
  const kind = project as ProjectKind
  return { project: kind, ...plans[kind] }
}

export type VerifiedSpec<T extends number | string | Array<number | string>> = { value: T; source: string; verified: true }
export type DeviceEvidence = {
  logicVoltage?: VerifiedSpec<number>
  inputTolerance?: VerifiedSpec<number>
  operatingVoltage?: VerifiedSpec<number[]>
  operatingCurrentMa?: VerifiedSpec<number>
  maxCurrentMa?: VerifiedSpec<number>
  interfaces?: VerifiedSpec<string[]>
  gpioCount?: VerifiedSpec<number>
  gpioRequired?: VerifiedSpec<number>
  connectors?: VerifiedSpec<string[]>
  supplyVoltage?: VerifiedSpec<number[]>
  supplyCurrentMa?: VerifiedSpec<number>
}

export function checkCompatibility(input: { controller?: DeviceEvidence; peripheral?: DeviceEvidence; hasLevelShifter?: boolean }): {
  status: 'compatible' | 'incompatible' | 'unknown'
  checks: Array<{ check: string; status: 'pass' | 'warning' | 'unknown' | 'fail'; evidence: string[] }>
} {
  const { controller, peripheral } = input
  const checks: Array<{ check: string; status: 'pass' | 'warning' | 'unknown' | 'fail'; evidence: string[] }> = []
  const logic = controller?.logicVoltage
  const tolerance = controller?.inputTolerance
  const peripheralLogic = peripheral?.logicVoltage
  if (logic?.verified && peripheralLogic?.verified && logic.value !== peripheralLogic.value) {
    if (input.hasLevelShifter) checks.push({ check: 'logic_voltage', status: 'pass', evidence: [`Controller logic ${logic.value} V (${logic.source})`, `Peripheral logic ${peripheralLogic.value} V (${peripheralLogic.source})`, 'Level shifter declared present'] })
    else if (tolerance?.verified && peripheralLogic.value <= tolerance.value) checks.push({ check: 'logic_voltage', status: 'pass', evidence: [`Controller tolerates up to ${tolerance.value} V (${tolerance.source})`, `Peripheral logic ${peripheralLogic.value} V (${peripheralLogic.source})`] })
    else if (tolerance?.verified) checks.push({ check: 'logic_voltage', status: 'fail', evidence: [`Controller tolerance ${tolerance.value} V (${tolerance.source}) is below peripheral logic ${peripheralLogic.value} V (${peripheralLogic.source})`] })
    else checks.push({ check: 'logic_voltage', status: 'warning', evidence: [`Logic differs: ${logic.value} V (${logic.source}) vs ${peripheralLogic.value} V (${peripheralLogic.source})`, 'Controller input tolerance is not verified; do not connect directly until checked'] })
  } else if (logic?.verified && peripheralLogic?.verified) {
    checks.push({ check: 'logic_voltage', status: 'pass', evidence: [`Both devices specify ${logic.value} V logic`] })
  } else checks.push({ check: 'logic_voltage', status: 'unknown', evidence: ['Verified logic voltage for both devices is required'] })

  const controllerInterfaces = controller?.interfaces
  const peripheralInterfaces = peripheral?.interfaces
  if (controllerInterfaces?.verified && peripheralInterfaces?.verified) {
    const common = controllerInterfaces.value.filter((item) => peripheralInterfaces.value.includes(item))
    checks.push(common.length
      ? { check: 'interface', status: 'pass', evidence: [`Shared interface: ${common.join(', ')}`] }
      : { check: 'interface', status: 'fail', evidence: [`Controller interfaces (${controllerInterfaces.value.join(', ')}) and peripheral interfaces (${peripheralInterfaces.value.join(', ')}) have no documented match`] })
  } else checks.push({ check: 'interface', status: 'unknown', evidence: ['Verified interface evidence is missing'] })

  const operatingVoltage = peripheral?.operatingVoltage
  const supplyVoltage = controller?.supplyVoltage
  if (operatingVoltage?.verified && supplyVoltage?.verified && operatingVoltage.value.length === 2 && supplyVoltage.value.length === 2) {
    const low = Math.max(operatingVoltage.value[0], supplyVoltage.value[0])
    const high = Math.min(operatingVoltage.value[1], supplyVoltage.value[1])
    checks.push(low <= high
      ? { check: 'power_voltage', status: 'pass', evidence: [`Operating range ${operatingVoltage.value.join('–')} V (${operatingVoltage.source}) overlaps supply ${supplyVoltage.value.join('–')} V (${supplyVoltage.source})`] }
      : { check: 'power_voltage', status: 'fail', evidence: [`Operating range ${operatingVoltage.value.join('–')} V (${operatingVoltage.source}) does not overlap supply ${supplyVoltage.value.join('–')} V (${supplyVoltage.source})`] })
  } else checks.push({ check: 'power_voltage', status: 'unknown', evidence: ['Verified supply and operating voltage ranges are required'] })

  if (controller?.gpioCount?.verified && peripheral?.gpioRequired?.verified) {
    checks.push(controller.gpioCount.value >= peripheral.gpioRequired.value
      ? { check: 'gpio_capacity', status: 'pass', evidence: [`${controller.gpioCount.value} GPIO available (${controller.gpioCount.source}); ${peripheral.gpioRequired.value} required (${peripheral.gpioRequired.source})`] }
      : { check: 'gpio_capacity', status: 'fail', evidence: [`${controller.gpioCount.value} GPIO available (${controller.gpioCount.source}); ${peripheral.gpioRequired.value} required (${peripheral.gpioRequired.source})`] })
  } else checks.push({ check: 'gpio_capacity', status: 'unknown', evidence: ['Verified available and required GPIO counts are needed'] })

  if (peripheral?.operatingCurrentMa?.verified && controller?.maxCurrentMa?.verified) {
    checks.push(peripheral.operatingCurrentMa.value <= controller.maxCurrentMa.value
      ? { check: 'current', status: 'pass', evidence: [`Load ${peripheral.operatingCurrentMa.value} mA (${peripheral.operatingCurrentMa.source}) is within documented limit ${controller.maxCurrentMa.value} mA (${controller.maxCurrentMa.source})`] }
      : { check: 'current', status: 'fail', evidence: [`Load ${peripheral.operatingCurrentMa.value} mA (${peripheral.operatingCurrentMa.source}) exceeds documented limit ${controller.maxCurrentMa.value} mA (${controller.maxCurrentMa.source})`] })
  } else checks.push({ check: 'current', status: 'unknown', evidence: ['Verified load current and driver/controller current limit are required'] })

  if (peripheral?.operatingCurrentMa?.verified && controller?.supplyCurrentMa?.verified) {
    checks.push(peripheral.operatingCurrentMa.value <= controller.supplyCurrentMa.value
      ? { check: 'power_current', status: 'pass', evidence: [`Load ${peripheral.operatingCurrentMa.value} mA (${peripheral.operatingCurrentMa.source}) is within supply limit ${controller.supplyCurrentMa.value} mA (${controller.supplyCurrentMa.source})`] }
      : { check: 'power_current', status: 'fail', evidence: [`Load ${peripheral.operatingCurrentMa.value} mA (${peripheral.operatingCurrentMa.source}) exceeds supply limit ${controller.supplyCurrentMa.value} mA (${controller.supplyCurrentMa.source})`] })
  } else checks.push({ check: 'power_current', status: 'unknown', evidence: ['Verified load and supply current limits are required'] })

  if (controller?.connectors?.verified && peripheral?.connectors?.verified) {
    const common = controller.connectors.value.filter((connector) => peripheral.connectors!.value.includes(connector))
    checks.push(common.length
      ? { check: 'connector', status: 'pass', evidence: [`Shared connector: ${common.join(', ')}`] }
      : { check: 'connector', status: 'warning', evidence: [`No direct connector match documented between ${controller.connectors.value.join(', ')} (${controller.connectors.source}) and ${peripheral.connectors.value.join(', ')} (${peripheral.connectors.source})`, 'Confirm wiring or a suitable adapter'] })
  } else checks.push({ check: 'connector', status: 'unknown', evidence: ['Connector evidence is missing; confirm wiring or adapters'] })

  const status = checks.some((check) => check.status === 'fail') ? 'incompatible'
    : checks.every((check) => check.status === 'pass') ? 'compatible' : 'unknown'
  return { status, checks }
}
