import { readFileSync, writeFileSync } from 'fs';

const data = JSON.parse(readFileSync('public/data/unified_catalog.json', 'utf8'));

let updated = 0;
let failed = 0;

for (const product of data) {
  const hasImage = product.image && product.image.length > 10 && !product.image.startsWith('data:image/svg+xml');
  if (hasImage) continue;

  // GoRoBo products have rawImage field
  if (product.source === 'Go RoBo' && product.rawImage) {
    let imgUrl = product.rawImage;
    // Construct full URL
    if (!imgUrl.startsWith('http')) {
      imgUrl = 'https://gorobo.amazecc.com' + (imgUrl.startsWith('/') ? '' : '/') + imgUrl;
    }
    // Ensure it has an extension
    if (!imgUrl.match(/\.(png|jpg|jpeg|webp|gif)$/i)) {
      imgUrl += '.png';
    }
    product.image = imgUrl;
    updated++;
  }
}

console.log(`Updated ${updated} GoRoBo products with images`);

// List OM Robotics products still without images
const omNoImg = data.filter(p => (!p.image || p.image.length <= 10 || p.image.startsWith('data:image/svg+xml')) && p.source === 'OM Robotics');
console.log(`\n${omNoImg.length} OM Robotics products still without images:`);
for (const p of omNoImg) {
  console.log(`  - ${p.name}`);
}

writeFileSync('public/data/unified_catalog.json', JSON.stringify(data, null, 2));
console.log('\nCatalog saved');
