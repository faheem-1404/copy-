/** Short, scannable labels for the long category names.
 *
 * "Sensors & Transducers" is 22 characters; on a product card it truncates to
 * "SENSORS & TRANS..." and stops being readable. These short forms were
 * already used by the filter pills - the cards now share them instead of
 * inventing a second naming scheme.
 */
const CATEGORY_SHORT_NAMES = {
  'Development Boards & Microcontrollers': 'Dev Boards & MCUs',
  'Sensors & Transducers': 'Sensors & Modules',
  'Motors, Drivers & Robotics': 'Motors & Drivers',
  'Power Supplies & Batteries': 'Power & Batteries',
  'Wireless & Communication': 'Wireless & RF',
  'Prototyping, Tools & Hardware': 'Prototyping Tools',
  'Electronic Components & Modules': 'Electronic Components',
  'Relays & Switching': 'Relay Modules',
  'Displays & Indicators': 'Displays & LEDs',
  'Audio & Sound': 'Audio & Sound',
  'Kits & Combos': 'Robotic Kits',
  'Electronics Starter Kits': 'Starter Kits',
  'Drone Components': 'Drone & FPV',
};

export default CATEGORY_SHORT_NAMES;
