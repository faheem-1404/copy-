"""Curated Robocraze product map.

matched=True  -> same brand AND same model as listed in the Excel.
matched=False -> different brand/variant but the same product class/spec,
                 so the image is indicative only. Flagged in Notes.
Keys are the Excel row IDs. Values are Robocraze Shopify product handles.
"""

CURATED = {
    # --- EXACT: same brand and model -------------------------------------
    "CMP-012": ("radiomaster-zorro-elrs-drone-controller-remote-2-4ghz-radio-transmitter-for-fpv-rc-drones", True),
    "CMP-013": ("radiomaster-boxer-portable-2-4ghz-elrs-drone-transmitter", True),
    "CMP-018": ("radiomaster-rp1-v2-expresslrs-2-4-ghz-nano-receiver-for-rc-drone", True),
    "CMP-020": ("hglrc-m100-mini-gps", True),
    "CMP-005": ("lipo-battery-voltage-tester", True),
    "CMP-003": ("xt60-connector-pair", True),

    # --- EQUIVALENT: same product class, different brand/variant --------
    "CMP-001": ("skyrc-pc1080-dual-channel-lipo-battery-charger", False),
    "CMP-008": ("2-5mm-heat-shrink-tube-black-1-meter", False),
    "CMP-009": ("gripx-precision-screwdriver-set", False),
    "CMP-010": ("hglrc-rc2-electric-soldering-iron", False),
    "CMP-014": ("hglrc-elrs-2-4g-receiver", False),
    "CMP-016": ("radiomaster-rp4td-expresslrs-2-4ghz-diversity-nano-drone-receiver-with-dual-antennas", False),
    "CMP-032": ("speedybee-f405-bls-50a-30x30-4-in-1-esc", False),
    "CMP-033": ("emax-eco-ii-series-2207-1700kv-brushless-motor-for-fpv-racing-drones", False),
    "CMP-034": ("5040-5x4x3-tri-blade-cw-ccw-propeller-any-color-2pcs", False),
    "CMP-037": ("hglrc-zeus-800mw-smart-mounting-20-20-30-30-vtx", False),
    "CMP-039": ("t-motor-p15-5-drone-propeller-pair-2pcs", False),
    "CMP-047": ("speedybee-f7-v3-flight-controller", False),
    "CMP-060": ("pixhawk-2-4-8-drone-flight-controller-px4-32-bit-autopilot", False),
}
