export const TONIGHT_LOGO_IMAGE = '/assets/tonight_t_logo.png';
export const HERO_FALLBACK_IMAGE = '/src/assets/images/tonight_club_hero_1795971820942.jpg';
export const AUTH_BACKDROP_IMAGE = '/src/assets/images/tonight_auth_backdrop_1795963833240.jpg';
export const CLUB_DEFAULT_IMAGE = '/src/assets/images/tonight_club_default_1795963834694.jpg';

/**
 * Validates that an image URL uses a strictly safe scheme (no javascript:, data:text/html, etc.).
 */
export function isSafeImageSrc(src: string | undefined | null): boolean {
  if (!src || typeof src !== 'string') return false;
  if (src.startsWith('/src/assets/') || src.startsWith('/assets/')) return true;
  if (src.startsWith('https://')) return true;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(src)) return true;
  return false;
}

export function getSafeImageSrc(src: string | undefined | null, fallback = ''): string {
  return isSafeImageSrc(src) ? (src as string) : fallback;
}

/**
 * Compresses a mobile/desktop selected image file into a crisp JPEG/WebP base64 string
 * well under Firestore's 1MB document limit (targeting <= 320KB) for persistent cloud storage.
 */
export async function compressImageFile(file: File, maxDimension = 960): Promise<string> {
  const looksLikeImage =
    file.type.startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(file.name);
  if (!looksLikeImage) {
    throw new Error('Please choose a valid image file (JPEG, PNG, or WebP).');
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected photo.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Selected file could not be decoded as an image. Please pick a JPEG, PNG, or WebP photo.'));
    image.src = dataUrl;
  });

  const encodeAtDimension = (limit: number, quality: number): string => {
    let { width, height } = img;
    if (width > limit || height > limit) {
      if (width >= height) {
        height = Math.round((height * limit) / width);
        width = limit;
      } else {
        width = Math.round((width * limit) / height);
        height = limit;
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas image processor unavailable.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  };

  let result = '';
  for (const dim of [maxDimension, 720, 520]) {
    let quality = 0.82;
    result = encodeAtDimension(dim, quality);
    while (result.length > 440000 && quality > 0.35) {
      quality -= 0.14;
      result = encodeAtDimension(dim, quality);
    }
    if (result.length <= 490000) break;
  }

  if (result.length > 520000) {
    throw new Error('Image is too large even after compression. Please pick a smaller image.');
  }

  return result;
}
