#!/usr/bin/env python3
"""
Fetch all desk orders from Firebase Firestore and analyze component popularity.
Exports results to Excel file.

Requires:
  - Firebase Admin SDK service account key JSON file
  - The key must have permission to read /deskOrders collection

Usage:
  1. Get a service account key from Firebase Console > Project Settings > Service Accounts
  2. Save it as `serviceAccountKey.json` in this directory
  3. Run: python3 fetch_desk_orders.py
  4. Results saved to: fetch_desk_orders_report.xlsx
"""

import os
from collections import defaultdict

import firebase_admin
from firebase_admin import credentials
from firebase_admin import firestore
from openpyxl import Workbook


def main():
    # Initialize Firebase Admin with service account
    key_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "serviceAccountKey.json")

    if not os.path.exists(key_path):
        print(f"ERROR: Service account key not found at: {key_path}")
        print("=" * 60)
        print("To get a service account key:")
        print("  1. Go to Firebase Console -> Project Settings -> Service Accounts")
        print("  2. Click 'Generate new private key'")
        print("  3. Save the JSON file as 'serviceAccountKey.json' in this directory")
        print("=" * 60)
        return

    cred = credentials.Certificate(key_path)
    firebase_admin.initialize_app(cred)
    db = firestore.client()

    print("Fetching all desk orders from Firebase...\n")

    # Reference the deskOrders collection - stream() handles pagination automatically
    desk_ref = db.collection("deskOrders")
    docs = list(desk_ref.stream())

    all_items = []

    for doc in docs:
        data = doc.to_dict()
        items = data.get("items", [])
        if not items:
            continue
        # items is an array of {name, sku, qty, price, ...}
        for item in items:
            name = item.get("name", "") or ""
            sku = item.get("sku", "") or ""
            price = float(item.get("price") or 0)
            qty = int(item.get("qty") or 1)
            all_items.append({
                "name": name,
                "sku": sku,
                "price": price,
                "qty": qty,
            })

    if not all_items:
        print("No desk order items found. Check that:")
        print("  - The service account has permission to read deskOrders")
        print("  - There are desk orders in the database")
        print("  - Orders have items with name/sku/price fields")
        return

    # Aggregate component statistics
    component_stats = defaultdict(lambda: {
        "name": "",
        "total_qty": 0,
        "total_revenue": 0.0,
        "skus": set(),
        "order_count": 0,
    })

    for item in all_items:
        key = item["name"].strip()
        if not component_stats[key]["name"]:
            component_stats[key]["name"] = key
        component_stats[key]["total_qty"] += item["qty"]
        component_stats[key]["total_revenue"] += item["price"] * item["qty"]
        component_stats[key]["skus"].add(item["sku"])
        component_stats[key]["order_count"] += 1

    # Convert to list and sort by total quantity (most bought first)
    components = list(component_stats.values())
    components.sort(key=lambda c: c["total_qty"], reverse=True)

    # Display results in terminal
    print(f"\n{'Rank}'.ljust(5)} {'Component'.ljust(40)} {'SKU'.ljust(20)} {'Total Qty'.ljust(10)} {'Revenue'.ljust(16)} {'Orders'}")
    print("-" * 85)

    for i, comp in enumerate(components, 1):
        sku = comp["skus"].pop() if len(comp["skus"]) == 1 else ", ".join(list(comp["skus"])[:3])
        if len(comp["skus"]) > 1:
            sku += f" +{len(comp['skus'])-3} more"
        revenue = f"Rs.{comp['total_revenue']:.2f}"
        print(
            f"{i}. {comp['name'].ljust(40)} "
            f"{sku.ljust(20)} "
            f"{str(comp['total_qty']).ljust(10)} "
            f"{revenue.ljust(16)} "
            f"{comp['order_count']}"
        )

    print("-" * 85)
    print(f"\nTotal unique components: {len(components)}")
    print(f"Total items processed: {len(all_items)}")

    # Top N summary
    n = min(10, len(components))
    print(f"\nTop {n} most bought components:")
    for comp in components[:n]:
        sku = comp["skus"].pop() if len(comp["skus"]) == 1 else ", ".join(list(comp["skus"])[:3])
        if len(comp["skus"]) > 1:
            sku += f" +{len(comp['skus'])-3} more"
        print(
            f"  {comp['name'][:35]:35s} | "
            f"Qty: {comp['total_qty']:6d} | "
            f"Revenue: Rs.{comp['total_revenue']:.2f} | "
            f"Orders: {comp['order_count']} | "
            f"SKU: {sku}"
        )

    # Export to Excel (simple format, no complex styling)
    print(f"\nExporting results to Excel workbook...")
    wb = Workbook()
    ws = wb.active
    ws.title = "Component Analysis"

    # Write headers
    headers = ["Rank", "Component Name", "SKU", "Total Quantity", "Total Revenue (Rs.)", "Number of Orders"]
    for col_idx, header in enumerate(headers, 1):
        ws.cell(row=1, column=col_idx, value=header)

    # Write data rows (simple, no styling to avoid openpyxl issues)
    for i, comp in enumerate(components, 1):
        sku = comp["skus"].pop() if len(comp["skus"]) == 1 else ", ".join(list(comp["skus"])[:3])
        if len(comp["skus"]) > 1:
            sku += f" +{len(comp['skus'])-3} more"
        
        row_data = [
            i,
            comp['name'][:50],  # truncate long names
            sku[:30] if sku else "N/A",
            comp['total_qty'],
            round(comp['total_revenue'], 2),
            comp['order_count']
        ]
        
        for col_idx, value in enumerate(row_data, 1):
            ws.cell(row=i + 1, column=col_idx, value=value)

    # Set column widths (simple approach)
    ws.column_dimensions['A'].width = 8
    ws.column_dimensions['B'].width = 45
    ws.column_dimensions['C'].width = 25
    ws.column_dimensions['D'].width = 15
    ws.column_dimensions['E'].width = 20
    ws.column_dimensions['F'].width = 15

    # Save Excel file
    output_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fetch_desk_orders_report.xlsx")
    wb.save(output_path)
    print(f"✅ Excel report saved to: {output_path}")
    print(f"   - {len(components)} components recorded")
    print(f"   - {len(all_items)} total line items")
    print(f"   - Top {n} most bought components highlighted")


if __name__ == "__main__":
    main()