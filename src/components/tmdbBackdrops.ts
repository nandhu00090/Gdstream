import {tmdbImagePath} from '../../tmdbEndpoints';

export function imageLanguage(value?: string | null) {
  const base = value?.split('-')[0] || '';
  return /^[a-z]{2}$/i.test(base) ? base.toLowerCase() : '';
}

export interface BackdropAsset {
  file_path?: string; iso_639_1?: string | null; aspect_ratio?: number; width?: number; height?: number;
  vote_average?: number; vote_count?: number;
}

export function isLandscape(image: BackdropAsset) {
  return !!image && !!tmdbImagePath(image.file_path || '') &&
    (image.aspect_ratio || (image.width || 0) / (image.height || Infinity)) >= 1.5;
}

export function imageFilename(uri?: string | null) {
  return uri?.trim().split(/[?#]/, 1)[0].match(/(?:^|\/)([\w.-]+\.(?:jpe?g|png|webp))$/i)?.[1];
}

function imageIdentity(uri: string) {
  const filename = imageFilename(uri);
  // Our IMDb fallback stores two UX-sized derivatives of the same portrait.
  return filename?.replace(/\._V1_.*\.jpg$/i, '._V1_.jpg') || uri;
}

// Legacy records may hold the same poster at different CDN sizes or on different hosts.
export function distinctBackdrop(uri?: string | null, ...posters: (string | null | undefined)[]) {
  if (!uri) return undefined;
  const path = imageIdentity(uri);
  return posters.some(p => p && imageIdentity(p) === path) ? undefined : uri;
}

export function metadataBackdrop(meta: {backdrop?: string; poster?: string; detailBackdrops?: string[]}) {
  return distinctBackdrop(meta.backdrop, meta.poster) || meta.detailBackdrops?.find(uri => distinctBackdrop(uri, meta.poster));
}

export function selectSeriesBackdrops(images: BackdropAsset[], original = '') {
  const ranked = images.filter(isLandscape).sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0) ||
    (b.vote_count || 0) - (a.vote_count || 0) || (b.width || 0) - (a.width || 0) || a.file_path!.localeCompare(b.file_path!));
  const best = (lang: string | null) => ranked.find(image => (image.iso_639_1 === null ? null : imageLanguage(image.iso_639_1)) === lang)?.file_path || null;
  const english = best('en'), neutral = best(null);
  const regional = !english && !neutral && ((original && best(imageLanguage(original))) || ranked[0]?.file_path);
  return {english, neutral, ...(regional ? {regional} : {})};
}
