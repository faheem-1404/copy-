import { initializeApp } from 'firebase/app';
import { getFirestore, collection, getDocs } from 'firebase/firestore';

if (!process.env.ELECTRODY_FIREBASE_API_KEY) {
  throw new Error('ELECTRODY_FIREBASE_API_KEY is required');
}

const firebaseConfig = {
  apiKey: process.env.ELECTRODY_FIREBASE_API_KEY,
  authDomain: "zyphravision---1.firebaseapp.com",
  projectId: "zyphravision---1",
  storageBucket: "zyphravision---1.firebasestorage.app",
  messagingSenderId: "485383987819",
  appId: "1:485383987819:web:be60822ab355ba3394072e",
  measurementId: "G-S6WMS1L4X1"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

async function fetchDeskOrders() {
  const ordersCol = collection(db, 'deskOrders');
  const snap = await getDocs(ordersCol);
  
  const allItems = [];
  
  snap.forEach((doc) => {
    const data = doc.data();
    const items = Array.isArray(data?.items) ? data.items : [];
    
    items.forEach((item) => {
      allItems.push({
        name: item.name || 'Unknown',
        sku: item.sku || '',
        price: item.price || 0,
        qty: item.qty || 1,
        origin: 'desk',
        orderRef: doc.id
      });
    });
  });
  
  return allItems;
}

async function analyzeComponents(items) {
  const componentStats = {};
  
  items.forEach((item) => {
    const key = item.name.trim();
    if (!componentStats[key]) {
      componentStats[key] = {
        name: key,
        totalQty: 0,
        totalRevenue: 0,
        sku: item.sku,
        orderCount: 0
      };
    }
    componentStats[key].totalQty += item.qty;
    componentStats[key].totalRevenue += item.price * item.qty;
    componentStats[key].orderCount += 1;
    // Keep first SKU seen
    if (!componentStats[key].sku) {
      componentStats[key].sku = item.sku;
    }
  });
  
  return Object.values(componentStats);
}

async function main() {
  console.log('Fetching desk orders from Firebase...\n');
  const items = await fetchDeskOrders();
  console.log(`Total items found across ${items.length} line items\n`);
  
  const components = await analyzeComponents(items);
  
  // Sort by total quantity (most bought)
  components.sort((a, b) => b.totalQty - a.totalQty);
  
  console.log('Most bought components (by quantity):\n');
  console.log('----------------------------------------');
  console.log(`${'Rank'.padEnd(5)} ${'Component'.padEnd(40)} ${'SKU'.padEnd(20)} ${'Qty'.padEnd(8)} ${'Revenue'.padEnd(15)} ${'Orders'}`.padEnd(80));
  console.log('----------------------------------------');
  
  let rank = 1;
  components.forEach((comp, i) => {
    const revenueStr = `Rs.${comp.totalRevenue.toFixed(2)}`;
    console.log(`${rank.toString().padEnd(5)} ${comp.name.padEnd(40)} ${comp.sku.padEnd(20)} ${comp.totalQty.toString().padEnd(8)} ${revenueStr.padEnd(15)} ${comp.orderCount}`);
    rank++;
  });
  
  console.log('----------------------------------------');
  console.log(`\nTotal unique components: ${components.length}`);
  console.log(`Total items processed: ${items.length}`);
  
  // Top 5
  console.log('\nTop 5 most bought components:');
  components.slice(0, 5).forEach((comp, i) => {
    console.log(`  ${i+1}. ${comp.name} - Qty: ${comp.totalQty}, Revenue: Rs.${comp.totalRevenue.toFixed(2)}, Orders: ${comp.orderCount}, SKU: ${comp.sku}`);
  });
}

main().catch(console.error);