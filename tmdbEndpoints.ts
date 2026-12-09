const proxyHost = 'onyx-tmdb-proxy.ambalartssb01.workers.dev';
const imageHost = 'image.tmdb.org';
export const TMDB_API = 'https://' + proxyHost + '/3';
export const TMDB_DIRECT_API = 'https://api.themoviedb.org/3';
export const TMDB_IMAGES = 'https://' + proxyHost + '/t/p';

const relativeImage = /^\/[\w.-]+\.(?:jpe?g|png|webp)(?:[?#][^\s]*)?$/i;
const absoluteImage = /^https?:\/\/([^/]+)\/t\/p\/(original|[wh]\d+)(\/[^\s]+)$/i;

function imageParts(uri: string) {
  const sized = /^\/(?:t\/p\/)?(original|[wh]\d+)(\/[^/]+)$/i.exec(uri);
  if (sized && relativeImage.test(sized[2])) return {size: sized[1], path: sized[2]};
  const match = absoluteImage.exec(uri);
  if (!match) return;
  const host = match[1].toLowerCase();
  if (host === imageHost || host === proxyHost) return {size: match[2], path: match[3]};
}

export function tmdbImagePath(uri: string) {
  return relativeImage.test(uri) ? uri : imageParts(uri)?.path;
}

// Older AsyncStorage entries contain absolute CDN URLs. Preserve non-TMDB artwork verbatim.
export function tmdbImageUrl(uri: string, size?: string): string {
  if (relativeImage.test(uri)) return size ? TMDB_IMAGES + '/' + size + uri : uri;
  const parts = imageParts(uri);
  return parts ? TMDB_IMAGES + '/' + (size || parts.size) + parts.path : uri;
}

// The Android OCR bridge validates the direct image host before checking its own disk cache.
export function nativeHeroScanUrl(uri: string) {
  const path = tmdbImagePath(uri);
  return path ? 'https://' + imageHost + '/t/p/w780' + path : uri;
}
