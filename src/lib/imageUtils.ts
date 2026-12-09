export const TONIGHT_LOGO_IMAGE = '/assets/tonight_t_logo.png';
export const HERO_FALLBACK_IMAGE = '/src/assets/images/tonight_club_hero_1795971820942.jpg';
export const AUTH_BACKDROP_IMAGE = '/src/assets/images/tonight_auth_backdrop_1795963833240.jpg';
export const CLUB_DEFAULT_IMAGE = '/src/assets/images/tonight_club_default_1795963834694.jpg';
export const VIP_TABLE_DEFAULT_IMAGE = '/src/assets/images/tonight_vip_table_lounge_1796845916903.jpg';
export const TONIGHT_PLUS_BG_IMAGE = '/src/assets/images/tonight_plus_lounge_vip_1796845918164.jpg';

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
 * tuned for high-traffic Firestore read/write efficiency (typically 55KB-115KB; <= 42KB for avatars).
 */
export async function compressImageFile(
  file: File,
  maxDimension = 840,
  targetMaxLength?: number
): Promise<string> {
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
    image.onerror = () =>
      reject(
        new Error(
          'Selected file could not be decoded as an image. Please pick a JPEG, PNG, or WebP photo.'
        )
      );
    image.src = dataUrl;
  });

  const maxAllowed = targetMaxLength ?? (maxDimension <= 512 ? 48000 : 135000);
  const softTarget = Math.round(maxAllowed * 0.82);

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

  const dims =
    maxDimension <= 512
      ? [maxDimension, 360, 256]
      : [maxDimension, 640, 480, 360];

  let result = '';
  for (const dim of dims) {
    let quality = 0.78;
    result = encodeAtDimension(dim, quality);
    while (result.length > softTarget && quality > 0.34) {
      quality -= 0.12;
      result = encodeAtDimension(dim, quality);
    }
    if (result.length <= maxAllowed) break;
  }

  if (result.length > 260000) {
    throw new Error('Image is too large even after compression. Please pick a smaller image.');
  }

  return result;
}

/**
 * Downscales large base64 images to a tiny ~12KB thumbnail when denormalizing into
 * membership, follow, or join-request docs so high-traffic list reads stay ultra-lightweight.
 */
export async function toCompactThumb(src: string | undefined | null): Promise<string> {
  if (!src || !isSafeImageSrc(src)) return '';
  if (src.startsWith('https://') || src.startsWith('/assets/') || src.startsWith('/src/assets/')) {
    return src;
  }
  if (src.length <= 24000) {
    return src;
  }
  if (typeof document === 'undefined') {
    return '';
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('thumb decode failed'));
      image.src = src;
    });
    const limit = 160;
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
    if (!ctx) return '';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const compact = canvas.toDataURL('image/jpeg', 0.68);
    return compact.length <= 28000 ? compact : '';
  } catch {
    return '';
  }
}
