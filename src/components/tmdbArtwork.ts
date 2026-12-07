import {flushTmdbRecords, stageTmdbRecord} from './tmdbDiskWrites';
import {TMDB_API, tmdbImagePath, tmdbImageUrl} from '../../tmdbEndpoints';
import {createContext, useCallback, useContext, useEffect, useSyncExternalStore} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {catalogJson} from '../../catalogRequests';
import {searchTmdbTitle} from './tmdbSearch';
import type {DiscoveryMeta} from './titleDiscovery';

interface Asset {
  file_path: string; iso_639_1: string | null; width?: number; height?: number; aspect_ratio?: number;
  vote_average?: number; vote_count?: number; file_type?: string;
}
interface Images {backdrops: Asset[]; posters: Asset[]; logos: Asset[]}
export interface TitleArtwork {
  heroBackdropIsTextless: boolean; heroBackdropUrl: string | null; detailBackdrops: string[]; logoUrl: string | null; posterUrl: string | null;
  watchBackdropUrl?: string | null;
  logoAspectRatio: number | null; unverifiedTextlessBackdrop?: boolean;
}
type Kind = 'movie' | 'tv';
const prefix = 'onyx.tmdb.artwork.v1.';
const ttl = 14 * 86400000;
const imageLanguages = ['null', 'en', 'ta', 'hi', 'te', 'ml', 'kn'];
const language = (s?: string) => /^[a-z]{2}$/i.test(s || '') ? s!.toLowerCase() : '';
const ratio = (a: Asset) => a.aspect_ratio || (a.height && a.width ? a.width / a.height : 0);
const area = (a: Asset) => (a.width || 0) * (a.height || 0);
const byPath = (a: Asset, b: Asset) => a.file_path < b.file_path ? -1 : a.file_path > b.file_path ? 1 : 0;
const votes = (a: Asset, b: Asset) => (b.vote_average || 0) - (a.vote_average || 0) || (b.vote_count || 0) - (a.vote_count || 0);
const validPath = (a: Asset) => a && typeof a.file_path === 'string' && /^\/[\w.-]+$/.test(a.file_path);
const wide = (a: Asset) => !ratio(a) || ratio(a) > 1;
const cinematic = (a: Asset) => Math.abs(ratio(a) - 16 / 9) <= 0.12;
const portrait = (a: Asset) => !ratio(a) || ratio(a) < 1;
const png = (a: Asset) => /\.png$/i.test(a.file_path) && !/svg/i.test(a.file_type || '');
const url = (size: string, a?: Asset) => a ? tmdbImageUrl(a.file_path, size) : null;

export function selectArtwork(images: Images, original = '', primaryPoster = ''): TitleArtwork {
  const preference = (a: Asset, langs: (string | null)[]) => {
    const index = langs.indexOf(a.iso_639_1);
    return index < 0 ? langs.length : index;
  };
  const lang = language(original);
  const backdrops = images.backdrops.filter(validPath).filter(wide).sort((a, b) =>
    Number(cinematic(b)) - Number(cinematic(a)) ||
    preference(a, [null, lang, 'en']) - preference(b, [null, lang, 'en']) ||
    area(b) - area(a) || votes(a, b) || byPath(a, b));
  const paths = [...new Set(backdrops.map(a => url('w1280', a)!))];
  const posters = images.posters.filter(validPath).filter(portrait).sort((a, b) =>
    Number(!a.iso_639_1) - Number(!b.iso_639_1) ||
    preference(a, [lang, 'en']) - preference(b, [lang, 'en']) ||
    Number(b.file_path === primaryPoster) - Number(a.file_path === primaryPoster) ||
    votes(a, b) || area(b) - area(a) || byPath(a, b));
  const logo = images.logos.filter(validPath).filter(png).sort((a, b) =>
    preference(a, [lang, 'ta', 'en']) - preference(b, [lang, 'ta', 'en']) ||
    votes(a, b) || area(b) - area(a) || byPath(a, b))[0];
  const posterUrl = url('w500', posters[0]) || (/^\/[\w.-]+$/.test(primaryPoster) ? tmdbImageUrl(primaryPoster, 'w500') : null);
  const aspect = logo && ratio(logo);
  const neutral = backdrops.filter(asset => asset.iso_639_1 === null);
  const unverifiedTextlessBackdrop = backdrops[0]?.iso_639_1 === null && backdrops[0].vote_count === 0 &&
    neutral.every(asset => asset.file_path === backdrops[0].file_path && !asset.vote_count);
  const titled = backdrops.find(asset => {
    const tag = language(asset.iso_639_1?.split('-')[0]);
    return tag && tag !== 'xx';
  });
  return {unverifiedTextlessBackdrop, watchBackdropUrl: url('w780', titled), heroBackdropUrl: paths[0] || posterUrl, heroBackdropIsTextless: backdrops[0]?.iso_639_1 === null,
    detailBackdrops: paths.length > 1 ? paths.slice(1, 7) : paths,
    logoUrl: url('w500', logo), logoAspectRatio: Number.isFinite(aspect) && aspect > 0 ? aspect : null, posterUrl};
}

function validImages(raw: any): raw is Images {
  return Array.isArray(raw?.backdrops) && Array.isArray(raw.posters) && Array.isArray(raw.logos);
}

export function artworkTarget(meta: DiscoveryMeta | undefined, series: boolean, title = '', year = '') {
  const kind: Kind = meta?.mediaType || (series ? 'tv' : 'movie');
  const name = meta?.title || title;
  if (!meta?.tmdbId && !name) return '';
  const poster = tmdbImagePath(meta?.poster || '') || '';
  return JSON.stringify([kind, meta?.tmdbId || 0, name.trim(), meta?.year || year, language(meta?.originalLanguage), poster]);
}
type Target = [Kind, number, string, string, string, string];
function storageId([kind, id, title, year]: Target) {
  return id ? kind + '/' + id : JSON.stringify([kind, title.toLowerCase(), year]);
}
type SavedArtwork = {at: number; resolvedId?: number; art: TitleArtwork | null};

function validSavedArtwork(row: any): row is SavedArtwork {
  if (!Number.isFinite(row?.at)) return false;
  const art = row.art;
  return art === null || (Array.isArray(art?.detailBackdrops) && art.detailBackdrops.every((uri: unknown) => typeof uri === 'string')
    && ['heroBackdropUrl', 'posterUrl', 'logoUrl'].every(field => art[field] === null || typeof art[field] === 'string'));
}

function landscapeUrl(art: TitleArtwork | null) {
  return art?.detailBackdrops.length ? art.heroBackdropUrl || undefined : undefined;
}

export class TitleArtworkCache {
  private saved = new Map<string, SavedArtwork>();
  private heroBackdrops = new Map<string, string>();
  getHeroBackdrops = (): ReadonlyMap<string, string> => this.heroBackdrops;
  private pending = new Map<string, Promise<TitleArtwork | null>>();
  private retry = new Map<string, number>();
  private listeners = new Set<() => void>();
  private boot?: Promise<void>;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot(target: string) { return target ? this.saved.get(storageId(JSON.parse(target)))?.art : undefined; }
  resolvedId(kind: Kind, title: string, year: string) {
    return this.saved.get(storageId([kind, 0, title, year, '', '']))?.resolvedId;
  }
  hydrate() {
    return this.boot ??= (async () => {
      await flushTmdbRecords();
      const keys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(prefix));
      const backdrops = new Map<string, string>();
      for (let i = 0; i < keys.length; i += 64) {
        const rows = await AsyncStorage.getMany(keys.slice(i, i + 64));
        for (const [key, value] of Object.entries(rows)) {
          try {
            const row = JSON.parse(value || 'null');
            if (!validSavedArtwork(row)) continue;
            const art = row.art;
            if (art) {
              if (art.heroBackdropUrl) art.heroBackdropUrl = tmdbImageUrl(art.heroBackdropUrl);
              if (art.posterUrl) art.posterUrl = tmdbImageUrl(art.posterUrl);
              if (art.logoUrl) art.logoUrl = tmdbImageUrl(art.logoUrl);
              if (art.watchBackdropUrl) art.watchBackdropUrl = tmdbImageUrl(art.watchBackdropUrl);
              art.detailBackdrops = art.detailBackdrops.map(uri => tmdbImageUrl(uri));
              const hasRatio = art.logoAspectRatio === null || (Number.isFinite(art.logoAspectRatio) && art.logoAspectRatio > 0);
              if (typeof art.heroBackdropIsTextless !== 'boolean' || !hasRatio ||
                (art.heroBackdropIsTextless && art.logoUrl && typeof art.unverifiedTextlessBackdrop !== 'boolean')) {
                // Keep the cached images on screen while their language and logo dimensions are verified.
                row.art = {...art, heroBackdropIsTextless: art.heroBackdropIsTextless === true,
                  logoAspectRatio: hasRatio ? art.logoAspectRatio : null};
                row.at = -Infinity;
              }
            }
            const identity = key.slice(prefix.length);
            this.saved.set(identity, row);
            const backdrop = landscapeUrl(art);
            if (backdrop && /^(movie|tv)\/\d+$/.test(identity)) backdrops.set(identity, backdrop);
          } catch {}
        }
      }
      this.heroBackdrops = backdrops;
      this.listeners.forEach(fn => fn());
    })().catch(() => {});
  }

  async load(target: string, apiKey: string, forWatchNext = false): Promise<TitleArtwork | null> {
    if (!target || !apiKey) return null;
    await this.hydrate();
    const fields: Target = JSON.parse(target), key = storageId(fields);
    const old = this.saved.get(key);
    const needsWatchBackdrop = forWatchNext && old?.art && old.art.watchBackdropUrl === undefined;
    if ((old && !needsWatchBackdrop && Date.now() - old.at < ttl) || Date.now() < (this.retry.get(key) || 0)) return old?.art || null;
    const inflight = this.pending.get(key);
    if (inflight) {
      const art = await inflight;
      // Home may already be fetching the filtered images when the tray opens.
      return forWatchNext && art && art.watchBackdropUrl === undefined ? this.load(target, apiKey, true) : art;
    }
    const request = this.fetch(fields, apiKey, forWatchNext).then(async result => {
      const row = {at: Date.now(), ...result};
      this.saved.set(key, row);
      const backdrop = landscapeUrl(row.art);
      if (fields[1] && this.heroBackdrops.get(key) !== backdrop) {
        this.heroBackdrops = new Map(this.heroBackdrops);
        if (backdrop) this.heroBackdrops.set(key, backdrop);
        else this.heroBackdrops.delete(key);
      }
      this.listeners.forEach(fn => fn());
      stageTmdbRecord(prefix + key, row);
      return row.art;
    }).catch(() => {
      this.retry.set(key, Date.now() + 15 * 60000);
      return old?.art || null;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }

  private async fetch([kind, id, title, year, original, poster]: Target, apiKey: string, forWatchNext: boolean): Promise<Omit<SavedArtwork, 'at'>> {
    const auth = 'api_key=' + encodeURIComponent(apiKey);
    if (!id) {
      const hit = await searchTmdbTitle(kind, apiKey, title, year, original);
      if (!hit?.id) return {art: null};
      const canonical: Target = [kind, hit.id, title, year, language(hit.original_language), hit.poster_path || ''];
      const art = await this.load(JSON.stringify(canonical), apiKey, forWatchNext);
      if (!art || Date.now() - (this.saved.get(storageId(canonical))?.at ?? -Infinity) >= ttl) throw new Error('Title artwork unavailable');
      return {art, resolvedId: hit.id};
    }
    const titleUrl = TMDB_API + '/' + kind + '/' + id;
    const langs = [...new Set([...imageLanguages, original].filter(Boolean))];
    const filter = '&include_image_language=' + langs.join(',');
    // Older metadata can lack the original language. An appended response supplies it in the same trip.
    const raw = await catalogJson(original ? titleUrl + '/images?' + auth + filter : titleUrl + '?' + auth + '&append_to_response=images' + filter);
    if (raw?.id !== id) throw new Error('TMDB image identity mismatch');
    const filtered = original ? raw : raw.images;
    if (!validImages(filtered)) throw new Error('Incomplete TMDB image set');
    const lang = original || language(raw.original_language);
    const preferred = poster || raw.poster_path || '';
    const selected = selectArtwork(filtered, lang, preferred);
    if (selected.detailBackdrops.length === 6 && selected.logoUrl && filtered.posters.some(p => validPath(p) && portrait(p) && p.iso_639_1)
        && (!lang || langs.includes(lang)) && (!forWatchNext || selected.watchBackdropUrl)) {
      // A filtered set can prove a titled landscape exists, but only the worldwide set can rule it out.
      return {art: {...selected, watchBackdropUrl: selected.watchBackdropUrl || undefined}, resolvedId: id};
    }
    // A filtered zero/one-backdrop result cannot prove a poster is the only art in every language.
    const all = await catalogJson(titleUrl + '/images?' + auth);
    if (all?.id !== id || !validImages(all)) throw new Error('Incomplete worldwide image set');
    return {resolvedId: id, art: selectArtwork({backdrops: [...filtered.backdrops, ...all.backdrops], logos: [...filtered.logos, ...all.logos],
      posters: [...filtered.posters, ...all.posters]}, lang, preferred)};
  }
}

export const titleArtwork = new TitleArtworkCache();
export const ArtworkApiKey = createContext('');
export const inactiveSubscription = () => () => {};
export function useTitleArtwork(target: string, explicitKey?: string, forWatchNext = false, active = true) {
  const contextKey = useContext(ArtworkApiKey);
  const apiKey = active ? explicitKey ?? contextKey : '';
  const snapshot = useCallback(() => titleArtwork.snapshot(target), [target]);
  const art = useSyncExternalStore(active && target ? titleArtwork.subscribe : inactiveSubscription, snapshot);
  useEffect(() => { if (target && apiKey) void titleArtwork.load(target, apiKey, forWatchNext); }, [apiKey, target, forWatchNext]);
  return art;
}
