import {TMDB_API, tmdbImagePath, tmdbImageUrl} from '../../tmdbEndpoints';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {catalogJson} from '../../catalogRequests';
import {titleArtwork} from './tmdbArtwork';
import {uploadTime, type StudioEntry} from './studioCatalog';
import {parseMediaFilename} from '../../mediaClassification';
import {titleMeta, titleRating, type DiscoveryMeta} from './titleMetadata';

const DAY = 86400000;
const TTL = 14 * DAY;
const CACHE_KEY = 'onyx_hero_releases_v1';
type Kind = 'movie' | 'tv';
interface Region {iso_3166_1?: string; release_dates?: {type?: number; release_date?: string; certification?: string}[]}
interface Detail {
  genres?: {name?: string}[];
  content_ratings?: {results?: {iso_3166_1?: string; rating?: string}[]};
  id?: number; release_dates?: {results?: Region[]}; release_date?: string;
  last_air_date?: string; first_air_date?: string; backdrop_path?: string; popularity?: number; vote_average?: number;
}
interface Release {
  // Legacy entries omit these fields. Null and [] record a completed lookup with no match.
  certification?: string | null; genres?: string[];
  ottReleaseDate?: string; effectiveReleaseDate?: string; backdropPath?: string; popularity?: number; rating?: number;
}
type SavedRelease = Release & {at: number};
type Records = Record<string, SavedRelease>;

function calendarDate(value?: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:T|$)/.test(value)) return undefined;
  const date = value.slice(0, 10);
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? date : undefined;
}

function compactLabel(value?: string) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

function heroCertification(kind: Kind, detail: Detail) {
  const ratings = kind === 'tv'
    ? (detail.content_ratings?.results ?? []).map(row => ({country: row.iso_3166_1, label: compactLabel(row.rating)}))
    : (detail.release_dates?.results ?? []).flatMap(region => (region.release_dates ?? []).map(row =>
        ({country: region.iso_3166_1, label: compactLabel(row.certification)})));
  return ratings.find(row => row.country === 'IN' && row.label)?.label
    || ratings.find(row => row.country === 'US' && row.label)?.label || null;
}

export function extractHeroRelease(kind: Kind, detail: Detail): Release {
  let ottReleaseDate: string | undefined;
  if (kind === 'tv') {
    ottReleaseDate = calendarDate(detail.last_air_date);
  } else {
    // Use the first digital release in the preferred market, even if a later reissue is listed.
    const digital = (detail.release_dates?.results || []).flatMap(region =>
      (region.release_dates || []).flatMap(row => {
        const date = calendarDate(row.release_date);
        return row.type === 4 && date ? [{india: region.iso_3166_1 === 'IN', date}] : [];
      }));
    digital.sort((a, b) => Number(b.india) - Number(a.india) || a.date.localeCompare(b.date));
    ottReleaseDate = digital[0]?.date;
  }
  const names = (detail.genres ?? []).map(genre => compactLabel(genre.name).replace(/Science Fiction/gi, 'Sci-Fi')).filter(Boolean);
  return {certification: heroCertification(kind, detail), genres: [...new Set(names)].slice(0, 2),
    ottReleaseDate, effectiveReleaseDate: ottReleaseDate ||
    calendarDate(kind === 'tv' ? detail.first_air_date : detail.release_date),
    backdropPath: detail.backdrop_path || undefined, rating: detail.vote_average, popularity: detail.popularity};
}

const webSource = /(?:^|[^\p{L}\p{N}])(?:web(?:[ ._-]*(?:dl|rip))?|amzn|amazon|nf|netflix|dsnp|hs|hotstar|jhs|jiohotstar|zee5|snxt|sun[ ._-]*nxt|aha|etv(?:[ ._-]*win)?|sony[ ._-]*liv|manorama[ ._-]*max|prime|jc)(?![\p{L}\p{N}])/iu;

function filenameTags(name: string, title: string | undefined, parsed: ReturnType<typeof parseMediaFilename>) {
  const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const filename = words(name);
  const film = words(title || '');
  if (film && filename.startsWith(film + ' ')) return filename.slice(film.length);
  // Localized titles need not match TMDB. Read tags after the release year or a technical marker.
  const tokens = filename.split(' ');
  const boundary = parsed.yearExplicit ? tokens.lastIndexOf(parsed.year) : -1;
  if (boundary >= 0) return tokens.slice(boundary + 1).join(' ');
  const guessedTitle = words(parsed.cleanTitle);
  if (guessedTitle && filename.startsWith(guessedTitle + ' ')) {
    const suffix = filename.slice(guessedTitle.length + 1);
    // The catalog parser can also split a real title at “Web” or “Aha”.
    if (!/^(?:web|aha|prime|jc|etv|hs)\b/.test(suffix) && webSource.test(suffix)) return suffix;
  }
  const technical = filename.search(/\b(?:\d{3,4}[pi]|[48]k|uhd|hevc|avc|[hx] ?26[45]|web *(?:dl|rip))\b/);
  return technical < 0 ? '' : filename.slice(technical);
}

function webEdition(entry: StudioEntry, meta: DiscoveryMeta) {
  const versions: any[] = entry.item._versions?.length ? entry.item._versions : [entry.item];
  let upload = 0;
  let year: string | undefined;
  let webCount = 0;
  for (const file of versions) {
    const name = String(file.name || '');
    const source = String(file.source || '');
    const taggedSource = webSource.test(source);
    if (!taggedSource && !webSource.test(name)) continue;
    const parsed = parseMediaFilename(name);
    if (!taggedSource && !webSource.test(filenameTags(name, meta.title, parsed))) continue;
    webCount++;
    upload = Math.max(upload, uploadTime(file));
    year ||= parsed.yearExplicit ? parsed.year : undefined;
  }
  if (!webCount) return undefined;
  // With only WEB editions, the title's catalog timestamp also describes its latest WEB addition.
  if (webCount === versions.length && Number.isFinite(entry.upload)) upload = Math.max(upload, entry.upload);
  else if (!upload && !versions.some(file => uploadTime(file) > 0)) upload = uploadTime(entry.item._uploadParent);
  return {upload, year: Number(year || entry.item._folderYear || meta.year)};
}

export function heroCandidates(library: StudioEntry[], metadata: Record<string, DiscoveryMeta>) {
  return library.map(entry => {
    const meta = titleMeta(entry.item, metadata);
    const kind = meta.mediaType || (entry.series ? 'tv' : 'movie');
    const id = meta.tmdbId || entry.item.tmdbId;
    const releaseKey = Number.isSafeInteger(id) && id > 0 ? kind + '/' + id : undefined;
    return {entry, meta, kind, releaseKey, web: kind === 'movie' ? webEdition(entry, meta) : undefined};
  });
}
type Candidate = ReturnType<typeof heroCandidates>[number];

export function heroEnrichmentPlan(candidates: Candidate[], today: string) {
  const year = today.slice(0, 4);
  const recent = Date.parse(today) - 60 * DAY;
  const priority = (c: Candidate) => c.meta.year === year || c.entry.upload >= recent;
  const ordered = candidates.filter(c => c.releaseKey).sort((a, b) =>
    Number(priority(b)) - Number(priority(a)) || b.entry.upload - a.entry.upload || a.entry.key.localeCompare(b.entry.key));
  return Array.from(new Set(ordered.map(c => c.releaseKey!)));
}

export function selectHero(candidates: Candidate[], records: Records, today: string, artwork?: ReadonlyMap<string, string>) {
  const now = Date.parse(today);
  const currentYear = Number(today.slice(0, 4));
  const ranked = candidates.map(({entry, kind, meta, releaseKey, web}) => {
    const release = releaseKey ? records[releaseKey] : undefined;
    const latest = !!meta.detailsFetchedAt && meta.detailsFetchedAt >= (release?.at || 0);
    const digital = calendarDate(latest && meta.ottReleaseDate !== undefined ? meta.ottReleaseDate || undefined :
      release?.ottReleaseDate || meta.ottReleaseDate || undefined);
    const standard = calendarDate(latest ? meta.effectiveReleaseDate : release?.effectiveReleaseDate) ||
      calendarDate(meta.effectiveReleaseDate) || calendarDate(release?.effectiveReleaseDate);
    const releaseYear = standard ? Number(standard.slice(0, 4)) : web?.year || 0;
    const recentYear = (year: number) => year >= currentYear - 1 && year <= currentYear;
    const recentMovie = kind === 'movie' && recentYear(releaseYear) && (!meta.year || recentYear(Number(meta.year)))
      && (!web?.year || recentYear(web.year));
    const webDrop = recentMovie && !!web;
    let date = Date.parse(digital || standard || '');
    if (webDrop && web.upload > 0) {
      // Compare at TMDB's calendar-day precision. A scheduled date is not a release yet.
      const uploadDay = Math.min(now, Math.floor(web.upload / DAY) * DAY);
      const releaseDay = Date.parse(standard || '');
      date = Math.max(uploadDay, date <= now ? date : 0, releaseDay <= now ? releaseDay : 0);
    }
    const age = (now - date) / DAY;
    const backdrop = (releaseKey && artwork?.get(releaseKey)) || (release?.backdropPath
      ? tmdbImageUrl(release.backdropPath, 'w780')
      : (meta.backdrop !== meta.poster && meta.backdrop) || meta.detailBackdrops?.find(Boolean));
    // Even without a source tag a recent TMDB movie can rank by its release day. Only WEB editions use a Drive date.
    const datedMovie = recentMovie && !!releaseKey && !!backdrop && !!standard;
    const tier = (digital || webDrop || datedMovie) && age >= 0 && age <= 60 ? 1 : age >= 0 && age <= 548 ? 2 : 3;
    const tieUpload = kind === 'tv' || recentMovie ? web?.upload ?? entry.upload : 0;
    return {entry, releaseKey, identity: releaseKey || entry.key, tier, confirmed: !!digital && date === Date.parse(digital), date, tieUpload, backdrop,
      hasBackdrop: Boolean(backdrop),
      certification: latest ? meta.certification ?? release?.certification : release?.certification ?? meta.certification,
      genres: (latest && meta.genres?.length ? meta.genres : release?.genres?.length ? release.genres : meta.genres)
        ?.slice(0, 2).map(name => name.replace(/Science Fiction/gi, 'Sci-Fi')),
      rating: latest ? titleRating(meta) : release?.rating ?? titleRating(meta), popularity: release?.popularity ?? meta.popularity ?? 0};
  }).sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.tier <= 2 && a.date !== b.date) return b.date - a.date;
    if (a.tier <= 2 && a.confirmed !== b.confirmed) return Number(b.confirmed) - Number(a.confirmed);
    if (a.tier >= 2 && a.hasBackdrop !== b.hasBackdrop) return Number(b.hasBackdrop) - Number(a.hasBackdrop);
    if (a.tier === 3) return b.rating - a.rating || b.popularity - a.popularity || a.entry.key.localeCompare(b.entry.key);
    return b.tieUpload - a.tieUpload || b.popularity - a.popularity || a.entry.key.localeCompare(b.entry.key);
  });
  const seen = new Set<string>();
  return ranked.filter(card => {
    if (seen.has(card.identity)) return false;
    seen.add(card.identity);
    return true;
  }).slice(0, 7);
}

// A compact date index can be restored in one disk read without invalidating any catalog rows.
export class HeroReleaseCache {
  private records: Records = {};
  private hydration?: Promise<void>;
  private writes = Promise.resolve();
  private pending = new Map<string, Promise<void>>();
  private retryAfter = new Map<string, number>();
  private listeners = new Set<() => void>();
  private staged = new Map<string, SavedRelease>();
  snapshot = () => this.records;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  hydrate() {
    return this.hydration ??= AsyncStorage.getItem(CACHE_KEY).then(raw => {
      const saved = JSON.parse(raw || '{}');
      if (saved && typeof saved === 'object') {
        this.records = Object.fromEntries(Object.entries(saved).filter((pair): pair is [string, SavedRelease] => {
          const [key, value] = pair;
          return /^(movie|tv)\/\d+$/.test(key) && !!value && typeof value === 'object' && 'at' in value && typeof value.at === 'number';
        }));
        this.listeners.forEach(notify => notify());
      }
    }).catch(() => {});
  }

  private publishStaged() {
    this.records = {...this.records, ...Object.fromEntries(this.staged)};
    this.staged.clear();
    this.listeners.forEach(notify => notify());
    this.writes = this.writes.then(() => AsyncStorage.setItem(CACHE_KEY, JSON.stringify(this.records))).catch(() => {});
  }

  rememberBackdrop(key: string, path: string) {
    const row = this.staged.get(key) || this.records[key];
    if (row && row.backdropPath !== path) {
      this.staged.set(key, {...row, backdropPath: path});
      this.publishStaged();
    }
  }

  private due(key: string, now: number, featured: boolean) {
    const row = this.staged.get(key) ?? this.records[key];
    const backfill = featured && (row?.certification === undefined || !Array.isArray(row.genres));
    return (!row || now - row.at >= TTL || backfill) && now >= (this.retryAfter.get(key) || 0);
  }

  private fetchOne(key: string, apiKey: string, featured: boolean) {
    if (!this.due(key, Date.now(), featured)) return;
    const existing = this.pending.get(key);
    if (existing) return existing;
    const [kind, id] = key.split('/');
    const append = kind === 'movie' ? 'release_dates' : 'content_ratings';
    const url = TMDB_API + '/' + key + '?api_key=' + encodeURIComponent(apiKey) + '&append_to_response=' + append;
    const request = catalogJson(url).then(detail => {
      if (detail?.id !== Number(id)) throw new Error('Title detail mismatch');
      const release = extractHeroRelease(kind as Kind, detail);
      const verified = tmdbImagePath(titleArtwork.getHeroBackdrops().get(key) || '');
      release.backdropPath = verified || release.backdropPath || this.records[key]?.backdropPath;
      this.staged.set(key, {...release, at: Date.now()});
      this.retryAfter.delete(key);
    }).catch(() => { this.retryAfter.set(key, Date.now() + 15 * 60000); })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }

  async enrich(keys: string[], apiKey: string, cancelled: () => boolean, featuredKeys: string[] = keys) {
    if (!apiKey) return;
    await this.hydrate();
    const now = Date.now();
    const featured = new Set(featuredKeys);
    const queue = [...new Set([...featured, ...keys])].filter(key => this.due(key, now, featured.has(key)));
    for (let i = 0; i < queue.length && !cancelled(); i += 2) {
      await Promise.all(queue.slice(i, i + 2).map(key => this.fetchOne(key, apiKey, featured.has(key))));
      if (this.staged.size && ((i + 2) % 6 === 0 || i + 2 >= queue.length || cancelled())) {
        this.publishStaged();
      }
    }
    await this.writes;
  }
}

export const heroReleases = new HeroReleaseCache();
