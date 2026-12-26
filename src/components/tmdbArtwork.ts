import {flushTmdbRecords, stageTmdbRecord} from './tmdbDiskWrites';
import {TMDB_API, tmdbImagePath, tmdbImageUrl} from '../../tmdbEndpoints';
import {createContext, useCallback, useContext, useEffect, useSyncExternalStore} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {writeDebugLog} from '../utils/debugMode';
import {catalogJson} from '../../catalogRequests';
import {distinctBackdrop, imageFilename, imageLanguage, isLandscape, metadataBackdrop, selectSeriesBackdrops} from './tmdbBackdrops';
import {episodeMetadata} from './episodeMetadata';
import {validTmdbId} from '../../mediaClassification';
import {searchTmdbTitle, tmdbFailureCode} from './tmdbSearch';
import type {DiscoveryMeta} from './titleDiscovery';

interface Asset {
  file_path: string; iso_639_1: string | null; width?: number; height?: number; aspect_ratio?: number;
  vote_average?: number; vote_count?: number; file_type?: string;
}
interface Images {backdrops: Asset[]; posters: Asset[]; logos: Asset[]}
export interface TitleArtwork {
  heroBackdropIsTextless: boolean; heroBackdropUrl: string | null; detailBackdrops: string[]; logoUrl: string | null; posterUrl: string | null;
  watchBackdropUrl?: string | null; neutralBackdropUrl?: string | null;
  logoAspectRatio: number | null; unverifiedTextlessBackdrop?: boolean;
}
type Kind = 'movie' | 'tv';
const prefix = 'onyx.tmdb.artwork.v1.';
const ttl = 14 * 86400000;
// A title can acquire a PNG days after the first backdrop. Only nearby Hero
// cards bypass the regular artwork TTL, at most once per title every six hours.
const logoRetryInterval = 6 * 60 * 60000;
export const artworkLanguages = (original?: string) => [...new Set(['null', 'en', 'ta', 'hi', 'te', 'ml', 'kn', imageLanguage(original)].filter(Boolean))];
const ratio = (a: Asset) => a.aspect_ratio || (a.height && a.width ? a.width / a.height : 0);
const area = (a: Asset) => (a.width || 0) * (a.height || 0);
const byPath = (a: Asset, b: Asset) => a.file_path < b.file_path ? -1 : a.file_path > b.file_path ? 1 : 0;
const votes = (a: Asset, b: Asset) => (b.vote_average || 0) - (a.vote_average || 0) || (b.vote_count || 0) - (a.vote_count || 0);
const validPath = (a: Asset) => a && typeof a.file_path === 'string' && /^\/[\w.-]+$/.test(a.file_path);
const cinematic = (a: Asset) => Math.abs(ratio(a) - 16 / 9) <= 0.12;
const portrait = (a: Asset) => !ratio(a) || ratio(a) < 1;
const png = (a: Asset) => /\.png$/i.test(a.file_path) && !/svg/i.test(a.file_type || '');
const url = (size: string, a?: Asset) => a ? tmdbImageUrl(a.file_path, size) : null;

export function selectArtwork(images: Images, original = '', primaryPoster = '', primaryBackdrop = ''): TitleArtwork {
  const preference = (a: Asset, langs: (string | null)[]) => {
    const index = langs.indexOf(a.iso_639_1 === null ? null : imageLanguage(a.iso_639_1));
    return index < 0 ? langs.length : index;
  };
  const lang = imageLanguage(original);
  const logo = images.logos.filter(validPath).filter(png).sort((a, b) =>
    preference(a, ['en', lang]) - preference(b, ['en', lang]) ||
    votes(a, b) || area(b) - area(a) || byPath(a, b))[0];
  // Choose a matching pair. A tagged image already carries the title.
  const languages = logo ? [null, 'en', lang] : ['en', lang];
  const backdrops = images.backdrops.filter(validPath).filter(isLandscape).sort((a, b) =>
    Number(cinematic(b)) - Number(cinematic(a)) ||
    (!logo ? votes(a, b) : 0) ||
    preference(a, languages) - preference(b, languages) ||
    votes(a, b) || area(b) - area(a) || byPath(a, b));
  const paths = [...new Set(backdrops.map(a => url('w1280', a)!))];
  const posters = images.posters.filter(validPath).filter(portrait).sort((a, b) =>
    Number(!a.iso_639_1) - Number(!b.iso_639_1) ||
    preference(a, [lang, 'en']) - preference(b, [lang, 'en']) ||
    Number(b.file_path === primaryPoster) - Number(a.file_path === primaryPoster) ||
    votes(a, b) || area(b) - area(a) || byPath(a, b));
  const posterUrl = url('w500', posters[0]) || (/^\/[\w.-]+$/.test(primaryPoster) ? tmdbImageUrl(primaryPoster, 'w500') : null);
  const fallback = distinctBackdrop(primaryBackdrop, primaryPoster, posterUrl);
  if (!paths.length && fallback) paths.push(tmdbImageUrl(fallback, 'w1280'));
  const aspect = logo && ratio(logo);
  const neutral = backdrops.filter(asset => asset.iso_639_1 === null);
  const unverifiedTextlessBackdrop = backdrops[0]?.iso_639_1 === null && backdrops[0].vote_count === 0 &&
    neutral.every(asset => asset.file_path === backdrops[0].file_path && !asset.vote_count);
  const titled = backdrops.filter(asset => {
    const tag = imageLanguage(asset.iso_639_1);
    return tag && tag !== 'xx';
  }).sort((a, b) => preference(a, [lang, 'en']) - preference(b, [lang, 'en']))[0];
  return {unverifiedTextlessBackdrop, neutralBackdropUrl: url('w780', neutral[0]),
    watchBackdropUrl: url('w780', titled), heroBackdropUrl: paths[0] || posterUrl, heroBackdropIsTextless: backdrops[0]?.iso_639_1 === null,
    detailBackdrops: paths.length > 1 ? paths.slice(1, 7) : paths,
    logoUrl: url('w500', logo), logoAspectRatio: Number.isFinite(aspect) && aspect > 0 ? aspect : null, posterUrl};
}

function validImages(raw: any): raw is Images {
  return Array.isArray(raw?.backdrops) && Array.isArray(raw.posters) && Array.isArray(raw.logos);
}

function repairImageSet(raw: any): Images | undefined {
  if (!Array.isArray(raw?.backdrops)) return;
  return {backdrops: raw.backdrops, posters: Array.isArray(raw.posters) ? raw.posters : [], logos: Array.isArray(raw.logos) ? raw.logos : []};
}

export function artworkTarget(meta: DiscoveryMeta | undefined, series: boolean, title = '', year = '') {
  if (series && meta?.mediaType === 'movie') meta = undefined;
  const kind: Kind = series ? 'tv' : meta?.mediaType || 'movie';
  const name = meta?.title || title;
  const id = validTmdbId(meta?.tmdbId) ? meta.tmdbId : 0;
  if (!id && !name) return '';
  const poster = tmdbImagePath(meta?.poster || '') || '';
  return JSON.stringify([kind, id, name.trim(), meta?.year || year, imageLanguage(meta?.originalLanguage), poster, metadataBackdrop(meta || {}) || '']);
}
type Target = [Kind, number, string, string, string, string, string?];
function storageId([kind, id, title, year]: Target) {
  return id ? kind + '/' + id : JSON.stringify([kind, title.toLowerCase(), year]);
}
export type BackdropRepair = {at: number; reason: 'missing' | 'poster-only'; onRetiredId?: (id: number) => void};
type RepairReport = {errors: string[]; language: string; backdrops?: number; source?: string; detailsBackdrop?: string};
type SavedArtwork = {at: number; logoCheckedAt?: number; heroPairChecked?: boolean; landscapeChecked?: boolean; backdropCheckedAt?: number; resolvedId?: number; art: TitleArtwork | null};

function validSavedArtwork(row: any): row is SavedArtwork {
  if (!Number.isFinite(row?.at)) return false;
  const art = row.art;
  return art === null || (Array.isArray(art?.detailBackdrops) && art.detailBackdrops.every((uri: unknown) => typeof uri === 'string')
    && (art.neutralBackdropUrl == null || typeof art.neutralBackdropUrl === 'string')
    && (art.logoUrl == null || typeof art.logoUrl === 'string') && ['heroBackdropUrl', 'posterUrl'].every(field => art[field] === null || typeof art[field] === 'string'));
}

function landscapeUrl(art: TitleArtwork | null) {
  return art && (distinctBackdrop(art.heroBackdropUrl, art.posterUrl) ||
    art.detailBackdrops.find(uri => distinctBackdrop(uri, art.posterUrl))) || undefined;
}

export class TitleArtworkCache {
  private saved = new Map<string, SavedArtwork>();
  private heroBackdrops = new Map<string, string>();
  getHeroBackdrops = (): ReadonlyMap<string, string> => this.heroBackdrops;
  private pending = new Map<string, {request: Promise<TitleArtwork | null>; refreshAt?: number}>();
  private lastRefresh = new Map<string, number>();
  private retry = new Map<string, number>();
  private listeners = new Set<() => void>();
  private boot?: Promise<void>;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot(target: string) {
    if (!target) return undefined;
    const fields: Target = JSON.parse(target);
    const row = this.saved.get(storageId(fields));
    return (!fields[1] && row?.resolvedId ? this.saved.get(fields[0] + '/' + row.resolvedId) || row : row)?.art;
  }
  backdropRepairReason(target: string, meta: DiscoveryMeta): BackdropRepair['reason'] | undefined {
    const art = this.snapshot(target);
    const posters = [meta.poster, art?.posterUrl];
    const isPoster = (uri?: string | null) => !!uri && !distinctBackdrop(uri, ...posters);
    if (isPoster(art?.heroBackdropUrl) || isPoster(meta.backdrop)) return 'poster-only';
    if ((art !== undefined && !art?.heroBackdropUrl) || (!art?.heroBackdropUrl && !metadataBackdrop(meta))) return 'missing';
    // A filename cache can still be poster-only even after another surface has repaired its artwork.
    if (meta.poster && !metadataBackdrop(meta)) return 'missing';
  }
  repairedBackdrop(kind: Kind, id: number) {
    const row = this.saved.get(kind + '/' + id);
    if (!row?.backdropCheckedAt || !row.art) return;
    const backdrop = landscapeUrl(row.art);
    if (backdrop) return {backdrop, detailBackdrops: row.art.detailBackdrops, backdropCheckedAt: row.backdropCheckedAt};
  }
  forgetAlias(kind: Kind, title: string, year: string) {
    const key = storageId([kind, 0, title, year, '', '']);
    this.retry.delete(key);
    this.pending.delete(key);
    if (this.saved.delete(key)) {
      stageTmdbRecord(prefix + key, null);
      this.listeners.forEach(fn => fn());
    }
  }

  resolvedId(kind: Kind, title: string, year: string) {
    const id = this.saved.get(storageId([kind, 0, title, year, '', '']))?.resolvedId;
    return validTmdbId(id) ? id : undefined;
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
              art.logoUrl = art.logoUrl ? tmdbImageUrl(art.logoUrl, 'w500') : null;
              // Re-select legacy titled images once, preserving the cached fallback offline.
              if (!row.heroPairChecked && (!art.heroBackdropIsTextless || !art.logoUrl)) row.at = -Infinity;
              if (art.watchBackdropUrl) art.watchBackdropUrl = tmdbImageUrl(art.watchBackdropUrl);
              if (art.neutralBackdropUrl) art.neutralBackdropUrl = tmdbImageUrl(art.neutralBackdropUrl);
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
            // Recheck legacy poster-only and failed lookups once, keeping offline art visible.
            if (!art || (!row.landscapeChecked && !landscapeUrl(art))) row.at = -Infinity;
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

  private publish(key: string, row: SavedArtwork, canonical: boolean) {
    this.saved.set(key, row);
    this.retry.delete(key);
    const backdrop = landscapeUrl(row.art);
    if (canonical && this.heroBackdrops.get(key) !== backdrop) {
      this.heroBackdrops = new Map(this.heroBackdrops);
      if (backdrop) this.heroBackdrops.set(key, backdrop);
      else this.heroBackdrops.delete(key);
    }
    stageTmdbRecord(prefix + key, row);
    this.listeners.forEach(fn => fn());
  }

  async rememberDetails(kind: Kind, id: number, art: TitleArtwork) {
    if (!landscapeUrl(art)) return;
    await this.hydrate();
    const key = kind + '/' + id;
    const old = this.saved.get(key);
    // An appended, language-filtered set can fill a missing Hero immediately,
    // but must not displace a richer worldwide result.
    if (landscapeUrl(old?.art ?? null) && (old?.art?.logoUrl || !art.logoUrl)) return;
    // Keep the full /images lookup eligible when this row enters the carousel.
    this.publish(key, {at: 0, resolvedId: id, landscapeChecked: true, art}, true);
  }

  async load(target: string, metadataEnabled: boolean, forWatchNext = false, repair?: BackdropRepair, forHero = false): Promise<TitleArtwork | null> {
    if (!target || !metadataEnabled) return null;
    await this.hydrate();
    const fields: Target = JSON.parse(target), key = storageId(fields);
    const refreshAt = repair?.at;
    const old = this.saved.get(key);
    if (!fields[1] && validTmdbId(old?.resolvedId) && (this.saved.has(fields[0] + '/' + old.resolvedId) || refreshAt !== undefined)) {
      fields[1] = old.resolvedId;
      return this.load(JSON.stringify(fields), metadataEnabled, forWatchNext, repair, forHero);
    }
    const needsWatchBackdrop = forWatchNext && old?.art && old.art.watchBackdropUrl === undefined;
    const refreshLogo = !!(forHero && old && (!old.heroPairChecked || !old.art?.logoUrl) &&
      Date.now() - (old.logoCheckedAt ?? -Infinity) >= logoRetryInterval);
    if (refreshAt === undefined && ((old && !refreshLogo && !needsWatchBackdrop && Date.now() - old.at < ttl) ||
      Date.now() < (this.retry.get(key) || 0))) return old?.art || null;
    const inflight = this.pending.get(key);
    if (inflight) {
      const art = await inflight.request;
      if (refreshAt !== undefined && (inflight.refreshAt === undefined || inflight.refreshAt < refreshAt)) return this.load(target, metadataEnabled, forWatchNext, repair);
      // Home may already be fetching the filtered images when the tray opens.
      return forWatchNext && art && art.watchBackdropUrl === undefined ? this.load(target, metadataEnabled, true) : art;
    }
    if (refreshAt !== undefined) {
      if ((this.lastRefresh.get(key) ?? -Infinity) >= refreshAt) return old?.art || null;
      this.lastRefresh.set(key, refreshAt);
    }
    const report: RepairReport = {errors: [], language: fields[4]};
    const log = (art: TitleArtwork | null, failed = false) => {
      if (!repair) return;
      writeDebugLog('TMDB_BACKDROP_REPAIR',
        'title=' + fields[2].replace(/[\r\n]/g, ' ').slice(0, 100) + ' reason=' + repair.reason +
        ' original_language=' + (report.language || 'unknown') + ' backdrops=' + (report.backdrops ?? 'unavailable') +
        ' chosen=' + (imageFilename(landscapeUrl(art)) || 'none') + ' source=' + (report.source || 'unavailable') +
        ' detailsBackdrop=' + (report.detailsBackdrop || 'none') + (failed ? ' result=request-failed' : '') +
        (report.errors.length ? ' ' + report.errors.join(' ') : ''));
    };
    const request = this.fetch(fields, metadataEnabled, forWatchNext, repair, report, refreshLogo).then(result => {
      if (this.pending.get(key)?.request !== request) return null;
      const now = Date.now();
      const row: SavedArtwork = {at: now, logoCheckedAt: now, landscapeChecked: true, heroPairChecked: true, ...result};
      if (refreshLogo && old?.art) {
        if (!row.art || (landscapeUrl(old.art) && !landscapeUrl(row.art))) throw new Error('Incomplete Hero refresh');
        row.art.posterUrl ||= old.art.posterUrl;
      }
      const backdrop = landscapeUrl(row.art);
      if (backdrop && fields[1] && (repair || old?.backdropCheckedAt)) row.backdropCheckedAt = repair?.at ?? row.at;
      if (repair && fields[1]) {
        const nameKey = storageId([fields[0], 0, fields[2], fields[3], '', '']);
        for (const [alias, saved] of this.saved) {
          if (!alias.startsWith('["' + fields[0] + '",')) continue;
          if (saved.resolvedId === fields[1] || (!saved.resolvedId && alias === nameKey)) {
            this.saved.set(alias, row);
            stageTmdbRecord(prefix + alias, row);
          }
        }
      }
      if (fields[1] || !result.resolvedId) log(row.art);
      this.publish(key, row, !!fields[1]);
      return row.art;
    }).catch(error => {
      if (!report.errors.length) report.errors.push((fields[1] ? 'artwork=' : 'search=') + tmdbFailureCode(error));
      log(old?.art ?? null, true);
      this.retry.set(key, Date.now() + 15 * 60000);
      return old?.art || null;
    }).finally(() => {
      if (this.pending.get(key)?.request === request) this.pending.delete(key);
    });
    this.pending.set(key, {request, refreshAt});
    return request;
  }

  private async fetch([kind, id, title, year, original, poster, backdrop]: Target, metadataEnabled: boolean, forWatchNext: boolean, repair: BackdropRepair | undefined, report: RepairReport, refreshLogo: boolean): Promise<Omit<SavedArtwork, 'at'>> {
    if (!id) {
      const hit = await searchTmdbTitle(kind, metadataEnabled, title, year, original, repair || refreshLogo ? 'reload' : undefined);
      if (!hit?.id) {
        report.errors.push('search=NO_MATCH');
        return {art: null};
      }
      const canonical: Target = [kind, hit.id, title, year, imageLanguage(hit.original_language) || original, hit.poster_path || poster, hit.backdrop_path || backdrop];
      const art = await this.load(JSON.stringify(canonical), metadataEnabled, forWatchNext, repair, refreshLogo);
      if (!art || Date.now() - (this.saved.get(storageId(canonical))?.at ?? -Infinity) >= ttl) {
        report.errors.push('artwork=LOOKUP_FAILED');
        throw new Error('Title artwork unavailable');
      }
      return {art, resolvedId: hit.id};
    }
    const titleUrl = TMDB_API + '/' + kind + '/' + id;
    const langs = artworkLanguages(original);
    const filter = 'include_image_language=' + langs.join(',');
    // Older metadata can lack the original language. An appended response supplies it in the same trip.
    const imagesOnly = !!original && !repair;
    const detailsUrl = titleUrl + '?append_to_response=images&' + filter;
    // Keep language and include_image_language off the worldwide request for regional-only artwork.
    const worldUrl = titleUrl + '/images';
    // The unfiltered list remains usable if the language lookup fails on a legacy record.
    const refresh = async (stage: 'details' | 'images', uri: string) => {
      try {
        const response = await catalogJson(uri, 'reload');
        if (response?.id !== id) report.errors.push(stage + '=ID_MISMATCH');
        else if (stage === 'images' && !Array.isArray(response.backdrops)) report.errors.push('images=INVALID_RESPONSE');
        return response;
      } catch (error) {
        const code = tmdbFailureCode(error);
        if (stage === 'details' && code === 'HTTP_404') repair?.onRetiredId?.(id);
        report.errors.push(stage + '=' + code);
        return null;
      }
    };
    const readImages = (uri: string) => refreshLogo ? catalogJson(uri, 'reload') : catalogJson(uri);
    const [raw, refreshedWorld] = repair ? await Promise.all([
      refresh('details', detailsUrl), refresh('images', worldUrl),
    ]) : [await readImages(imagesOnly ? worldUrl + '?' + filter : detailsUrl), undefined];
    const freshImages = refreshedWorld?.id === id ? repairImageSet(refreshedWorld) : undefined;
    if (raw?.id !== id && !freshImages) throw new Error('TMDB image identity mismatch');
    const detail = raw?.id === id ? raw : undefined;
    const filename = imageFilename(tmdbImagePath(detail?.backdrop_path || ''));
    const detailsBackdrop = filename ? '/' + filename : undefined;
    report.detailsBackdrop = detailsBackdrop;
    const partial = repair ? repairImageSet(detail?.images) : imagesOnly ? detail : detail?.images;
    if (partial && !validImages(partial)) throw new Error('Incomplete TMDB image set');
    const filtered: Images = validImages(partial) ? partial : {backdrops: [], posters: [], logos: []};
    const lang = imageLanguage(detail?.original_language) || original;
    report.language = lang;
    const preferred = detail?.poster_path || poster;
    const selected = selectArtwork(filtered, lang, preferred);
    if (!repair && selected.heroBackdropIsTextless && selected.detailBackdrops.length === 6 && selected.logoUrl && filtered.posters.some(p => validPath(p) && portrait(p) && p.iso_639_1)
        && (!lang || langs.includes(lang)) && (!forWatchNext || selected.watchBackdropUrl)) {
      return {art: {...selected, watchBackdropUrl: selected.watchBackdropUrl || undefined}, resolvedId: id};
    }
    let worldwide = freshImages;
    if (!repair) {
      const all = await readImages(worldUrl).catch(() => null);
      if (all?.id === id && validImages(all)) worldwide = all;
    }
    const images: Images = worldwide ? {backdrops: [...filtered.backdrops, ...worldwide.backdrops],
      posters: [...filtered.posters, ...worldwide.posters], logos: [...filtered.logos, ...worldwide.logos]} : filtered;
    report.source = worldwide ? 'worldwide' : 'details';
    report.backdrops = worldwide?.backdrops.length ?? partial?.backdrops.length;
    const fallback = distinctBackdrop(detailsBackdrop, detail?.poster_path, poster) || distinctBackdrop(backdrop, detail?.poster_path, poster);
    const art = selectArtwork(images, lang, preferred, fallback);
    if (!worldwide) {
      if (!landscapeUrl(art)) throw new Error('Worldwide images unavailable');
      // A filtered response cannot rule out a titled alternate in other languages.
      art.watchBackdropUrl ||= undefined;
    }
    if (repair && kind === 'tv') {
      await episodeMetadata.rememberBackdrop(id, selectSeriesBackdrops(images.backdrops, lang), tmdbImagePath(landscapeUrl(art) || ''));
    }
    return {art, resolvedId: id};
  }
}

export const titleArtwork = new TitleArtworkCache();
export const ArtworkEnabled = createContext(false);
export const inactiveSubscription = () => () => {};
export function useTitleArtwork(target: string, explicitEnabled?: boolean, forWatchNext = false, active = true, forHero = false, defer = false) {
  const contextEnabled = useContext(ArtworkEnabled);
  const metadataEnabled = active && (explicitEnabled ?? contextEnabled);
  const snapshot = useCallback(() => titleArtwork.snapshot(target), [target]);
  const art = useSyncExternalStore(active && target ? titleArtwork.subscribe : inactiveSubscription, snapshot);
  useEffect(() => {
    if (!target || !metadataEnabled) return;
    const load = () => { void titleArtwork.load(target, metadataEnabled, forWatchNext, undefined, forHero); };
    if (!defer) return load();
    const frame = requestAnimationFrame(load);
    return () => cancelAnimationFrame(frame);
  }, [metadataEnabled, target, forWatchNext, forHero, defer]);
  return art;
}
