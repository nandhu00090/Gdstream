import {TMDB_IMAGES, tmdbImageUrl} from '../../tmdbEndpoints';

// Size at the point of display so old cached URLs and shared artwork keep working.
type ArtworkRole = 'poster' | 'avatar' | 'thumbnail' | 'hero';
const sizes = {poster: 'w342', avatar: 'w185', thumbnail: 'w500', hero: 'w780'} as const;

export function displayArtwork(value: string | null | undefined, role: ArtworkRole, large = false) {
  const uri = typeof value === 'string' ? value.trim() : '';
  if (!uri) return undefined;
  const size = role === 'hero' && large ? 'w1280' : sizes[role];
  return tmdbImageUrl(uri, size);
}

export function largeArtworkScreen(width: number, height: number, isTV: boolean) {
  return isTV || Math.min(width, height) >= 600;
}

// All slots using the same CDN variant share a single decoded bitmap cache key.
// Unbounded artwork (including local files) still needs native downsampling.
export function artworkResizeMethod(uri?: string) {
  return uri?.startsWith(TMDB_IMAGES + '/') && /^w(185|342|500|780|1280)\//.test(uri.slice(TMDB_IMAGES.length + 1))
    ? 'scale' : 'resize';
}
