/**
 * Chat image pipeline: pick → downscale on canvas → Firebase Storage →
 * https download URL stored on the message doc.
 *
 * Storage path: orders/{orderId}/chat/{timestamp}_{rand}.jpg (see
 * storage.rules — auth + image/* + 5 MB write cap).
 */
import { storage, ref as storageRef, uploadBytes, getDownloadURL } from '~app/firebase';

/** Downscale to a compact JPEG data URL (same idea as utils/compressImage). */
export function compressImage(file, maxDim = 1280, quality = 0.75) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode image'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve({
          dataUrl: canvas.toDataURL('image/jpeg', quality),
          name: file.name || 'photo.jpg',
          mimeType: 'image/jpeg',
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/** Compress + upload; returns the download URL. Throws on failure. */
export async function uploadChatImage(orderId, file) {
  if (!orderId) throw new Error('orderId required');
  if (!file) throw new Error('No file');
  if (!String(file.type || '').startsWith('image/')) throw new Error('Not an image');
  if (file.size > 8 * 1024 * 1024) throw new Error('Image too large (max 8MB)');

  const { dataUrl } = await compressImage(file);
  const blob = await (await fetch(dataUrl)).blob();
  const path = `orders/${orderId}/chat/${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 8)}.jpg`;
  const r = storageRef(storage, path);
  await uploadBytes(r, blob, { contentType: 'image/jpeg' });
  return getDownloadURL(r);
}

export default uploadChatImage;
