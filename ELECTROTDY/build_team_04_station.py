#!/usr/bin/env python3
"""
ELECTRODY - Team 04 Verification Station Generator (230 High-Priority Components)
===================================================================================
1. Includes all 136 GoRoBo components needing clean replacement images.
2. Plus 94 deduplicated, high-priority unverified components from Team 04 (#601-#800).
3. Total components: exactly 230 items.
"""

import os
import csv
import io
import json
import urllib.request
import ssl
import re

GOOGLE_SHEET_CSV_URL = (
    "https://docs.google.com/spreadsheets/d/1yn9_hZICRT1A2R6qPVkn2UlMP-4_qHlOHdZhCGgDO-4/gviz/tq"
    "?tqx=out:csv&gid=92757017"
)

WORKSPACE_ROOT = os.path.dirname(os.path.abspath(__file__))
TEAM_HTML_PATH = os.path.join(WORKSPACE_ROOT, "manual_verification_batches", "team_htmls", "team_04_person_04.html")
PUBLIC_PATH = os.path.join(WORKSPACE_ROOT, "frontend", "public", "team_04.html")
ROOT_PATH = os.path.join(WORKSPACE_ROOT, "team_04_person_04.html")

ctx = ssl.create_default_context()
ctx.check_hostname = False
ctx.verify_mode = ssl.CERT_NONE

def fetch_sheet_rows():
    print("Fetching master catalog from Google Sheets...")
    req = urllib.request.Request(
        GOOGLE_SHEET_CSV_URL, 
        headers={"User-Agent": "Mozilla/5.0"}
    )
    with urllib.request.urlopen(req, context=ctx, timeout=15) as resp:
        content = resp.read().decode("utf-8")
    
    reader = csv.reader(io.StringIO(content))
    all_rows = list(reader)
    return all_rows[1:]

# Blocklist of tokens / patterns found in Team 1 or Team 5 to guarantee 100% unique data
blocked_patterns = [
    # Team 1 components (#1 - #200)
    r'\bTURBIDITY\b', r'\bSOLDERING\s+IRON\b', r'\bMULTIMETER\b', r'\bWATER\s+FLOW\b',
    r'\bTOUCH\b', r'\bVIBRATION\b', r'\bSOUND\b', r'\bTILT\b', r'\bVOLTAGE\s+SENSOR\b',
    r'\bWATER\s+LEVEL\b', r'\bSOLENOID\s+VALVE\b', r'\bRAINDROP\b', r'\bMQ\s*\d+\b',
    r'\bTCS3200\b', r'\bBMP\d+\b', r'\bBME\d+\b', r'\bDRV8825\b', r'\bTB6612\b',
    r'\bTB6600\b', r'\bL298\b', r'\bL293\b', r'\bA4988\b', r'\bACS712\b', r'\bADXL345\b',
    r'\bBH1750\b', r'\bDHT\d+\b', r'\bDS3231\b', r'\bESP32\b', r'\bESP8266\b',
    r'\bHC-SR04\b', r'\bHX710B\b', r'\bHX711\b', r'\bLM2596\b', r'\bMAX3010\d\b',
    r'\bMG995\b', r'\bMLX90614\b', r'\bMP1584\b', r'\bMPR121\b', r'\bMT3608\b',
    r'\bMX1508\b', r'\bNRF24L01\b', r'\bOLED\b', r'\bOV2640\b', r'\bPCA9685\b',
    r'\bRC522\b', r'\bSG90\b', r'\bSG92R\b', r'\bSIM900\w*\b', r'\bSTM32\w*\b',
    r'\bTP4056\b', r'\bULN2003\b', r'\bVL53L0X\b', r'\bXL4015\b', r'\bXL6009\b',
    r'\bYFS\d+\b', r'\bZMCT\w*\b', r'\bZMPT\w*\b',
    
    # Team 5 components (#801 - #1000)
    r'\bDS18B20\b', r'\bENC28J60\b', r'\bGPSL80\b', r'\bGSM800\w*\b', r'\bGSM808\b',
    r'\bINA129\b', r'\bINMP441\b', r'\bIRF520\b', r'\bLM317\b', r'\bLM324\b',
    r'\bLM358\b', r'\bLM7805\b', r'\bMAX98357\b', r'\bMCP2551\b', r'\bNE555\b',
    r'\bNRF52840\b', r'\bPC817\b', r'\bPIC1[268]F\w*\b', r'\bRF433\w*\b', r'\bRJ45\b',
    r'\bRS232\b', r'\bRS485\b', r'\bRX480\b', r'\bRXB15\b', r'\bSN65HVD230\b',
    r'\bTIP122\b', r'\bTP5100\b', r'\bTPA3116D2\b', r'\bVS1838B\b', r'\bW5100\b',
    r'\bW5500\b', r'\bWS2812\w*\b', r'\bXT60\b', r'\bLASER\s+DIODE\b', r'\bSLIDE\s+SWITCH\b',
    r'\bTFT\s*3\.5\b', r'\bBO\s+MOTOR\s+KIT\b', r'\bCH340\b', r'\bFT232\b'
]
compiled_blocks = [re.compile(p, re.IGNORECASE) for p in blocked_patterns]

def is_blocked(name):
    for pat in compiled_blocks:
        if pat.search(name):
            return True
    return False

def get_canonical_key(name, cat):
    n = name.upper().strip()
    n = re.sub(r'\(.*?\)', '', n)
    n = re.sub(r'[^A-Z0-9]', ' ', n)
    n = ' '.join(n.split())
    
    # Exclude generic logic gate Motorola chips with broken/generic placeholders
    if re.search(r'(74\d{2,4}|CD40\d{2}|MJE\d+|A29040|H11G1|7908).*-MOTOROLA', name, re.IGNORECASE):
        return 'SKIP'
    # Exclude individual single 0.25W low-value resistors/caps
    if re.search(r'^\d+(\.\d+)?\s*(Ohm|ohms|k\s*ohm|uf)\b', name, re.IGNORECASE):
        return 'SKIP'
    if name in ['SOLDERING SPONGE', 'Soldering flux', 'Glue Stick Large 5 Nos']:
        return 'SKIP'

    # Canonicalize sensors & modules to avoid duplicates
    if 'LOAD CELL' in n:
        if '20KG' in n: return 'LOAD_CELL_20KG'
        if '10KG' in n: return 'LOAD_CELL_10KG'
        if '5KG' in n: return 'LOAD_CELL_5KG'
        return 'LOAD_CELL_GENERIC'
    if 'PRESSURE SENSOR' in n and 'HX710' in n: return 'SENSOR_HX710'
    if 'TCRT5000' in n: return 'SENSOR_TCRT5000'
    if 'STRAIN GAUGE' in n or 'STRAIN GAUGES' in n: return 'STRAIN_GAUGE_BX120'
    if 'MICROW SW' in n or 'MIRROR SENSOR' in n:
        if 'MIRROR' in n: return 'MIRROR_SENSOR_SWITCH_12V'
        return 'MICRO_SWITCH_SENSOR_MODULE'
    if 'VOLTAGE TO CURRENT' in n: return 'SENSOR_V_TO_I'
    if 'WCS1800' in n: return 'SENSOR_WCS1800_CURRENT'
    if 'WEIGHT SENSOR' in n: return 'SENSOR_WEIGHT'
    if 'TCST1300' in n: return 'SENSOR_TCST1300'
    if 'CHASIS' in n or 'CHASSIS' in n:
        if 'RED' in n: return 'ROBOT_CHASSIS_RED'
        return 'ROBOT_CHASSIS_BLACK'
    if 'SOLENOID LOCK' in n:
        if 'BIG' in n: return 'SOLENOID_LOCK_BIG'
        return 'SOLENOID_LOCK_SMALL'
    if 'ROBOTIC ARM GRIPPER' in n:
        if 'DC MOTOR' in n: return 'ROBOTIC_ARM_GRIPPER_DC'
        return 'ROBOTIC_ARM_GRIPPER'
    if 'NEEMA 17' in n or 'NEMA 17' in n:
        if 'BIG' in n: return 'STEPPER_NEMA17_BIG'
        return 'STEPPER_NEMA17_SMALL'
    if 'MECANUM' in n:
        if '80MM' in n: return 'MECANUM_80MM'
        return 'MECANUM_60MM'
    if 'KEYPAD' in n:
        if '4X4' in n: return 'KEYPAD_4X4'
        if '4X5' in n: return 'KEYPAD_4X5'
        if '4X3' in n: return 'KEYPAD_4X3'
        if '1X4' in n: return 'KEYPAD_1X4'
    if '775 MOTOR' in n: return 'MOTOR_775_DC'
    if '555 MOTOR' in n: return 'MOTOR_555_DC'
    if 'SIDE SHAFT MOTOR' in n:
        m = re.search(r'(\d+)\s*RPM', n)
        rpm = m.group(1) if m else 'GENERIC'
        return f'MOTOR_SIDE_SHAFT_{rpm}RPM'
    if 'HTE MOTOR' in n:
        m = re.search(r'(\d+)\s*RPM', n)
        rpm = m.group(1) if m else 'GENERIC'
        return f'MOTOR_HTE_{rpm}RPM'
    if 'MOTOR-BIG' in n or 'MOTOR BIG' in n:
        m = re.search(r'(\d+)\s*RPM', n)
        rpm = m.group(1) if m else 'GENERIC'
        return f'MOTOR_HIGH_TORQUE_{rpm}RPM'
    if 'MOTOR 12V' in n or 'MOTOR-12V' in n:
        m = re.search(r'(\d+)\s*RPM', n)
        if m: return f'MOTOR_12V_{m.group(1)}RPM'
    if 'BLDC' in n:
        if '1800KV' in n: return 'MOTOR_BLDC_1800KV'
        return 'MOTOR_BLDC_GENERIC'
    if 'RELAY' in n:
        if '16 CH' in n or '16CH' in n: return 'RELAY_16CH_5V'
        if '8 CH' in n or '8CH' in n: return 'RELAY_8CH_5V'
        if '4 CH' in n or '4CH' in n:
            if '12V' in n: return 'RELAY_4CH_12V'
            return 'RELAY_4CH_5V'
        if '2 CH' in n or '2CH' in n:
            if '12V' in n: return 'RELAY_2CH_12V'
            return 'RELAY_2CH_5V'
        if '1 CH' in n or '1CH' in n:
            if '12V' in n: return 'RELAY_1CH_12V'
            if 'T90' in n: return 'RELAY_T90_1CH'
            return 'RELAY_1CH_5V'
        if 'T90' in n and '2CH' in n: return 'RELAY_T90_2CH'
        if 'SOLID STATE' in n:
            if '2C' in n or '2CH' in n: return 'RELAY_SSR_2CH'
            return 'RELAY_SSR_1CH'
        if 'TIMER' in n: return 'RELAY_TIMER_5V'
        if 'SPDT' in n or 'SPST' in n or 'SUGAR CUBE' in n:
            if '12V' in n: return 'RELAY_SUGAR_12V'
            return 'RELAY_SUGAR_5V'
    if 'DRONE' in n or 'DM002' in n or 'K K' in n:
        if 'DM002' in n: return 'DRONE_DM002'
        if '998' in n: return 'DRONE_998PRO'
        if 'E88' in n: return 'DRONE_E88'
        if '2.1.5' in n or 'KK' in n: return 'DRONE_KK215'
    if 'BREADBOARD' in n:
        if 'SUPPLY' in n: return 'BREADBOARD_MB102_SUPPLY'
        return 'BREADBOARD_MB102'
    if 'PWM POWER DRIVER' in n or 'ZK-PP2K' in n: return 'PWM_DRIVER_ZK_PP2K'
    if 'TA6586' in n: return 'DRIVER_TA6586'
    if 'CAN MODULE' in n or 'MCP2515' in n or 'CAN BUS' in n: return 'CAN_MODULE_MCP2515'
    if 'DF MINI PLAYER' in n or 'MP3' in n: return 'DFPLAYER_MINI_MP3'
    if 'MAX31865' in n: return 'MAX31865_RTD_CONVERTER'
    if 'PZEM-004T' in n or 'ENERGY METER' in n: return 'PZEM_004T_ENERGY_METER'
    if 'APM 2.8' in n or 'APM2.8' in n: return 'APM_28_FLIGHT_CONTROLLER'
    if 'TSC2561' in n: return 'LUMINITY_TSC2561'
    if 'MAX44009' in n: return 'LIGHT_MAX44009'
    if 'MPU9250' in n: return 'IMU_MPU9250'
    if 'NPK' in n: return 'NPK_SENSOR_5V'
    if 'PH SENSOR' in n:
        if 'SET' in n: return 'PH_SENSOR_SET'
        return 'PH_SENSOR_MODULE'
    if 'SHARP' in n or 'GP2Y' in n: return 'SHARP_GP2Y_DISTANCE'
    if 'JOYSTICK' in n: return 'ANALOG_JOYSTICK'
    if 'GLUE GUN' in n: return 'GLUE_GUN_60W'
    if '4 CHANNEL 27MHZ' in n: return 'RF_4CH_27MHZ_TOY_MODULE'
    return n

def select_230_components(rows):
    gorobo_136 = []
    candidate_pool = []

    for idx, r in enumerate(rows):
        if len(r) <= 9: continue
        gid = int(r[0]) if r[0].isdigit() else idx + 1
        batch = r[1]
        cid = r[3]
        name = r[4].strip()
        cat = r[5].strip()
        price = float(r[6].replace(",", "").strip() or "0")
        source = r[7].strip()
        orig_img = r[8].strip()
        ver_img = r[9].strip()
        status = r[10].strip() if len(r) > 10 else "pending"
        
        item = {
            "gidx": gid,
            "batch": batch,
            "id": cid,
            "name": name,
            "category": cat,
            "price": price,
            "source": source,
            "orig_image": orig_img,
            "verified_image": ver_img,
            "status": status,
            "notes": r[13].strip() if len(r) > 13 else ""
        }
        
        is_gorobo_unverified = "gorobo" in ver_img.lower() or "amazecc" in ver_img.lower() or ("gorobo" in orig_img.lower() and not ver_img)
        
        if is_gorobo_unverified:
            item["is_gorobo"] = True
            gorobo_136.append(item)
            continue
            
        # Exclude Team 1 (1-200) and Team 5 (801-1000)
        if 1 <= gid <= 200 or 801 <= gid <= 1000:
            continue
            
        if is_blocked(name):
            continue
            
        key = get_canonical_key(name, cat)
        if key == 'SKIP':
            continue
            
        item["is_gorobo"] = False
        item["key"] = key
        candidate_pool.append(item)

    print(f"Found {len(gorobo_136)} GoRoBo components needing replacement images.")
    needed = 230 - len(gorobo_136)
    
    # Deduplicate candidate items by canonical key
    by_key = {}
    for it in candidate_pool:
        k = it['key']
        if k not in by_key:
            by_key[k] = it
        else:
            cur = by_key[k]
            # Prioritize Team 4 items (601-800)
            if (601 <= it['gidx'] <= 800) and not (601 <= cur['gidx'] <= 800):
                by_key[k] = it
            elif (601 <= it['gidx'] <= 800) == (601 <= cur['gidx'] <= 800):
                if it['price'] > cur['price']:
                    by_key[k] = it

    unique_candidates = list(by_key.values())

    # Prioritize Team 4 range (601-800) and high-value unique sensors/robotics
    def priority_score(x):
        score = 0
        gid = x['gidx']
        if 601 <= gid <= 800:
            score += 1000
        name_u = x['name'].upper()
        if any(k in name_u for k in ['FLIGHT', 'APM', 'CAN', 'MP3', 'PZEM', 'MAX31865', 'TSC2561', 'MAX44009', 'MPU9250', 'NPK', 'PH SENSOR']):
            score += 200
        if any(k in name_u for k in ['DRONE', 'MECANUM', 'ROBOTIC', 'NEMA', 'NEEMA', 'ZK-PP2K', 'TA6586', 'SOLENOID']):
            score += 150
        if any(k in name_u for k in ['KEYPAD', 'RELAY', 'LOAD CELL', 'MOTOR', 'BREADBOARD']):
            score += 80
        score += min(x['price'] / 10.0, 50)
        return -score

    unique_candidates.sort(key=priority_score)
    selected_94 = unique_candidates[:needed]

    combined = gorobo_136 + selected_94
    print(f"Total components selected for Team 04: {len(combined)} (136 GoRoBo + {len(selected_94)} unique non-T1/T5 components)")

    # Format for JSON embed
    final_items = []
    for idx, it in enumerate(combined):
        gidx = it["gidx"]
        cid = it["id"]
        sku = f"ETD-{gidx:04d}"
        
        orig_img = it["orig_image"]
        ver_img = it["verified_image"]
        current_img = ver_img if ver_img else orig_img
        
        status = it["status"].lower()
        if status not in ["approved", "flagged"]:
            status = "approved" if ver_img and "gorobo.amazecc" not in ver_img else "pending"

        final_items.append({
            "lidx": idx + 1,
            "gidx": gidx,
            "batch": it["batch"],
            "id": cid,
            "sku": sku,
            "name": it["name"],
            "category": it["category"],
            "price": it["price"],
            "origImage": orig_img,
            "verifiedImage": ver_img or orig_img,
            "currentImage": current_img,
            "status": status,
            "is_gorobo": "gorobo" in orig_img.lower() or "gorobo" in ver_img.lower(),
            "notes": it["notes"]
        })

    return final_items

def build_html(items_json):
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="referrer" content="no-referrer">
<title>ELECTRODY · Team 04 · High-Priority Image Verification Station (230 Components)</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
*,*::before,*::after{{box-sizing:border-box;margin:0;padding:0}}
:root{{
  --bg:#070a12;--bg-card:#0e1424;--bg-card-hover:#141d33;--bg-input:#0a0f1d;
  --border:rgba(255,255,255,0.08);--border-hover:rgba(16,185,129,0.45);--border-focus:rgba(6,182,212,0.5);
  --emerald:#10b981;--emerald-light:#34d399;--emerald-glow:rgba(16,185,129,0.2);
  --cyan:#06b6d4;--cyan-light:#22d3ee;--cyan-glow:rgba(6,182,212,0.2);
  --amber:#f59e0b;--amber-light:#fbbf24;
  --rose:#f43f5e;--rose-light:#fb7185;
  --purple:#8b5cf6;
  --text-primary:#f8fafc;--text-secondary:#94a3b8;--text-muted:#64748b;
  --radius-sm:6px;--radius-md:10px;--radius-lg:16px;
  --font-sans:'Plus Jakarta Sans',sans-serif;--font-mono:'JetBrains Mono',monospace;
}}
body{{
  font-family:var(--font-sans);background:var(--bg);color:var(--text-primary);
  min-height:100vh;line-height:1.5;-webkit-font-smoothing:antialiased;
}}
.bg-mesh{{
  position:fixed;inset:0;pointer-events:none;z-index:0;
  background:
    radial-gradient(circle at 10% 0%, rgba(16,185,129,0.06) 0%, transparent 50%),
    radial-gradient(circle at 90% 10%, rgba(6,182,212,0.06) 0%, transparent 45%);
}}
.bg-grid{{
  position:fixed;inset:0;pointer-events:none;z-index:0;
  background-image:linear-gradient(to right,rgba(255,255,255,0.02) 1px,transparent 1px),linear-gradient(to bottom,rgba(255,255,255,0.02) 1px,transparent 1px);
  background-size:36px 36px;
}}
header{{
  position:sticky;top:0;z-index:100;
  background:rgba(7,10,18,0.88);backdrop-filter:blur(18px);
  border-bottom:1px solid var(--border);
}}
.header-inner{{
  max-width:1640px;margin:0 auto;padding:0 1.5rem;height:64px;
  display:flex;align-items:center;justify-content:space-between;gap:1rem;
}}
.brand-box{{display:flex;align-items:center;gap:0.75rem}}
.brand-icon{{
  width:36px;height:36px;border-radius:var(--radius-md);
  background:linear-gradient(135deg,var(--emerald),var(--cyan));
  display:flex;align-items:center;justify-content:center;font-weight:900;font-size:1.1rem;color:#000;
  box-shadow:0 0 16px var(--emerald-glow);
}}
.brand-title{{font-size:1.1rem;font-weight:800;letter-spacing:-0.02em}}
.brand-badge{{
  font-family:var(--font-mono);font-size:0.65rem;font-weight:700;
  padding:2px 8px;border-radius:999px;background:rgba(139,92,246,0.15);
  color:#c084fc;border:1px solid rgba(139,92,246,0.3);
}}
.header-actions{{display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap}}
.btn{{
  font-family:var(--font-mono);font-size:0.75rem;font-weight:700;
  padding:0.45rem 0.85rem;border-radius:var(--radius-sm);
  border:1px solid var(--border);background:var(--bg-card);color:var(--text-primary);
  cursor:pointer;display:inline-flex;align-items:center;gap:0.4rem;
  transition:all 0.15s ease;
}}
.btn:hover{{background:var(--bg-card-hover);border-color:var(--border-hover);transform:translateY(-1px)}}
.btn-primary{{background:var(--emerald);color:#000;border-color:var(--emerald);box-shadow:0 0 14px var(--emerald-glow)}}
.btn-primary:hover{{background:var(--emerald-light);border-color:var(--emerald-light)}}
.btn-cyan{{background:rgba(6,182,212,0.15);color:var(--cyan-light);border-color:rgba(6,182,212,0.4)}}
.btn-cyan:hover{{background:var(--cyan);color:#000}}

.telemetry-strip{{
  background:rgba(14,20,36,0.6);border-bottom:1px solid var(--border);
  padding:0.75rem 1.5rem;position:sticky;top:64px;z-index:90;backdrop-filter:blur(14px);
}}
.telemetry-inner{{
  max-width:1640px;margin:0 auto;
  display:flex;align-items:center;justify-content:space-between;gap:1.5rem;flex-wrap:wrap;
}}
.progress-box{{flex:1;min-width:280px;display:flex;align-items:center;gap:0.75rem}}
.progress-bar-wrap{{flex:1;height:8px;background:rgba(255,255,255,0.06);border-radius:999px;overflow:hidden}}
.progress-bar-fill{{
  height:100%;width:0%;border-radius:999px;
  background:linear-gradient(90deg,var(--emerald),var(--cyan));
  transition:width 0.3s ease;box-shadow:0 0 10px var(--emerald-glow);
}}
.progress-text{{font-family:var(--font-mono);font-size:0.75rem;font-weight:700;color:var(--text-secondary);white-space:nowrap}}

.sync-status-pill{{
  font-family:var(--font-mono);font-size:0.72rem;font-weight:700;
  padding:0.25rem 0.65rem;border-radius:999px;display:flex;align-items:center;gap:0.4rem;
  background:rgba(16,185,129,0.1);border:1px solid rgba(16,185,129,0.3);color:var(--emerald-light);
}}
.live-dot{{width:6px;height:6px;border-radius:50%;background:var(--emerald);box-shadow:0 0 8px var(--emerald);animation:pulse 2s infinite}}
@keyframes pulse{{0%,100%{{opacity:1}}50%{{opacity:0.4}}}}

.stats-container{{max-width:1640px;margin:1.25rem auto 0;padding:0 1.5rem}}
.stats-grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:0.75rem}}
.stat-tile{{
  background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-md);
  padding:0.85rem 1rem;position:relative;overflow:hidden;
}}
.stat-label{{font-family:var(--font-mono);font-size:0.65rem;font-weight:700;text-transform:uppercase;color:var(--text-muted);letter-spacing:0.04em}}
.stat-value{{font-family:var(--font-mono);font-size:1.6rem;font-weight:900;color:var(--text-primary);margin-top:0.2rem}}
.stat-sub{{font-size:0.7rem;color:var(--text-secondary);margin-top:0.2rem}}

.toolbar-container{{max-width:1640px;margin:1.25rem auto 0;padding:0 1.5rem}}
.toolbar-inner{{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}}
.filter-pills{{display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap}}
.filter-pill{{
  font-family:var(--font-mono);font-size:0.72rem;font-weight:700;
  padding:0.35rem 0.75rem;border-radius:999px;border:1px solid var(--border);
  background:var(--bg-card);color:var(--text-secondary);cursor:pointer;transition:all 0.15s ease;
}}
.filter-pill:hover{{color:var(--text-primary);border-color:var(--border-hover)}}
.filter-pill.active{{background:var(--emerald);color:#000;border-color:var(--emerald);box-shadow:0 0 12px var(--emerald-glow)}}

.search-input-wrap{{position:relative;min-width:260px}}
.search-input{{
  width:100%;font-family:var(--font-mono);font-size:0.75rem;
  background:var(--bg-input);border:1px solid var(--border);border-radius:var(--radius-sm);
  padding:0.45rem 0.85rem;color:var(--text-primary);outline:none;transition:border-color 0.15s;
}}
.search-input:focus{{border-color:var(--emerald);box-shadow:0 0 0 2px var(--emerald-glow)}}

main{{max-width:1640px;margin:1.25rem auto 4rem;padding:0 1.5rem;position:relative;z-index:1}}
.card-grid{{
  display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:1rem;
}}

.item-card{{
  background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-md);
  padding:1rem;display:flex;flex-direction:column;justify-content:space-between;
  gap:0.75rem;transition:transform 0.2s ease,border-color 0.2s ease,box-shadow 0.2s ease;
  position:relative;overflow:hidden;
}}
.item-card:hover{{transform:translateY(-3px);border-color:var(--border-hover);box-shadow:0 12px 30px rgba(0,0,0,0.5)}}
.item-card.approved{{border-left:3px solid var(--emerald)}}
.item-card.flagged{{border-left:3px solid var(--rose)}}
.item-card.pending{{border-left:3px solid var(--amber)}}

.card-header{{display:flex;align-items:center;justify-content:space-between;gap:0.5rem}}
.sku-badge{{
  font-family:var(--font-mono);font-size:0.7rem;font-weight:700;
  padding:0.18rem 0.5rem;border-radius:var(--radius-sm);
  background:var(--bg-input);border:1px solid var(--border);color:var(--emerald-light);
  cursor:pointer;display:inline-flex;align-items:center;gap:0.3rem;
}}
.sku-badge:hover{{border-color:var(--emerald);background:var(--bg-card-hover)}}
.status-tag{{
  font-family:var(--font-mono);font-size:0.65rem;font-weight:700;
  padding:0.15rem 0.5rem;border-radius:999px;text-transform:uppercase;
}}
.status-tag.approved{{background:rgba(16,185,129,0.15);color:var(--emerald-light);border:1px solid rgba(16,185,129,0.3)}}
.status-tag.flagged{{background:rgba(244,63,94,0.15);color:var(--rose-light);border:1px solid rgba(244,63,94,0.3)}}
.status-tag.pending{{background:rgba(245,158,11,0.15);color:var(--amber-light);border:1px solid rgba(245,158,11,0.3)}}

.card-image-box{{
  width:100%;aspect-ratio:16/10;background:#ffffff;border-radius:var(--radius-sm);
  border:1px solid var(--border);overflow:hidden;display:flex;align-items:center;justify-content:center;
  padding:0.6rem;position:relative;cursor:zoom-in;
}}
.card-image-box img{{max-width:100%;max-height:100%;object-fit:contain;transition:transform 0.3s}}
.card-image-box:hover img{{transform:scale(1.08)}}
.img-broken-notice{{
  color:var(--rose-light);font-family:var(--font-mono);font-size:0.7rem;text-align:center;
  display:none;align-items:center;justify-content:center;flex-direction:column;gap:0.25rem;
}}

.card-title{{
  font-size:0.85rem;font-weight:700;color:var(--text-primary);
  line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;
  min-height:2.4em;
}}
.card-meta-strip{{
  display:flex;align-items:center;justify-content:space-between;gap:0.5rem;
  font-family:var(--font-mono);font-size:0.72rem;color:var(--text-secondary);
}}
.category-pill{{
  font-size:0.65rem;font-weight:600;padding:0.1rem 0.45rem;border-radius:4px;
  background:var(--bg-input);border:1px solid var(--border);color:var(--cyan-light);
  white-space:nowrap;max-width:160px;overflow:hidden;text-overflow:ellipsis;
}}
.price-tag{{color:var(--text-primary);font-weight:800}}

.url-input-wrap{{display:flex;flex-direction:column;gap:0.35rem}}
.url-input-row{{display:flex;gap:0.35rem}}
.url-field{{
  flex:1;font-family:var(--font-mono);font-size:0.68rem;
  background:var(--bg-input);border:1px solid var(--border);border-radius:var(--radius-sm);
  padding:0.35rem 0.55rem;color:var(--text-primary);outline:none;
}}
.url-field:focus{{border-color:var(--cyan);box-shadow:0 0 0 2px var(--cyan-glow)}}
.btn-preview{{
  padding:0.35rem 0.6rem;font-family:var(--font-mono);font-size:0.68rem;font-weight:700;
  background:rgba(6,182,212,0.15);color:var(--cyan-light);border:1px solid rgba(6,182,212,0.3);
  border-radius:var(--radius-sm);cursor:pointer;
}}
.btn-preview:hover{{background:var(--cyan);color:#000}}

.search-links-row{{
  display:flex;align-items:center;gap:0.3rem;flex-wrap:wrap;
}}
.search-chip{{
  font-family:var(--font-mono);font-size:0.62rem;font-weight:700;
  padding:0.15rem 0.45rem;border-radius:3px;text-decoration:none;
  background:rgba(255,255,255,0.04);border:1px solid var(--border);color:var(--text-secondary);
  transition:all 0.15s ease;
}}
.search-chip:hover{{background:var(--bg-card-hover);color:var(--text-primary);border-color:var(--border-hover)}}
.search-chip.google{{color:#60a5fa;border-color:rgba(96,165,250,0.3)}}
.search-chip.robu{{color:#34d399;border-color:rgba(52,211,153,0.3)}}
.search-chip.amazon{{color:#fbbf24;border-color:rgba(251,191,36,0.3)}}
.search-chip.probots{{color:#c084fc;border-color:rgba(192,132,252,0.3)}}
.search-chip.quartz{{color:#f43f5e;border-color:rgba(244,63,94,0.3)}}

.card-actions{{
  display:grid;grid-template-columns:1fr 1fr;gap:0.4rem;padding-top:0.5rem;
  border-top:1px solid var(--border);
}}
.action-btn{{
  font-family:var(--font-mono);font-size:0.72rem;font-weight:700;
  padding:0.4rem 0.5rem;border-radius:var(--radius-sm);cursor:pointer;
  display:flex;align-items:center;justify-content:center;gap:0.3rem;
  border:1px solid transparent;transition:all 0.15s ease;
}}
.action-btn.approve{{background:rgba(16,185,129,0.15);color:var(--emerald-light);border-color:rgba(16,185,129,0.3)}}
.action-btn.approve:hover{{background:var(--emerald);color:#000}}
.action-btn.flag{{background:rgba(244,63,94,0.12);color:var(--rose-light);border-color:rgba(244,63,94,0.3)}}
.action-btn.flag:hover{{background:var(--rose);color:#fff}}

.toast{{
  position:fixed;bottom:24px;right:24px;z-index:999;
  background:rgba(14,20,36,0.95);backdrop-filter:blur(12px);
  border:1px solid var(--emerald);border-radius:var(--radius-md);
  padding:0.75rem 1.25rem;font-family:var(--font-mono);font-size:0.8rem;
  color:var(--text-primary);box-shadow:0 10px 30px rgba(0,0,0,0.5);
  display:none;align-items:center;gap:0.5rem;animation:slideUp 0.25s ease;
}}
@keyframes slideUp{{from{{transform:translateY(20px);opacity:0}}to{{transform:translateY(0);opacity:1}}}}

.zoom-modal{{
  position:fixed;inset:0;background:rgba(5,8,15,0.85);backdrop-filter:blur(8px);
  z-index:500;display:none;align-items:center;justify-content:center;padding:2rem;cursor:zoom-out;
}}
.zoom-modal.active{{display:flex}}
.zoom-modal img{{max-width:90vw;max-height:85vh;border-radius:var(--radius-md);background:#ffffff;padding:1rem;object-fit:contain}}
</style>
</head>
<body>
<div class="bg-mesh"></div>
<div class="bg-grid"></div>

<!-- HEADER -->
<header>
  <div class="header-inner">
    <div class="brand-box">
      <div class="brand-icon">⚡</div>
      <div>
        <div class="brand-title">ELECTRODY</div>
        <div style="font-family:var(--font-mono);font-size:0.65rem;color:var(--text-muted)">HIGH-PRIORITY VERIFICATION STATION</div>
      </div>
      <span class="brand-badge">TEAM 04 · TARGET: 230 COMPONENTS (TODAY'S GOAL)</span>
    </div>

    <div class="header-actions">
      <button class="btn btn-primary" onclick="saveLocalEdits(); showToast('💾 All verification changes saved to local storage!')">
        💾 Save Progress
      </button>
      <button class="btn btn-cyan" onclick="exportVerifiedCSV()">
        📥 Export 230 Verified CSV
      </button>
    </div>
  </div>
</header>

<!-- TELEMETRY & PROGRESS -->
<div class="telemetry-strip">
  <div class="telemetry-inner">
    <div class="progress-box">
      <span class="progress-text" id="progRatio">0 / 230 VERIFIED</span>
      <div class="progress-bar-wrap">
        <div class="progress-bar-fill" id="progBarFill"></div>
      </div>
      <span class="progress-text" id="progPct">0%</span>
    </div>

    <div class="sync-status-pill" id="liveSyncStatus">
      <span class="live-dot"></span>
      <span id="syncStatusText">230 High-Priority Items Loaded</span>
    </div>
  </div>
</div>

<!-- STATS TILES -->
<div class="stats-container">
  <div class="stats-grid">
    <div class="stat-tile">
      <div class="stat-label">Total Assigned</div>
      <div class="stat-value" id="statTotal">230</div>
      <div class="stat-sub">136 GoRoBo + 94 Priority Items</div>
    </div>
    <div class="stat-tile">
      <div class="stat-label">Clean & Approved</div>
      <div class="stat-value" style="color:var(--emerald-light)" id="statApproved">0</div>
      <div class="stat-sub">Valid Photo Verified</div>
    </div>
    <div class="stat-tile">
      <div class="stat-label">Needs Replacement URL</div>
      <div class="stat-value" style="color:var(--rose-light)" id="statFlagged">0</div>
      <div class="stat-sub">Old Link / Missing Image</div>
    </div>
    <div class="stat-tile">
      <div class="stat-label">Pending Review</div>
      <div class="stat-value" style="color:var(--amber-light)" id="statPending">0</div>
      <div class="stat-sub">Awaiting Today's Decision</div>
    </div>
  </div>
</div>

<!-- TOOLBAR -->
<div class="toolbar-container">
  <div class="toolbar-inner">
    <div class="filter-pills">
      <button class="filter-pill active" onclick="setFilter('all', this)">All Items (230)</button>
      <button class="filter-pill" onclick="setFilter('needs_image', this)">Needs Image / Flagged</button>
      <button class="filter-pill" onclick="setFilter('gorobo_only', this)">GoRoBo Items (136)</button>
      <button class="filter-pill" onclick="setFilter('approved', this)">Approved</button>
      <button class="filter-pill" onclick="setFilter('pending', this)">Pending</button>
    </div>

    <div class="search-input-wrap">
      <input type="text" id="searchBox" class="search-input" placeholder="Search 230 items by name, SKU (ETD-0110), category..." oninput="handleSearch(this.value)">
    </div>
  </div>
</div>

<!-- MAIN WORKSPACE -->
<main>
  <div class="card-grid" id="cardGrid"></div>
</main>

<div class="toast" id="toast"></div>
<div class="zoom-modal" id="zoomModal" onclick="closeZoom()">
  <img id="zoomImg" src="" alt="Zoom Preview">
</div>

<script>
const STORAGE_KEY = "electrody_team_04_230_edits";

let items = {items_json};
let activeFilter = 'all';
let searchQuery = '';

function formatSku(id, gidx) {{
  if (!id) return `ETD-${{String(gidx).padStart(4, '0')}}`;
  const clean = String(id).replace(/^(om-|gorobo-)/i, '').replace(/[^a-zA-Z0-9]/g, '');
  return 'ETD-' + (clean.length > 8 ? clean.slice(0, 8).toUpperCase() : clean.toUpperCase().padStart(4, '0'));
}}

function initStation() {{
  const statusEl = document.getElementById('syncStatusText');
  
  // Merge saved local storage edits
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {{
    try {{
      const editsMap = JSON.parse(saved);
      items.forEach(it => {{
        if (editsMap[it.gidx]) {{
          Object.assign(it, editsMap[it.gidx]);
        }}
      }});
    }} catch (e) {{
      console.warn('Could not load local storage:', e);
    }}
  }}

  if (statusEl) {{
    statusEl.textContent = `${{items.length}} Target Components Loaded`;
  }}
  renderCards();
  updateStats();
}}

function saveLocalEdits() {{
  const editsMap = {{}};
  items.forEach(it => {{
    editsMap[it.gidx] = {{
      verifiedImage: it.verifiedImage,
      currentImage: it.currentImage,
      status: it.status,
      price: it.price
    }};
  }});
  localStorage.setItem(STORAGE_KEY, JSON.stringify(editsMap));
}}

function renderCards() {{
  const grid = document.getElementById('cardGrid');
  const q = searchQuery.toLowerCase().trim();

  const filtered = items.filter(it => {{
    if (activeFilter === 'approved' && it.status !== 'approved') return false;
    if (activeFilter === 'flagged' && it.status !== 'flagged') return false;
    if (activeFilter === 'pending' && it.status !== 'pending') return false;
    if (activeFilter === 'gorobo_only' && !it.is_gorobo) return false;
    if (activeFilter === 'needs_image' && (it.status === 'approved' && it.currentImage && !it.currentImage.includes('gorobo.amazecc'))) return false;

    if (q) {{
      const matchName = it.name.toLowerCase().includes(q);
      const matchSku = it.sku.toLowerCase().includes(q);
      const matchCat = it.category.toLowerCase().includes(q);
      const matchId = it.id.toLowerCase().includes(q);
      if (!matchName && !matchSku && !matchCat && !matchId) return false;
    }}
    return true;
  }});

  if (filtered.length === 0) {{
    grid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 4rem; background: var(--bg-card); border-radius: var(--radius-md); border: 1px solid var(--border)">
        <div style="font-size: 2rem; margin-bottom: 0.5rem">🔍</div>
        <div style="font-weight: 800; font-size: 1.1rem">No matching components found</div>
        <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 0.25rem">Try adjusting your filter or search query.</div>
      </div>
    `;
    return;
  }}

  grid.innerHTML = filtered.map(it => {{
    const qTerm = encodeURIComponent(it.name.replace(/for arduino|raspberry pi|compatible|module|diy|projects/gi, '').trim());
    const displayImg = it.currentImage || it.verifiedImage || it.origImage || '';

    return `
      <div class="item-card ${{it.status}}" id="card-${{it.gidx}}">
        <!-- Top Bar -->
        <div class="card-header">
          <button class="sku-badge" onclick="copyText('${{it.sku}}')" title="Copy SKU">
            <span>#${{it.lidx}} (GID:${{it.gidx}})</span> · <strong>${{it.sku}}</strong>
          </button>
          <span class="status-tag ${{it.status}}">${{it.status}}</span>
        </div>

        <!-- Image Box with GitHub Raw Mirror fallback -->
        <div class="card-image-box" onclick="openZoom('${{displayImg}}')">
          <img 
            src="${{displayImg}}" 
            alt="${{it.name}}" 
            loading="lazy" 
            onerror="if(!this.dataset.triedGithub && (this.src.includes('images/products/') || this.src.includes('gorobo.amazecc'))){{ this.dataset.triedGithub='true'; const f=this.src.split('/').pop(); this.src='https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/'+f; }} else {{ this.style.display='none'; this.nextElementSibling.style.display='flex'; }}"
          >
          <div class="img-broken-notice">
            <span>⚠️ Image Preview Error</span>
            <span style="font-size: 0.6rem; color: var(--text-muted)">Search below & paste clean link</span>
          </div>
        </div>

        <!-- Title & Category -->
        <div>
          <h3 class="card-title" title="${{it.name}}">${{it.name}}</h3>
          <div class="card-meta-strip" style="margin-top: 0.4rem">
            <span class="category-pill" title="${{it.category}}">${{it.category}}</span>
            <span class="price-tag">₹${{it.price}}</span>
          </div>
        </div>

        <!-- Quick Search Engine Links -->
        <div class="search-links-row">
          <a href="https://www.google.com/search?tbm=isch&q=${{qTerm}}+component" target="_blank" class="search-chip google">🔍 Google</a>
          <a href="https://robu.in/?s=${{qTerm}}&post_type=product" target="_blank" class="search-chip robu">⚡ Robu</a>
          <a href="https://www.amazon.in/s?k=${{qTerm}}" target="_blank" class="search-chip amazon">📦 Amazon</a>
          <a href="https://probots.co.in/catalogsearch/result/?q=${{qTerm}}" target="_blank" class="search-chip probots">🤖 Probots</a>
          <a href="https://quartzcomponents.com/search?q=${{qTerm}}" target="_blank" class="search-chip quartz">💎 Quartz</a>
        </div>

        <!-- URL Input & Actions -->
        <div class="url-input-wrap">
          <div class="url-input-row">
            <input 
              type="text" 
              id="inp-url-${{it.gidx}}" 
              class="url-field" 
              placeholder="Paste direct clean .png/.jpg link..." 
              value="${{it.verifiedImage || it.origImage || ''}}"
              oninput="handleUrlInput(${{it.gidx}}, this.value)"
              onkeydown="if(event.key==='Enter'){{ event.preventDefault(); approveItem(${{it.gidx}}); }}"
            >
            <button class="btn-preview" onclick="previewImage(${{it.gidx}})">Preview</button>
          </div>

          <div class="card-actions">
            <button class="action-btn approve" onclick="approveItem(${{it.gidx}})">
              ✓ Approve
            </button>
            <button class="action-btn flag" onclick="flagItem(${{it.gidx}})">
              ✗ Flag Broken
            </button>
          </div>
        </div>
      </div>
    `;
  }}).join('');
}}

function handleUrlInput(gidx, val) {{
  const it = items.find(d => d.gidx === gidx);
  if (!it) return;
  const cleanVal = val.trim();
  it.verifiedImage = cleanVal;
  if (cleanVal) {{
    it.currentImage = cleanVal;
    updateCardDOM(it);
  }}
  saveLocalEdits();
}}

function updateCardDOM(it) {{
  const card = document.getElementById(`card-${{it.gidx}}`);
  if (!card) return;
  
  // Update card class
  card.className = `item-card ${{it.status}}`;
  
  // Update status badge
  const badge = card.querySelector('.status-tag');
  if (badge) {{
    badge.className = `status-tag ${{it.status}}`;
    badge.textContent = it.status;
  }}
  
  // Update image
  const img = card.querySelector('.card-image-box img');
  const errNotice = card.querySelector('.img-broken-notice');
  const displaySrc = it.currentImage || it.verifiedImage || it.origImage || '';
  
  if (img && displaySrc) {{
    img.style.display = 'block';
    img.removeAttribute('data-tried-github');
    img.src = displaySrc;
    if (errNotice) errNotice.style.display = 'none';
  }}
  
  updateStats();
}}

function previewImage(gidx) {{
  const inp = document.getElementById(`inp-url-${{gidx}}`);
  if (!inp || !inp.value.trim()) return showToast('⚠️ Paste an image URL first!');
  const it = items.find(d => d.gidx === gidx);
  if (it) {{
    it.verifiedImage = inp.value.trim();
    it.currentImage = inp.value.trim();
    updateCardDOM(it);
    saveLocalEdits();
    showToast(`👁 Preview updated for #${{it.lidx}}`);
  }}
}}

function approveItem(gidx) {{
  const it = items.find(d => d.gidx === gidx);
  if (!it) return;
  const inp = document.getElementById(`inp-url-${{gidx}}`);
  if (inp && inp.value.trim()) {{
    it.verifiedImage = inp.value.trim();
    it.currentImage = inp.value.trim();
  }}
  it.status = 'approved';
  updateCardDOM(it);
  saveLocalEdits();
  showToast(`✓ Approved #${{it.lidx}}: ${{it.sku}}`);
}}

function flagItem(gidx) {{
  const it = items.find(d => d.gidx === gidx);
  if (!it) return;
  it.status = 'flagged';
  updateCardDOM(it);
  saveLocalEdits();
  showToast(`✗ Flagged #${{it.lidx}} (GID:${{gidx}})`);
}}

function updateStats() {{
  const total = items.length;
  const approved = items.filter(d => d.status === 'approved').length;
  const flagged = items.filter(d => d.status === 'flagged').length;
  const pending = items.filter(d => d.status === 'pending').length;

  document.getElementById('statTotal').textContent = total;
  document.getElementById('statApproved').textContent = approved;
  document.getElementById('statFlagged').textContent = flagged;
  document.getElementById('statPending').textContent = pending;

  const pct = total > 0 ? Math.round((approved / total) * 100) : 0;
  document.getElementById('progPct').textContent = `${{pct}}%`;
  document.getElementById('progRatio').textContent = `${{approved}} / ${{total}} VERIFIED`;
  document.getElementById('progBarFill').style.width = `${{pct}}%`;
}}

function setFilter(filter, btn) {{
  activeFilter = filter;
  document.querySelectorAll('.filter-pill').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  renderCards();
}}

function handleSearch(val) {{
  searchQuery = val;
  renderCards();
}}

function copyText(txt) {{
  navigator.clipboard?.writeText(txt);
  showToast(`📋 Copied: ${{txt}}`);
}}

function exportVerifiedCSV() {{
  const headers = ['Local ID', 'Global ID', 'Batch', 'Component ID', 'SKU', 'Name', 'Category', 'Price (INR)', 'Verified Image', 'Status'];
  const rows = items.map(it => [
    it.lidx,
    it.gidx,
    it.batch,
    it.id,
    it.sku,
    `"${{it.name.replace(/"/g, '""')}}"`,
    `"${{it.category}}"`,
    it.price,
    `"${{it.verifiedImage || it.currentImage || ''}}"`,
    it.status
  ]);

  const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\\n');
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `team_04_230_verified_${{new Date().toISOString().slice(0,10)}}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast('📥 Downloaded Team 04 (230 components) verified CSV file!');
}}

function openZoom(src) {{
  if (!src) return;
  const modal = document.getElementById('zoomModal');
  const img = document.getElementById('zoomImg');
  img.src = src;
  modal.classList.add('active');
}}
function closeZoom() {{
  document.getElementById('zoomModal').classList.remove('active');
}}

let _toastTimer;
function showToast(msg) {{
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.display = 'flex';
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => {{ t.style.display = 'none'; }}, 2400);
}}

// Initialize
initStation();
</script>
</body>
</html>
"""

def generate():
    raw_rows = fetch_sheet_rows()
    items = select_230_components(raw_rows)
    items_json = json.dumps(items)
    
    html_content = build_html(items_json)
    
    paths = [
        TEAM_HTML_PATH,
        PUBLIC_PATH,
        ROOT_PATH,
        os.path.join(WORKSPACE_ROOT, "frontend", "public", "team_04_person_04.html")
    ]
    
    for path in paths:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(html_content)
        print(f"  ✓ Written {len(items)} items station to: {os.path.relpath(path, WORKSPACE_ROOT)}")
        
    print(f"✨ Team 04 Verification Station successfully generated with exactly {len(items)} items!")

if __name__ == "__main__":
    generate()
