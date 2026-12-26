import {TMDB_API, tmdbImagePath, tmdbImageUrl} from '../../tmdbEndpoints';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {catalogJson} from '../../catalogRequests';
import {titleArtwork} from './tmdbArtwork';
import {driveSeasons, type StudioEntry} from './studioCatalog';
import {parseMediaFilename} from '../../mediaClassification';
import {metadataBackdrop} from './tmdbBackdrops';
import {titleMeta, titleRating, type DiscoveryMeta, type SeasonDate} from './titleMetadata';

const DAY = 86400000;
const TTL = 14 * DAY;
const RETRY_DELAY = 15 * 60000;
const CACHE_KEY = 'onyx_hero_releases_v1';
type Kind = 'movie' | 'tv';
interface Region {iso_3166_1?: string; release_dates?: {type?: number; release_date?: string; certification?: string}[]}
interface Airing {season_number?: number; name?: string; air_date?: string}
interface Detail {
  seasons?: Airing[];
  genres?: {name?: string}[];
  content_ratings?: {results?: {iso_3166_1?: string; rating?: string}[]};
  id?: number; release_dates?: {results?: Region[]}; release_date?: string;
  last_air_date?: string; first_air_date?: string; backdrop_path?: string; popularity?: number; vote_average?: number;
}
interface Release {
  seasonDates?: SeasonDate[];
  // Legacy entries omit these fields. Null and [] record a completed lookup with no match.
  certification?: string | null; genres?: string[];
  ottReleaseDate?: string; effectiveReleaseDate?: string; backdropPath?: string; popularity?: number; rating?: number;
}
type SavedRelease = Release & {at: number; releaseDateChecked?: boolean};
type Records = Record<string, SavedRelease>;

function calendarDate(value?: string | null) {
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

export function localReleaseDay() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function seasonDates(seasons: Airing[] = []): SeasonDate[] {
  return seasons.flatMap(season => {
    const day = calendarDate(season.air_date);
    const number = season.season_number;
    return day && number !== undefined && Number.isSafeInteger(number) && number >= 0
      ? [{number, name: compactLabel(season.name), day}] : [];
  });
}

export function extractHeroRelease(kind: Kind, detail: Detail): Release {
  let ottReleaseDate: string | undefined;
  if (kind === 'movie') {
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
    seasonDates: kind === 'tv' ? seasonDates(detail.seasons) : undefined,
    ottReleaseDate, effectiveReleaseDate: kind === 'tv' ? calendarDate(detail.first_air_date)
      : calendarDate(detail.release_date),
    backdropPath: detail.backdrop_path || undefined, rating: detail.vote_average, popularity: detail.popularity};
}

export function heroCandidates(library: StudioEntry[], metadata: Record<string, DiscoveryMeta>) {
  return library.map(entry => {
    const meta = titleMeta(entry.item, metadata, entry.series);
    const kind = entry.series ? 'tv' : meta.mediaType || 'movie';
    const id = meta.tmdbId || entry.item.tmdbId;
    const releaseKey = Number.isSafeInteger(id) && id > 0 ? kind + '/' + id : undefined;
    const year = meta.year || entry.item._folderYear || parseMediaFilename(entry.item.name || '').year;
    const owned = kind === 'tv' ? entry.ownedSeasons || driveSeasons(entry.item, entry.episodes, entry.item._studioInfo) : undefined;
    return {entry, meta, kind, releaseKey, year, owned};
  });
}
type Candidate = ReturnType<typeof heroCandidates>[number];

function seasonLabel(name: string) {
  return name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function ownedAirDate(candidate: Candidate, dates: SeasonDate[], today: string) {
  if (!candidate.owned) return;
  const {numbers, labels} = candidate.owned;
  const names = Array.from(labels, seasonLabel);
  let newest = '';
  for (const season of dates) {
    if (!calendarDate(season.day) || season.day > today || season.day <= newest) continue;
    const name = seasonLabel(season.name);
    // Match a whole subtitle, never a partial word or the localized TMDB show title.
    if (numbers.has(season.number) || (name && names.some(label => label === name || label.endsWith(' ' + name)))) {
      newest = season.day;
    }
  }
  return newest;
}

function releaseDay(candidate: Candidate, release: SavedRelease | undefined, today: string) {
  const {meta, kind, year} = candidate;
  const details = calendarDate(meta.effectiveReleaseDate);
  const newerDetails = (meta.detailsFetchedAt || 0) >= (release?.at || 0);
  // Legacy TV index rows stored last_air_date in BOTH date fields. Only rows with
  // season data use the premiere as effectiveReleaseDate. Detail summaries always did.
  const cached = kind === 'tv' && !release?.seasonDates ? undefined : calendarDate(release?.effectiveReleaseDate);
  if (kind === 'tv') {
    const seasons = newerDetails && meta.seasonDates?.length ? meta.seasonDates
      : release?.seasonDates?.length ? release.seasonDates : meta.seasonDates;
    const owned = ownedAirDate(candidate, seasons || [], today);
    if (owned) return owned;
  }
  const exact = newerDetails ? details || cached : cached || details;
  // YYYY sorts after every exact date in the same year in descending order.
  return exact || (/^\d{4}$/.test(year) ? String(year) : '');
}

export function heroEnrichmentPlan(candidates: Candidate[], today: string, records: Records = {}) {
  const year = today.slice(0, 4);
  const ordered = candidates.flatMap(candidate => {
    const key = candidate.releaseKey;
    if (!key) return [];
    const day = releaseDay(candidate, records[key], today);
    const priority = day === year || (candidate.kind === 'tv' && !records[key]?.seasonDates);
    return [{key, day, priority}];
  }).sort((a, b) => Number(b.priority) - Number(a.priority) || b.day.localeCompare(a.day) || a.key.localeCompare(b.key));
  return {
    keys: [...new Set(ordered.map(row => row.key))],
    priority: [...new Set(ordered.filter(row => row.priority).map(row => row.key))],
    current: [...new Set(ordered.filter(row => row.day.startsWith(year) && row.day <= today).map(row => row.key))],
  };
}

export function selectHero(candidates: Candidate[], records: Records, today: string, artwork?: ReadonlyMap<string, string>) {
  const ranked = candidates.flatMap(candidate => {
    const {entry, meta, releaseKey} = candidate;
    const release = releaseKey ? records[releaseKey] : undefined;
    const latest = !!meta.detailsFetchedAt && meta.detailsFetchedAt >= (release?.at || 0);
    const day = releaseDay(candidate, release, today);
    if (day > today) return [];
    const backdrop = (releaseKey && artwork?.get(releaseKey)) || (release?.backdropPath
      ? tmdbImageUrl(release.backdropPath, 'w780')
      : metadataBackdrop(meta));
    return [{entry, releaseKey, identity: releaseKey || entry.key, day, backdrop,
      certification: latest ? meta.certification ?? release?.certification : release?.certification ?? meta.certification,
      genres: (latest && meta.genres?.length ? meta.genres : release?.genres?.length ? release.genres : meta.genres)
        ?.slice(0, 2).map(name => name.replace(/Science Fiction/gi, 'Sci-Fi')),
      rating: latest ? titleRating(meta) : release?.rating ?? titleRating(meta)}];
  }).sort((a, b) => b.day.localeCompare(a.day) || a.entry.key.localeCompare(b.entry.key));
  // Before metadata arrives an entirely undated library still needs a stable Details target.
  const haveDates = !!ranked[0]?.day;
  const seen = new Set<string>();
  return ranked.filter(card => {
    if ((haveDates && !card.day) || seen.has(card.identity)) return false;
    seen.add(card.identity);
    return true;
  }).slice(0, 8);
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
        // Before 2.0.5 digital reissues replaced the theatrical date in the persisted index.
        for (const [key, row] of Object.entries(this.records)) {
          if (key.startsWith('movie/') && row.ottReleaseDate && !row.releaseDateChecked) {
            delete row.effectiveReleaseDate;
            row.at = 0;
          }
        }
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
    // A stored empty season list is a completed TV lookup. Keep its retry
    // delay across restarts, while upgrading legacy show-wide dates immediately.
    const missingDate = key.startsWith('tv/')
      ? !row?.seasonDates || (!row.seasonDates.length && !calendarDate(row.effectiveReleaseDate) && now - row.at >= RETRY_DELAY)
      : !calendarDate(row?.effectiveReleaseDate);
    return (!row || now - row.at >= TTL || backfill || missingDate) && now >= (this.retryAfter.get(key) || 0);
  }

  private fetchOne(key: string, featured: boolean) {
    if (!this.due(key, Date.now(), featured)) return;
    const existing = this.pending.get(key);
    if (existing) return existing;
    const [kind, id] = key.split('/');
    const append = kind === 'movie' ? 'release_dates' : 'content_ratings';
    const url = TMDB_API + '/' + key + '?append_to_response=' + append;
    const request = catalogJson(url).then(detail => {
      if (detail?.id !== Number(id)) throw new Error('Title detail mismatch');
      const release = extractHeroRelease(kind as Kind, detail);
      const verified = tmdbImagePath(titleArtwork.getHeroBackdrops().get(key) || '');
      release.backdropPath = verified || release.backdropPath || this.records[key]?.backdropPath;
      this.staged.set(key, {...release, at: Date.now(), releaseDateChecked: true});
      if (!release.effectiveReleaseDate && !release.seasonDates?.length) this.retryAfter.set(key, Date.now() + RETRY_DELAY);
      else this.retryAfter.delete(key);
    }).catch(() => { this.retryAfter.set(key, Date.now() + RETRY_DELAY); })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }

  async enrich(keys: string[], metadataEnabled: boolean, cancelled: () => boolean, featuredKeys: string[] = keys, priorityKeys: string[] = []) {
    if (!metadataEnabled) return;
    await this.hydrate();
    const now = Date.now();
    const featured = new Set(featuredKeys);
    const priority = new Set(priorityKeys);
    const queue = [...new Set([...priority, ...featured, ...keys])].filter(key => this.due(key, now, featured.has(key)));
    let next = 0;
    const run = async () => {
      while (next < queue.length && !cancelled()) {
        const key = queue[next++];
        await this.fetchOne(key, featured.has(key));
        // A slow second lookup must not hold a newly resolved premiere offscreen.
        if ((priority.has(key) && this.staged.has(key)) || this.staged.size >= 6) this.publishStaged();
      }
    };
    await Promise.all([run(), run()]);
    if (this.staged.size) this.publishStaged();
    await this.writes;
  }
}

export const heroReleases = new HeroReleaseCache();
