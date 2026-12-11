import AsyncStorage from '@react-native-async-storage/async-storage';
import {NativeModules} from 'react-native';
import {nativeHeroScanUrl, tmdbImageUrl} from '../../tmdbEndpoints';

interface Detection {complete?: boolean; hasText: boolean; blocks: string[]; maxTextHeightRatio: number}
const storageKey = 'onyx.hero.bakedTitles.v1';
const limit = 100;
const words = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const articles = new Set(['a', 'an', 'the', 'of', 'and', 'in', 'to', 'on', 'for', 'with', 'part']);

// Tolerate one OCR insertion, deletion or substitution in a substantial title word.
function sameWord(a: string, b: string) {
  if (a === b) return true;
  if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, differences = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++differences > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return differences + (a.length - i) + (b.length - j) <= 1;
}

export function matchesBakedTitle(title: string, detection: Detection) {
  if (!detection.hasText) return false;
  if (detection.maxTextHeightRatio >= 0.08) return true;
  const tokens = words(title);
  const significant = tokens.filter(word => !articles.has(word) && (word.length >= 3 || tokens.length === 1));
  const read = detection.blocks.flatMap(words);
  return significant.some(word => read.some(other => sameWord(word, other)));
}

export class HeroTextCache {
  private saved = new Map<string, boolean>();
  private pending = new Map<string, Promise<boolean | undefined>>();
  private boot?: Promise<void>;
  private writes = Promise.resolve();
  private ready = false;
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private notify() { this.listeners.forEach(listener => listener()); }
  // The player only reads existing verdicts. Native OCR is initiated by Home.
  allowsOverlay(url: string) {
    const key = tmdbImageUrl(url, 'w1280');
    return this.ready && !this.pending.has(key) && this.saved.get(key) !== true;
  }

  cachedVerdict(backdrop: string) {
    return this.saved.get(tmdbImageUrl(backdrop, 'w1280'));
  }

  hydrate() {
    return this.boot ??= AsyncStorage.getItem(storageKey).then(raw => {
      const entries = JSON.parse(raw || '[]');
      if (!Array.isArray(entries)) return;
      for (const row of entries.slice(-limit)) {
        if (typeof row?.url === 'string' && typeof row.hasBakedTitle === 'boolean') this.saved.set(tmdbImageUrl(row.url, 'w1280'), row.hasBakedTitle);
      }
    }).catch(() => {}).finally(() => { this.ready = true; this.notify(); });
  }

  private async remember(url: string, baked: boolean) {
    // A conservative metadata verdict may arrive while a clean Latin scan is in flight.
    const result = baked || this.saved.get(url) === true;
    const changed = this.saved.get(url) !== result;
    this.saved.delete(url);
    this.saved.set(url, result);
    if (this.saved.size > limit) this.saved.delete(this.saved.keys().next().value!);
    if (changed) this.notify();
    this.writes = this.writes.then(() => AsyncStorage.setItem(storageKey, JSON.stringify(
      Array.from(this.saved, ([key, hasBakedTitle]) => ({url: key, hasBakedTitle}))))).catch(() => {});
    await this.writes;
    return result;
  }

  async check(backdrop: string, title: string, unverified: boolean): Promise<boolean | undefined> {
    const url = tmdbImageUrl(backdrop, 'w1280');
    await this.hydrate();
    if (unverified || this.saved.has(url)) return this.remember(url, unverified);
    const existing = this.pending.get(url);
    if (existing) return existing;
    const scan = async () => {
      // The detector samples at 640px. Keep verdicts keyed by the canonical backdrop across devices.
      const result: Detection | undefined = await NativeModules.HeroTextDetector?.detectTextInImage?.(nativeHeroScanUrl(url));
      if (!result || result.complete === false || typeof result.hasText !== 'boolean' || !Array.isArray(result.blocks)) return;
      return this.remember(url, matchesBakedTitle(title, result));
    };
    const request = scan().catch(() => undefined).finally(() => { this.pending.delete(url); this.notify(); });
    this.pending.set(url, request);
    this.notify();
    return request;
  }
}

export const heroTextCache = new HeroTextCache();
