"""Build Drone Components and Drone Starter Kits Excel workbooks.

Image links resolve to a Bing Images deep link for the exact product
(returns live product photography). Product links point at the retailer
or brand store the price was sourced from.
"""

from urllib.parse import quote_plus

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from image_queries import IMG_Q

# --------------------------------------------------------------------------
# Brand -> product/store page used for the "Product Link" column
# --------------------------------------------------------------------------
STORE = {
    "DJI": "https://store.dji.com/",
    "BETAFPV": "https://betafpv.com/collections/components",
    "BETAFPV (drones)": "https://betafpv.com/collections/drones",
    "GEPRC": "https://geprc.com/",
    "DarwinFPV": "https://darwinfpv.com/collections/long-range",
    "RadioMaster": "https://radiomasterrc.com/collections/",
    "GetFPV": "https://www.getfpv.com/",
    "NewBeeDrone": "https://newbeedrone.com/collections/all-drone-parts",
    "MyFPV Store": "https://www.myfpvstore.com/",
    "Holy Stone": "https://store.holystone.com/collections/beginner-camera-drone",
    "Potensic": "https://store.potensic.com/collections/all",
    "Tattu": "https://genstattu.com/",
    "OVONIC": "https://us.ovonicshop.com/collections/all",
    "Happymodel": "https://www.getfpv.com/happymodel.html",
    "SpeedyBee": "https://www.getfpv.com/speedybee.html",
    "EMAX": "https://www.emaxmodel.com/",
    "Caddx": "https://www.getfpv.com/caddx.html",
    "Rush Tank": "https://www.getfpv.com/search.html?search=rush+tank",
    "Eachine": "https://www.getfpv.com/eachine.html",
    "HQProp": "https://www.getfpv.com/hqprop.html",
    "Gemfan": "https://betafpv.com/collections/propellers",
    "Matek": "https://www.getfpv.com/search.html?search=matek+m8q",
    "TrueRC": "https://www.getfpv.com/truerec.html",
    "Lumenier": "https://www.getfpv.com/lumenier.html",
    "Walksnail": "https://www.getfpv.com/search.html?search=walksnail",
    "HDZero": "https://www.getfpv.com/hdzero.html",
    "Foxeer": "https://www.getfpv.com/foxeer.html",
    "T-Motor": "https://www.getfpv.com/t-motor.html",
    "AERO SELFIE": "https://www.getfpv.com/search.html?search=aero+selfie",
    "Pixhawk / ArduPilot": "https://www.getfpv.com/search.html?search=pixhawk",
    "MINIWARE": "https://www.getfpv.com/search.html?search=ts100",
    "Holy Stone (toys)": "https://store.holystone.com/collections/mini-indoor-drone",
    "SNAPTAIN": "https://www.amazon.com/s?k=snaptain+h823h",
    "DEERC": "https://www.amazon.com/s?k=deerc+d20",
    "4DRC": "https://www.amazon.com/s?k=4drc+v4",
    "BLINORY": "https://www.amazon.com/s?k=bliniry+x60",
    "Pallton": "https://www.amazon.com/s?k=pallton+x80",
    "Generic / multi-brand": "https://www.getfpv.com/",
    "Samsung (DIY LR pack)": "https://www.getfpv.com/samsung-50s.html",
}

COMP_COLS = [
    ("Component ID", 16),
    ("Priority Rank", 12),
    ("Tier", 26),
    ("Category", 22),
    ("Component Name", 52),
    ("Brand", 22),
    ("Key Specs", 46),
    ("Price (USD)", 12),
    ("Image Link", 46),
    ("Product Link", 42),
    ("Notes", 44),
]

KIT_COLS = [
    ("Kit ID", 16),
    ("Priority Rank", 12),
    ("Tier", 26),
    ("Category", 24),
    ("Kit Name", 52),
    ("Brand", 22),
    ("What's Included", 46),
    ("Price (USD)", 12),
    ("Image Link", 46),
    ("Product Link", 42),
    ("Notes", 44),
]

# --------------------------------------------------------------------------
# Tier labels
# --------------------------------------------------------------------------
T = {
    1: "1. Absolute Basics",
    2: "2. Core Gear (Learn To Fly)",
    3: "3. First Build (Whoop)",
    4: "4. Full 5\" Analog Build",
    5: "5. Digital HD & Pro Grade",
    6: "6. Long Range / Autonomous",
}

KT = {
    1: "1. Practice & Toy Drones",
    2: "2. GPS Beginner Camera",
    3: "3. RTF FPV Whoop Bundles",
    4: "4. Cine / Racing / Long Range",
    5: "5. Pro Consumer & FPV Immersion",
    6: "6. Enterprise & Heavy Lift",
}

# --------------------------------------------------------------------------
# COMPONENTS  (60 rows, rank 1 = simplest)
# tier, category, name, brand, specs, price, notes
# --------------------------------------------------------------------------
COMPONENTS = [
    (1, "Battery & Charging", "OVONIC Mate 1 100W 10A Smart Balance Charger (1-6S)", "OVONIC",
     "1-6S LiPo/LiFe/Li-ion/NiMH, 100W AC, 10A, 2.4in IPS", 59.66,
     "Balance charger is non-negotiable on day one. Buy once, use for years."),
    (1, "Battery & Charging", "Tattu R-Line V5 4S 1300mAh 150C LiPo (XT60)", "Tattu",
     "14.8V, 4S1P, 150C, XT60, ~156g", 42.99,
     "The reference 4S pack for beginner 5in freestyle builds."),
    (1, "Connectors", "Amass XT60 Connector Pack (5 Male / 5 Female)", "Generic / multi-brand",
     "XT60 male+female, 5 pairs, 16AWG rated", 6.00,
     "Learn to solder XT60 properly - every big pack uses it."),
    (1, "Connectors", "JST-XH LiPo Balance Port Adapter Board", "Generic / multi-brand",
     "2S-6S XH balance lead adapter", 7.49,
     "Adapts JST-XH balance plugs to your charger's board."),
    (1, "Battery & Charging", "LiPo IR Battery Checker / Voltage Tester", "Generic / multi-brand",
     "IR test, 2S-8S, buzzer + LED readout", 12.00,
     "Instantly shows which cell in a pack is damaged."),
    (1, "Safety", "Fireproof LiPo Battery Safety Bag", "Generic / multi-brand",
     "Heat-resistant, vented, XL size", 18.00,
     "Charge nothing outside this. Cheap insurance."),
    (1, "Tools", "20AWG Silicone Wire Assorted (5m Spool Set)", "Generic / multi-brand",
     "20/22/24/26/30AWG, silicone, 5 colours", 9.00,
     "Silicone stays flexible in a hot motor bay."),
    (1, "Tools", "Heat Shrink Tubing Assortment (200pc)", "Generic / multi-brand",
     "2:1 ratio, 1.2-10mm, 6 colours, w/ heat gun", 8.00,
     "Finish every solder joint with this."),
    (1, "Tools", "Micro Screwdriver Set (H1.5 / H2.0 / H3.0)", "Generic / multi-brand",
     "H1.5, H2.0, H3.0 hex, 11-in-1 case", 7.00,
     "Small hex drivers are all you need on a build."),
    (1, "Tools", "MINIWARE TS100 Portable Soldering Iron Complete Kit", "MINIWARE",
     "65W, 200-450C, DC5525, 10 tips, PD65W", 70.00,
     "The default FPV soldering iron. Runs off any USB-C PD brick."),

    (2, "Radio Control", "RadioMaster Pocket ELRS 2.4GHz Transmitter", "RadioMaster",
     "EdgeTX, 2.4GHz ELRS 1000Hz, 8ch, AA", 99.00,
     "Best first real radio. Pocket-sized, ELRS open-source link."),
    (2, "Radio Control", "RadioMaster Zorro ELRS Transmitter", "RadioMaster",
     "EdgeTX touchscreen, ELRS 2.4GHz, hall gimbals", 100.00,
     "Upgrade for when you want a colour screen telemetry view."),
    (2, "Radio Control", "RadioMaster Boxer ELRS Transmitter", "RadioMaster",
     "EdgeTX, V4 hall gimbals, ELRS 2.4GHz, 16ch", 139.00,
     "The 'buy once' full-size radio most pilots settle on."),
    (2, "Radio Control", "Happymodel EP1 ELRS 2.4GHz TCXO Receiver", "Happymodel",
     "CRSF, TCXO, 1.5g, U.FL", 13.00,
     "The most-recommended beginner ELRS receiver."),
    (2, "Radio Control", "BETAFPV ELRS Nano 2.4GHz Receiver (SPI)", "BETAFPV",
     "SPI ELRS 2.4GHz, 0.7g", 12.00,
     "Solders straight onto AIO FC SPI pads - no wires."),
    (2, "Radio Control", "BETAFPV SuperD ELRS Diversity Receiver", "BETAFPV",
     "True diversity 2.4GHz, CRSF, ceramic antennas", 20.00,
     "Real diversity, not just antenna diversity. Better link."),
    (2, "Radio Control", "BETAFPV LiteRadio 4 SE ELRS Transmitter", "BETAFPV",
     "ELRS 2.4GHz, 8ch, 8h battery, Bluetooth", 45.00,
     "Budget ELRS radio. Ships inside BETAFPV RTF kits."),
    (2, "Radio Control", "RadioMaster RP1 ELRS Nano Receiver (65mm T-Antenna)", "RadioMaster",
     "ELRS 2.4GHz, CRSF, 65mm T-antenna", 25.00,
     "Turns your old Crossfire radio into an ELRS radio."),
    (2, "Accessories", "EMAX Anti-Slip LiPo Battery Strap (2-Pack)", "EMAX",
     "20mm and 30mm kevlar strap, 2pc", 2.00,
     "Cheapest crash-prevention upgrade there is."),
    (2, "Navigation", "HGLRC M100 Mini GPS + Compass Module", "HGLRC",
     "M10 chip, IST8310 compass, 20x20mm", 15.00,
     "Adds GPS Rescue. Has saved more quads than any other $15 part."),

    (3, "Power System", "LAVA II 1S 580mAh BT2.0 Battery (4-Pack)", "BETAFPV",
     "1S 3.8V, 580mAh, BT2.0, 45mm prop", 20.00,
     "Always buy spares - 1S packs die in weeks."),
    (3, "Battery & Charging", "BETAFPV BT2.0 1S Charger + Voltage Tester", "BETAFPV",
     "1S only, USB-C, 600mA, tester included", 14.00,
     "1S needs its own charger. Never charge 1S on a 6S charger."),
    (3, "Flight Electronics", "BETAFPV Matrix 1S G4 3IN1 HD AIO Flight Controller", "BETAFPV",
     "FC+ESC+ELRS+VTX, 25.5mm, 12A ESC, 5V 3A BEC", 55.00,
     "All-in-one board - no wiring, ideal 1st solder job."),
    (3, "Flight Electronics", "BETAFPV Matrix 1S Brushless FC (5IN1 II)", "BETAFPV",
     "FC+ESC+ELRS+OSD+VTX, 25.5x25.5mm", 55.00,
     "Same AIO with full 5in-1 integration."),
    (3, "Video", "BETAFPV C04 FPV Camera (1200TVL Analog)", "BETAFPV",
     "1/3in CMOS, 1200TVL, 2.1mm lens, 19x19mm", 14.00,
     "Cheapest way to get a working analog FPV feed."),
    (3, "Video", "BETAFPV Air VTX (1S AIO Analog)", "BETAFPV",
     "5.8GHz, 25mW-400mW, 48ch, 25.5mm", 12.00,
     "Onboard VTX for tiny analog whoops."),
    (3, "Video", "BETAFPV VR04 HD FPV Goggles", "BETAFPV",
     "OLED 720p60, DVR, 2600mAh (3h), glasses-friendly", 75.00,
     "Cheap HD goggles. Includes DVR - great for learning."),
    (3, "Video", "BETAFPV VR03 FPV Goggles (Budget Analog)", "BETAFPV",
     "LCD 720p, 48ch diversity, DVR", 35.00,
     "The cheapest legitimate analog goggles."),
    (3, "Motors", "BETAFPV 1102 Brushless Motors (4-Pack)", "BETAFPV",
     "1102, 21000KV/18000KV (2026), 2S", 40.00,
     "Whoop-size motors. 21000KV for 1S, 18000KV for 2S."),
    (3, "Propellers", "GEMFAN 40mm 3-Blade Propellers (1.5mm Shaft)", "Gemfan",
     "40mm 3-blade, 1.5mm shaft, 4-pack", 3.00,
     "Props break first. Never fly without spares."),

    (4, "Frame", "GEPRC GEP-MK5 5in Frame Kit", "GEPRC",
     "5in 5mm arms, 30.5mm/20x20mm, TPU included", 45.00,
     "The go-to first 5in freestyle frame."),
    (4, "Flight Electronics", "SpeedyBee F405 V4 50A FC/ESC Stack", "SpeedyBee",
     "F405, ICM42688-P, 50A 4-in-1, 30.5x30.5mm, 2-6S", 40.00,
     "Best value stack of 2026. Bluetooth + WiFi config."),
    (4, "Motors", "EMAX ECO II 2207 1750KV Motors (4-Pack)", "EMAX",
     "2207 stator, 1750KV, 6S, ~35g each", 48.00,
     "1750KV is the 6S freestyle sweet spot."),
    (4, "Propellers", "GEMFAN 51466 5in Propellers (10-Pack)", "Gemfan",
     "5.1x4.6x3, 3-blade, 10-pack", 8.00,
     "Standard 5in freestyle prop. Buy in bulk."),
    (4, "Power System", "Tattu R-Line V5 6S 1300mAh 150C LiPo (XT60)", "Tattu",
     "22.2V, 6S1P, 150C, XT60", 53.99,
     "Pairs with 6S 1750KV motors for a punchy freestyle build."),
    (4, "Video", "Caddx Ratel 2 1200TVL Analog FPV Camera", "Caddx",
     "1/1.8in, 1200TVL, 2.1mm, super low-light", 19.00,
     "Noticeably better low light than the $14 C04."),
    (4, "Video", "SpeedyBee TX800 5.8GHz 800mW VTX", "SpeedyBee",
     "5.8GHz, 25-800mW, IRC Tramp, 20x20mm", 25.00,
     "Load the TX800 power table JSON or it defaults wrong."),
    (4, "Video", "Eachine EV800D 5.8GHz 48CH FPV Goggles", "Eachine",
     "5.8GHz 48ch diversity, 720p LCD, DVR, 18650", 70.00,
     "Standard budget analog goggle. Huge community."),
    (4, "Propellers", "HQProp J40 5in Propellers (5-Pack)", "HQProp",
     "5x4.3x3, 3-blade, reinforced, 5-pack", 15.00,
     "Durable reinforced props for beginners - they survive more."),
    (4, "Video", "Rush Tank Ultimate 5.8GHz VTX", "Rush Tank",
     "5.8GHz, up to 1W, Pit mode, 20x20mm", 35.00,
     "Higher-power option when you need more range."),

    (5, "Video", "DJI O3 Air Unit (Camera + VTX)", "DJI",
     "1080p/120, 2.7K/60 DVR, 160 FOV, ~30g", 229.00,
     "Digital HD FPV. No separate cam or recorder needed."),
    (5, "Video", "DJI O4 Air Unit Pro (MP66)", "DJI",
     "4K/120fps DVR, 1080p/100 live, 155 FOV", 263.00,
     "The 2026 long-range standard. Pairs w/ Goggles 3/4."),
    (5, "Video", "DJI Goggles 3", "DJI",
     "O3/O4 compatible, 1000nit, 90Hz, microSD", 289.00,
     "Required to fly any O3/O4 digital build."),
    (5, "Video", "Walksnail Avatar HD VTX + Camera Kit", "Walksnail",
     "1080p60, 22-25ms latency, 4x3.2mm", 229.00,
     "Lighter and cheaper than DJI, closed ecosystem."),
    (5, "Video", "HDZero Freestyle VTX + Goggles Combo", "HDZero",
     "720p60, sub-20ms latency, full DVR", 249.00,
     "Lowest latency option. Race-grade video quality."),
    (5, "Video", "HDZero Nano 90 V2 VTX", "HDZero",
     "720p, 25ms, 1g, 20x20mm", 80.00,
     "For 3-4in whoops - tiny digital VTX."),
    (5, "Flight Electronics", "SpeedyBee F7 V3 55A FC/ESC Stack", "SpeedyBee",
     "F722, ICM42688-P, 55A, 20x20mm", 75.00,
     "F7 is the long-term sweet spot - RPM filter, DShot."),
    (5, "Flight Electronics", "Foxeer Reaper F7 65A FC/ESC Stack", "Foxeer",
     "F722, ICM42688-P, 65A (90A burst), 6S", 115.00,
     "Serious 6S freestyle stack for pushing builds hard."),
    (5, "Flight Electronics", "AERO SELFIE H743 60A H7 Stack", "AERO SELFIE",
     "STM32H743, 60A 32-bit ESC, dual IMU, 30x30mm", 90.00,
     "Most processing power available. GPS Rescue + full logging."),
    (5, "Flight Electronics", "T-Motor F7 HD Flight Controller", "T-Motor",
     "STM32F722, 8 UARTs, O3/O4 plug-and-play", 65.00,
     "8 UARTs - room for GPS, RX, VTX, cam control, LEDs."),

    (6, "Navigation", "Matek M8Q-5883 GPS + Compass (QZSS)", "Matek",
     "M10 chip, IST8310, CAN-UART, 20x20mm", 40.00,
     "Mount on a rear mast 8cm+ above all carbon or lock is slow."),
    (6, "Radio Control", "HappyModel ES900 900MHz ELRS True Diversity RX", "Happymodel",
     "915/868MHz, dual SX1276, TCXO, 1.5g", 65.00,
     "900MHz is the standard beyond 5km - diffracts around terrain."),
    (6, "Radio Control", "HappyModel ES900TX + ES900RX 900MHz Combo", "Happymodel",
     "915MHz TX module + RX, CRSF", 65.00,
     "JR-module drop-in 900MHz link for TX16S/Boxer."),
    (6, "Frame", "GEPRC MOZ7 V2 7in Long Range Frame Kit", "GEPRC",
     "7in, 336mm wheelbase, 6mm arms, deadcat", 110.00,
     "Deadcat keeps props out of camera view. Bottom battery tray."),
    (6, "Motors", "GEPRC SPEEDX2 2809 1280KV Motors (4-Pack)", "GEPRC",
     "2809 stator, 1280KV, 8S, low-KV efficiency", 88.00,
     "Wide-stator motors: more torque at low RPM for LR cruise."),
    (6, "Power System", "Samsung 50S 6S 3000mAh Li-ion LR Battery", "Samsung (DIY LR pack)",
     "21.6V, 6S2P 50S, ~600g, XT60 solder", 55.00,
     "Li-ion = far longer flight time than LiPo. Heavier though."),
    (6, "Video", "GEPRC MATEN 1.2GHz 5W VTX PRO", "GEPRC",
     "1.2GHz, 4-5W, 9ch, 20x20mm", 77.00,
     "1.2GHz cuts through interference far better than 5.8GHz."),
    (6, "Video", "TrueRC X-AIR MKII 5.8GHz 13dBi Patch Antenna", "TrueRC",
     "13dBi, 60-70deg beam, RP-SMA", 39.00,
     "Directional ground-station antenna. Real range comes from here."),
    (6, "Flight Electronics", "GEPRC TAKER H80 8S 80A 4-in-1 ESC", "GEPRC",
     "H743, 80A 32-bit, BLHeli_32/AM32, 8S", 70.00,
     "80A 8S ESC - the ceiling for long-range heavy-lift builds."),
    (6, "Autonomy", "Pixhawk PX4 2.4.8 Autonomous FC Full Kit", "Pixhawk / ArduPilot",
     "Cube Pilot, Here3 GNSS, 915MHz telemetry, OSD", 680.00,
     "ArduPilot/PX4 stack - waypoints, survey missions, failsafe RTH."),
]


# --------------------------------------------------------------------------
# STARTER KITS  (60 rows, rank 1 = simplest)
# tier, category, name, brand, includes, price, notes
# --------------------------------------------------------------------------
KITS = [
    (1, "Toy / Practice", "SNAPTAIN H823H 720P Mini Drone (61g)", "SNAPTAIN",
     "Drone, 2.4GHz remote, 720p cam, 1-2 batts, props", 29.00,
     "Ages 6-9 first drone. Expect to crash it a lot - that's the point."),
    (1, "Toy / Practice", "Holy Stone HS180 LED Mini Drone (3 Batteries)", "Holy Stone (toys)",
     "Drone, LED lights, remote, 3 batts, 21min total", 50.00,
     "Buy the multi-battery version. You will use every one."),
    (1, "Toy / Practice", "Holy Stone HS210 Mini Indoor Prop-Guard Drone", "Holy Stone (toys)",
     "Drone, full prop guards, auto hover, 3D flip", 40.00,
     "Safest beginner indoor option - full prop cage."),
    (1, "Toy / Practice", "Holy Stone HS420 1080p FPV RC Drone", "Holy Stone (toys)",
     "Drone, 1080p FPV cam, remote, 2 batts", 45.00,
     "Live video feed to your phone - more motivating than no video."),
    (1, "Toy / Practice", "DEERC D20 720p Foldable Drone", "DEERC",
     "Drone, 720p cam, foldable, voice/gesture selfie, 2 batts", 50.00,
     "Pocket-size. Voice control and gesture selfies as a hook."),
    (1, "Toy / Practice", "4DRC V4 1080p Dual-Camera Drone", "4DRC",
     "Drone, dual cam 1080p, tougher shell, 2 batts", 45.00,
     "Tougher shell than most - survives hard landings."),
    (1, "Toy / Practice", "Holy Stone F181C Altitude-Hold HD Quadcopter", "Holy Stone",
     "Drone, HD cam, 2.4GHz remote, 2 batts, spares", 60.00,
     "The practice drone every expert recommends learning stick control on."),
    (1, "Toy / Practice", "BLINORY X60 Mini Foldable Drone", "BLINORY",
     "Drone, foldable, altitude hold, 2 batts", 40.00,
     "Cheapest way to break in without stressing about damage."),
    (1, "Toy / Practice", "Pallton X80 Indoor Practice Drone", "Pallton",
     "Drone, prop guards, 1080p, 24min flight", 40.00,
     "Designed for indoor practice - prop guards, stable hover."),
    (1, "Toy / Practice", "EMAX Tinyhawk 3 FPV RTF Kit", "EMAX",
     "Drone, 2.4GHz radio, FPV goggles, 4 batts, USB charger", 99.00,
     "Real FPV kit at toy-drone money. The best first FPV box."),

    (2, "GPS Camera", "Potensic ATOM SE 4K GPS Drone (Fly More Combo)", "Potensic",
     "Drone, 2x 2500mAh batts, controller, bag, spare props", 249.99,
     "Sub-249g, 62min total flight. Top beginner value pick."),
    (2, "GPS Camera", "Potensic ATOM 4K GPS Drone (3-Axis Gimbal)", "Potensic",
     "Drone, 3-axis gimbal, controller, 2 batts", 259.99,
     "Real mechanical gimbal at a DJI-Mini-tier price."),
    (2, "GPS Camera", "Potensic ATOM 2 8K GPS Drone (Fly More Combo)", "Potensic",
     "Drone, 1/1.3in 48MP, screen remote, 2-3 batts", 399.99,
     "1/1.3in sensor, AI tracking, 32min. Near-Mini-4-Pro quality."),
    (2, "GPS Camera", "Holy Stone HS175D GPS 4K Drone", "Holy Stone",
     "Drone, 4K cam, GPS, follow me, 46min, 2 batts", 180.00,
     "46 min flight time is exceptional at this price."),
    (2, "GPS Camera", "Holy Stone HS360S GPS 4K Foldable Drone", "Holy Stone",
     "Drone, 4K UHD, GPS + optical flow, 5G, 2 batts", 152.98,
     "Optical-flow hold makes this the easiest drone to fly."),
    (2, "GPS Camera", "DJI Neo (135g Palm Launch)", "DJI",
     "Drone, controller, 1 batts, 15min, 500m", 349.00,
     "Palm takeoff/landing. No stick skills needed at all."),
    (2, "GPS Camera", "DJI Neo 2 Fly More Combo (RC-N3)", "DJI",
     "Drone, 2 batts, RC-N3 controller, 19min, forward LiDAR", 429.00,
     "151g, 4K/100fps, LiDAR obstacle sensing, 19min."),
    (2, "GPS Camera", "DJI Mini 4K Fly More Combo", "DJI",
     "Drone, 3 batts, controller, 31min, 10km HD", 399.00,
     "Best beginner drone per most 2026 reviews. 3-axis gimbal."),
    (2, "GPS Camera", "DJI Flip Prop-Guard Folding Drone", "DJI",
     "Drone, foldable w/ full prop guard, 1/1.3in, tracking", 439.00,
     "Safest DJI for learning near people - full-coverage guards."),
    (2, "GPS Camera", "DJI Mini 3", "DJI",
     "Drone, controller, 1/1.3in 4K/60 HDR, 38min", 379.00,
     "Best value in the DJI Mini line. Vertical shooting."),

    (3, "RTF FPV", "BETAFPV Meteor65 Pro Analog FPV RTF Kit", "BETAFPV (drones)",
     "Whoop drone, VR03 goggles, LiteRadio 4 SE TX, 4 batts", 149.00,
     "Cheapest legitimate RTF FPV bundle with goggles in the box."),
    (3, "RTF FPV", "BETAFPV Meteor75 Pro Analog FPV RTF Kit", "BETAFPV (drones)",
     "Whoop drone, VR03 goggles, LR4 SE radio, 4 batts, bag", 208.99,
     "Bigger 80.8mm wheelbase, 5.5min flight, turtle mode."),
    (3, "RTF FPV", "BETAFPV Meteor75 Pro HD FPV RTF Kit (P1)", "BETAFPV (drones)",
     "Drone + P1 HD VTX, VR04 HD goggles, LR4 SE, 6 batts, bag", 318.99,
     "1080p/60 digital, ~60ms latency, 400m. 3h goggle battery."),
    (3, "RTF FPV", "BETAFPV Aquila20 HD FPV Kit", "BETAFPV (drones)",
     "Drone + HD VTX, VR04 goggles, LiteRadio 4 SE, 2-3 batts", 199.00,
     "3 progressive flight modes + turtle mode. Built for learning."),
    (3, "RTF FPV", "BETAFPV Beta75S BNF Micro Whoop Quadcopter", "BETAFPV (drones)",
     "Drone BNF, canopy, 4 batts (TX + goggles sold separately)", 57.99,
     "Cheapest BNF whoop. Add a radio + goggles as needed."),
    (3, "RTF FPV", "BETAFPV Pavo Pico II Brushless Whoop", "BETAFPV (drones)",
     "Drone, ELRS built in, 2 batts (goggles/radio separate)", 105.00,
     "Brushless micro whoop at a light price. 45mm prop."),
    (3, "RTF FPV", "BETAFPV Pavo20 Pro II Brushless Whoop (3S/4S)", "BETAFPV (drones)",
     "Drone, O4 HD ready, 2 batts", 105.00,
     "3S and 4S versions. Real 20x20mm freestyle platform."),
    (3, "RTF FPV", "BETAFPV Air65 II Brushless Whoop Quadcopter", "BETAFPV (drones)",
     "Drone, 65mm, ELRS, batts (radio/goggles separate)", 150.00,
     "65mm champion/racing/freestyle frame. Est. kit pricing."),
    (3, "RTF FPV", "GEPRC T-Cube18 HD O4 Quadcopter", "GEPRC",
     "1.8in HD O4 drone BNF, ELRS, spare props", 269.99,
     "Tiny HD drone - indoor freestyle and racing."),
    (3, "RTF FPV", "GEPRC Racer FPV Racing Drone (BNF)", "GEPRC",
     "3.5-5in racing quad BNF, ELRS options, spare props", 319.99,
     "Race-spec frame and build. Buy ELRS receiver option."),

    (4, "Cine / Racing / LR", "GEPRC CineLog35 V3 O4 Pro 4K/120 Cine Drone", "GEPRC",
     "3.5in cine quad, O4 Pro, ELRS, action cam mount", 853.11,
     "4K/120 in a 3.5in frame. Cinematic FPV, gimbal-free stability."),
    (4, "Cine / Racing / LR", "GEPRC TriPro-LR60 O4 Pro Long Range Drone", "GEPRC",
     "6-8in LR quad, O4 Pro, GPS, dual-band ELRS", 538.99,
     "Pre-built, flight-tested long range with GPS rescue."),
    (4, "Cine / Racing / LR", "GEPRC MOZ7 V2 WTFPV Long Range Drone", "GEPRC",
     "7in 764g, H743 FC, 65A ESC, M1025 GPS, GemX ELRS, O4 Pro ready", 394.99,
     "H743 + dual-band GemX + 25min endurance. Serious LR machine."),
    (4, "Cine / Racing / LR", "GEPRC MOZ7 V2 O4 Pro Long Range Drone", "GEPRC",
     "Same frame w/ O4 Pro HD, GPS, 2809 1280KV", 674.99,
     "The most capable LR build GEPRC ships ready to fly."),
    (4, "Cine / Racing / LR", "DarwinFPV 129 7in Long Range FPV Drone", "DarwinFPV",
     "7in True-X frame, 2507 motors, ELRS, GPS (option)", 210.00,
     "Lightweight 3km-class LR. Partially assembled to prevent damage."),
    (4, "Cine / Racing / LR", "DarwinFPV X9 9in Long Range FPV Drone", "DarwinFPV",
     "9in LR quad, ELRS, GPS option, spare props", 280.00,
     "9in is the efficiency sweet spot for multi-km flights."),
    (4, "Cine / Racing / LR", "DarwinFPV X10 10in Large Load Long Range Drone", "DarwinFPV",
     "10in foldable, extended props, GPS, heavy payload", 310.00,
     "10in for carrying a GoPro or big Li-ion packs."),
    (4, "Cine / Racing / LR", "DarwinFPV MAK4 7in 5.8G/1.2G VTX Long Range Drone", "DarwinFPV",
     "7in drone, dual 5.8G + 1.2G VTX, ELRS", 181.00,
     "Dual video band - legal-ish and interference-resistant."),
    (4, "Cine / Racing / LR", "DarwinFPV FoldApe 4in Folding Long Range Drone", "DarwinFPV",
     "4in folding frame, foldable props, yellow XT60", 143.00,
     "Folding props - genuinely fits in a small bag."),
    (4, "Cine / Racing / LR", "DarwinFPV Toruk13 X-Class Long Range Drone", "DarwinFPV",
     "13in X-class, huge prop, GPS, dual-band ELRS", 832.00,
     "X-class. 10-20km+ potential. Loud, heavy, thirsty."),

    (5, "Pro Consumer", "DJI Air 3 Fly More Combo (RC 2)", "DJI",
     "Drone, 3 batts, RC 2 w/ screen, 46min, 20km", 1099.00,
     "Dual-camera (wide + 3x tele). The all-rounder."),
    (5, "Pro Consumer", "DJI Air 3S (RC-N3) Base", "DJI",
     "Drone, RC-N3 remote, 1 batt, 45min, forward LiDAR", 1099.00,
     "Adds forward LiDAR + 14 stops dynamic range over Air 3."),
    (5, "Pro Consumer", "DJI Air 3S Fly More Combo (RC 2)", "DJI",
     "Drone, 3 batts, RC 2 screen remote, 45min, 20km", 1599.00,
     "1in CMOS + 70mm tele. Stronger tool than Mini 4 Pro."),
    (5, "Pro Consumer", "DJI Mini 5 Pro Fly More Combo (RC-N3)", "DJI",
     "Drone, 3 batts, RC-N3, 51min, 15km, 225deg gimbal", 1159.00,
     "Under 249g with a 1in sensor. Best travel drone 2026."),
    (5, "Pro Consumer", "DJI Mini 5 Pro Fly More Combo Plus (RC 2)", "DJI",
     "Drone, 3 batts, RC 2 screen remote, 51min", 1349.00,
     "Same drone with the better screen remote bundled."),
    (5, "Pro Consumer", "DJI Mavic 4 Pro Fly More Combo (RC Pro 2)", "DJI",
     "Drone, 3 batts, RC Pro 2, 6K/60 HDR, 24x hybrid zoom", 2699.00,
     "Infinity Gimbal, 360deg rotation. Professional film work."),
    (5, "Pro Consumer", "DJI Mavic 4 Pro 512GB Creator Combo (RC Pro 2)", "DJI",
     "Drone, 3 batts, 512GB, RC Pro 2, 100MP stills", 3999.00,
     "6K/100MP Hasselblad camera. Flagship image quality."),
    (5, "FPV Immersion", "DJI Avata 2 Combo (Goggles 3 + RC 2)", "DJI",
     "Drone, Goggles 3, RC 2, motion controller, 3 batts", 1089.00,
     "Motion-control FPV. Curved-screen goggles, 18min."),
    (5, "FPV Immersion", "DJI Avata 3 (Upcoming, Q4 2026)", "DJI",
     "Expected: drone + Goggles + motion controller", 1499.00,
     "Not yet released - third-gen DJI FPV. Pre-order pricing estimate."),
    (5, "Pro Consumer", "DJI Air 4 (Upcoming, Q3 2026)", "DJI",
     "Expected: dual-cam Air-series flagship", 1249.00,
     "Not yet released. Pricing is an estimate - verify before buying."),

    (6, "Enterprise", "DJI Mavic 3E Enterprise", "DJI",
     "Aircraft, RC Pro Enterprise, 2 batts, 45min, 4/3in", 4950.00,
     "Visual inspection, documentation, 4/3in sensor, compact."),
    (6, "Enterprise", "DJI Matrice 4E", "DJI",
     "Aircraft, RC Plus 2 Enterprise, battery, hub, D-RTK 3", 5189.00,
     "Mapping/survey. Mechanical shutter + RTK, no GCPs needed."),
    (6, "Enterprise", "DJI Matrice 4T", "DJI",
     "Aircraft, RC Plus 2, 2 batts, thermal + zoom + LRF", 7849.00,
     "Thermal inspection, public safety, 16x-class zoom + LRF."),
    (6, "Enterprise", "DJI Mavic 3T Enterprise", "DJI",
     "Aircraft, RC Pro Ent, 2 batts, 640x512 thermal", 6700.00,
     "Compact thermal platform for fast deployments."),
    (6, "Enterprise", "DJI Matrice 4TD (Dock 3 compatible)", "DJI",
     "Dock-ready aircraft, RC Plus 2, thermal, NIR aux light", 8849.00,
     "Dock 3 ready AND fully capable standalone. IP55."),
    (6, "Enterprise", "DJI Matrice 30T", "DJI",
     "Aircraft, RC Plus 2 Ent, 2 batts, 16x zoom, IP55", 10196.00,
     "Workhorse thermal inspection platform. Dock-compatible."),
    (6, "Enterprise", "DJI Matrice 400", "DJI",
     "Aircraft, RC Plus 2 Ent, 2 batts, 2.7kg payload, IP55", 10450.00,
     "55 min, 2.7 kg payload. Heavy-payload survey + inspection."),
    (6, "Enterprise", "DJI Dock 2", "DJI",
     "Dock only (IP55), launches Matrice 3D / 3TD", 8400.00,
     "Drone-in-a-box. Self-charging, 24/7 autonomous ops."),
    (6, "Enterprise", "DJI Dock 3", "DJI",
     "Dock only (IP56), launches Matrice 4D / 4TD, -30C rated", 15890.00,
     "27min aircraft charge, 55kg dock. Fleet ops via FlightHub 2."),
    (6, "Heavy Lift / Ag", "DJI Agras T50 Agricultural Sprayer", "DJI",
     "Sprayer, 50L tank, 22.5 ac/hr, IP67, full payload kit", 19000.00,
     "Mid-scale ag spraying. From price; kit config varies."),
]


def image_link(query: str) -> str:
    """Bing Images deep link for the exact product - returns live photos."""
    return f"https://www.bing.com/images/search?q={quote_plus(query)}"


def write_workbook(path, cols, rows, tier_map, id_prefix, title):
    wb = Workbook()
    ws = wb.active
    ws.title = title

    header_fill = PatternFill("solid", fgColor="1F3864")
    header_font = Font(color="FFFFFF", bold=True, size=11)
    tier_fills = {
        1: PatternFill("solid", fgColor="E2EFDA"),
        2: PatternFill("solid", fgColor="DDEBF7"),
        3: PatternFill("solid", fgColor="FFF2CC"),
        4: PatternFill("solid", fgColor="FCE4D6"),
        5: PatternFill("solid", fgColor="E4DFEC"),
        6: PatternFill("solid", fgColor="F8CBAD"),
    }
    thin = Side(style="thin", color="BFBFBF")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    for c, (name, width) in enumerate(cols, start=1):
        cell = ws.cell(row=1, column=c, value=name)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border
        ws.column_dimensions[get_column_letter(c)].width = width
    ws.row_dimensions[1].height = 30

    for i, (tier, cat, name, brand, spec, price, notes) in enumerate(rows):
        r = i + 2
        uid = f"{id_prefix}-{i + 1:03d}"
        img = image_link(IMG_Q[uid])
        prod = STORE.get(brand, STORE["Generic / multi-brand"])
        values = [uid, i + 1, tier_map[tier], cat, name, brand, spec,
                  price, img, prod, notes]

        for c, val in enumerate(values, start=1):
            cell = ws.cell(row=r, column=c, value=val)
            cell.border = border
            cell.fill = tier_fills[tier]
            if c == 1:
                cell.font = Font(bold=True)
            if c == 8:
                cell.number_format = '"$"#,##0.00'
                cell.font = Font(bold=True)
            if c in (5, 7, 9, 10, 11):
                cell.alignment = Alignment(vertical="top", wrap_text=True)
            if c == 9:
                cell.hyperlink = val
                cell.font = Font(color="0563C1", underline="single", size=10)
            if c == 10:
                cell.hyperlink = val
                cell.font = Font(color="7030A0", underline="single", size=10)
        ws.row_dimensions[r].height = 42

    # Sheet 2: tier summary
    ws2 = wb.create_sheet("Tier Guide")
    ws2["A1"] = "Priority Guide - ordered from simplest to most advanced"
    ws2["A1"].font = Font(bold=True, size=13)
    ws2.append([])
    ws2.append(["Tier", "Item Count", "Price Range (USD)", "What You Can Do At This Tier"])
    for c in range(1, 5):
        cell = ws2.cell(row=3, column=c)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center")

    blurbs = {
        1: "Buy these before anything else. Power, safety, and tools. Nothing flies without them.",
        2: "A radio + receiver pair. This is what lets you actually control a drone manually.",
        3: "Cheapest complete FPV build (1S whoop). Smallest risk, fastest learning curve.",
        4: "The classic 5-inch freestyle/analog quad. Where most FPV pilots spend years.",
        5: "Digital HD video and high-current stacks. Better image, more power, more tuning.",
        6: "Long range, heavy lift, and autonomous flight. Real-world industrial capability.",
    }
    if id_prefix == "KIT":
        blurbs = {
            1: "Cheap practice drones. Learn stick control and how to land without damaging anything.",
            2: "GPS-stabilised camera drones. Real aerial photography with no build required.",
            3: "Ready-to-fly FPV bundles. Drone + goggles + radio in one box - the true FPV entry point.",
            4: "Cine, racing and long-range FPV. Pre-built, tuned, and ready for serious flying.",
            5: "Pro consumer and DJI FPV immersion. Cinema-grade imaging and full manual FPV.",
            6: "Enterprise mapping, thermal inspection, autonomous docking and agricultural platforms.",
        }

    for tier in range(1, 7):
        prices = [row[5] for row in rows if row[0] == tier]
        ws2.append([
            tier_map[tier],
            len(prices),
            f"${min(prices):,.0f} - ${max(prices):,.0f}",
            blurbs[tier],
        ])
        ws2.cell(row=ws2.max_row, column=1).fill = tier_fills[tier]
        ws2.cell(row=ws2.max_row, column=4).alignment = Alignment(wrap_text=True, vertical="top")
        ws2.row_dimensions[ws2.max_row].height = 32

    ws2.append([])
    total = ws2.max_row + 1
    ws2.cell(row=total, column=1, value="TOTAL ITEMS").font = Font(bold=True)
    ws2.cell(row=total, column=2, value=len(rows)).font = Font(bold=True)
    ws2.cell(row=total, column=3,
             value=f"${min(r[5] for r in rows):,.0f} - ${max(r[5] for r in rows):,.0f}"
             ).font = Font(bold=True)

    for col, width in zip("ABCD", (30, 12, 22, 88)):
        ws2.column_dimensions[col].width = width

    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(cols))}{len(rows) + 1}"

    wb.save(path)
    return len(rows)


n1 = write_workbook(
    "Drone_Components_Top60.xlsx", COMP_COLS, COMPONENTS, T, "CMP",
    "Drone Components")
n2 = write_workbook(
    "Drone_Starter_Kits_Top60.xlsx", KIT_COLS, KITS, KT, "KIT",
    "Starter Kits")

print(f"components: {n1} rows | kits: {n2} rows")
