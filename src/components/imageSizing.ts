// Size at the point of display so old cached URLs and shared artwork keep working.
type ArtworkRole = 'poster' | 'avatar' | 'thumbnail' | 'hero';
const sizes = {poster: 'w342', avatar: 'w185', thumbnail: 'w500', hero: 'w780'} as const;
const cdnSize = /^(https?:\/\/image\.tmdb\.org\/t\/p\/)(?:original|[wh]\d+)(?=\/)/i;

export function displayArtwork(value: string | null | undefined, role: ArtworkRole, large = false) {
  const uri = typeof value === 'string' ? value.trim() : '';
  if (!uri) return undefined;
  const size = role === 'hero' && large ? 'w1280' : sizes[role];
  if (/^\/[\w.-]+\.(?:jpe?g|png|webp)$/i.test(uri)) return 'https://image.tmdb.org/t/p/' + size + uri;
  return uri.replace(cdnSize, '$1' + size);
}

export function largeArtworkScreen(width: number, height: number, isTV: boolean) {
  return isTV || Math.min(width, height) >= 600;
}
