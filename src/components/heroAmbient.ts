import {Image, TurboModuleRegistry, type TurboModule} from 'react-native';

export const defaultAmbient = '#3A0D18';
const limit = 96;

function remember<T>(entries: Map<string, T>, key: string, value: T) {
  entries.delete(key);
  entries.set(key, value);
  if (entries.size > limit) entries.delete(entries.keys().next().value!);
  return value;
}

// Disk prefetch and actual Image.onLoad are separate milestones on Android.
const prefetched = new Map<string, Promise<boolean>>();
const loaded = new Map<string, boolean>();
export const heroImageLoaded = (uri?: string) => !!uri && loaded.has(uri);
export const markHeroImageLoaded = (uri: string) => remember(loaded, uri, true);

export function prefetchHeroImage(uri: string) {
  const existing = prefetched.get(uri);
  if (existing) return remember(prefetched, uri, existing);
  const request = Promise.resolve().then(() => Image.prefetch(uri)).then(Boolean, () => false);
  remember(prefetched, uri, request);
  void request.then(ok => { if (!ok && prefetched.get(uri) === request) prefetched.delete(uri); });
  return request;
}

// Preserve hue while limiting both HSV saturation and the brightest output channel.
export function cinemaTint(hex: string | null) {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return defaultAmbient;
  const rgb = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
  const max = Math.max(...rgb);
  if (!max) return '#141419';
  const span = max - Math.min(...rgb);
  const peak = Math.min(104, Math.max(28, max * 0.55));
  const saturation = Math.min(0.68, span / max);
  return '#' + rgb.map(c => Math.round(peak * (1 - (span ? (max - c) / span * saturation : 0)))
    .toString(16).padStart(2, '0')).join('');
}

interface AmbientModule extends TurboModule { sample(uri: string): Promise<string | null> }
const colors = new Map<string, Promise<string>>();
export function heroAmbientColor(uri: string) {
  const cached = colors.get(uri);
  if (cached) return remember(colors, uri, cached);
  const result = prefetchHeroImage(uri).then(async ok => {
    const bridge = ok && TurboModuleRegistry.get<AmbientModule>('HeroAmbient');
    return bridge ? cinemaTint(await bridge.sample(uri)) : defaultAmbient;
  }).catch(() => defaultAmbient);
  return remember(colors, uri, result);
}
