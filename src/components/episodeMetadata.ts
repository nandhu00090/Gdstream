import {TMDB_API, tmdbImagePath} from '../../tmdbEndpoints';
import {imageLanguage, selectSeriesBackdrops} from './tmdbBackdrops';
export {selectSeriesBackdrops} from './tmdbBackdrops';
import {displayArtwork} from './imageSizing';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {Image} from 'react-native';
import {catalogJson} from '../../catalogRequests';
import {extractSeasonNumberFromFolder, isVideoFileItem, parseMediaFilename, selectBestTmdbTvMatch} from '../../mediaClassification';
import {searchTmdbTitle, type SearchHints} from './tmdbSearch';
import {episodePresentation} from './playerControls';

const PREFIX = 'onyx.tmdb.episodes.v1.';
export const EPISODE_TTL = 14 * 24 * 60 * 60 * 1000;
export type SeriesIdentity = {title: string; year?: string; tmdbId?: number; language?: string};
export type EpisodeMetadata = {
  seasonNumber: number; episodeNumber: number; episodeTitle: string; stillUrl: string | null;
  overview: string; runtime: number; rating: number; airDate: string;
};
type Season = {at: number; retryAfter?: number; episodes: Record<number, EpisodeMetadata>};
type Show = {at: number; matchedKey?: string; hit: {id: number; media_type?: string; name?: string; original_name?: string; poster_path?: string; backdrop_path?: string;
  first_air_date?: string; original_language?: string; overview?: string; vote_average?: number; genre_ids?: number[]}};
export const normalizeSeriesTitle = (title: string) => title.normalize('NFKC').toLowerCase().replace(/[\s._-]+/g, ' ').trim();
const showKey = (show: SeriesIdentity) => 'show.' + JSON.stringify([normalizeSeriesTitle(show.title), show.year || '']);
const seasonKey = (id: number, season: number) => 'season.' + id + '.' + season;
const fresh = (record?: {at: number}) => !!record && Date.now() - record.at < EPISODE_TTL;

// Old 14-day records may predate release. Retry them on the first open,
// then bound retries for shows whose publisher never supplies stills.
const episodeRetry = 15 * 60 * 1000;
const placeholder = (name?: string) => !name?.trim() || /^episode\s+\d+$/i.test(name.trim());
function incompleteSeason(season: Season) {
  const entries = Object.values(season.episodes);
  return !entries.length || entries.some(ep => placeholder(ep?.episodeTitle) || !ep?.stillUrl);
}

export function episodeIdentity(file: any, seriesTitle = '', folderSeason = 1, parent = '') {
  if (!isVideoFileItem(file) || file.archiveFormat === 'ISO' || /\.iso$/i.test(file.name)) return;
  const path = String(file.archiveEntryPath || file.innerName || file.name);
  const parts = path.split(/[\\/]/);
  const stem = parts.pop() || file.name;
  const info = parseMediaFilename(stem);
  if (!info.episodeNum) return;
  const folders = String(file._parentPath || parent).split('/').filter(Boolean).map(name => {
    try { return decodeURIComponent(name); } catch { return name; }
  });
  const contexts = [...folders, ...parts].reverse();
  const season = file._seriesSeason || contexts.map(extractSeasonNumberFromFolder).find(n => n !== null) || folderSeason;
  const presentation = episodePresentation(stem, undefined, season, info.episodeNum);
  // Bare S02E01/E01 names need their archive or series directory to identify the show.
  const bare = /^(?:[\s._[(-]*(?:s\d+\s*[._ -]*e|\d+x|ep(?:isode)?[._ -]*|e)\d+)/i.test(stem);
  const directory = contexts.find(name => !/^\d+:$/.test(name) && !/^(?:season\s*|s)\d+\b/i.test(name.replace(/[._]/g, ' ')));
  const source = [file.outerName, directory].filter(Boolean).map(name => parseMediaFilename(name))
    .find(parsed => parsed.searchTitle && !/^(?:season\s*|s)\d+\b/i.test(parsed.searchTitle));
  const savedTitle = file._historyKey && file.metadata?.title;
  const title = bare ? savedTitle || seriesTitle || source?.searchTitle || file.metadata?.title : info.searchTitle;
  if (!title) return;
  const show: SeriesIdentity = {title, year: info.year || file._folderYear || source?.year || undefined,
    language: info.langCode || undefined};
  return {...presentation, show};
}

type SeriesBackdrop = {at: number; repairedPath?: string} & ReturnType<typeof selectSeriesBackdrops>;

export class EpisodeMetadataCache {
  private shows = new Map<string, Show>();
  private seasons = new Map<string, Season>();
  private backdrops = new Map<number, SeriesBackdrop>();
  private byId = new Map<number, Show>();
  private pending = new Map<string, Promise<unknown>>();
  private warmed = new Set<string>();
  private prefetchQueue: string[] = [];
  private fetchingImages = 0;
  private boot?: Promise<void>;
  private revision = 0;
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.revision;
  private changed() { this.revision++; this.listeners.forEach(fn => fn()); }

  hydrate() {
    if (!this.boot) this.boot = (async () => {
      const keys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(PREFIX));
      for (let i = 0; i < keys.length; i += 32) {
        const records = await AsyncStorage.getMany(keys.slice(i, i + 32));
        for (const [key, raw] of Object.entries(records)) {
          try {
            if (!raw) continue;
            const record = JSON.parse(raw), k = key.slice(PREFIX.length);
            if (!Number.isFinite(record.at)) continue;
            if (k.startsWith('show.') && record.hit?.id > 0 && record.hit.media_type !== 'movie') this.rememberShow(k, record);
            if (k.startsWith('landscape.') && [record.english, record.neutral].every(path =>
                path === null || (typeof path === 'string' && tmdbImagePath(path)))) {
              if (!record.regional || (typeof record.regional === 'string' && tmdbImagePath(record.regional))) {
                this.backdrops.set(Number(k.slice('landscape.'.length)), record);
              }
            }
            if (k.startsWith('season.') && record.episodes && typeof record.episodes === 'object') {
              for (const ep of Object.values<EpisodeMetadata>(record.episodes)) {
                if (ep?.stillUrl) ep.stillUrl = displayArtwork(ep.stillUrl, 'thumbnail') || null;
              }
              this.seasons.set(k, record);
            }
          } catch { /* Skip an unreadable entry without losing the other seasons. */ }
        }
      }
      this.changed();
    })().catch(() => {});
    return this.boot;
  }

  private single<T>(key: string, load: () => Promise<T>) {
    const existing = this.pending.get(key);
    if (existing) return existing as Promise<T>;
    const task = load().finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    return task;
  }

  private rememberShow(key: string, record: Show) {
    this.shows.set(key, record);
    if ((this.byId.get(record.hit.id)?.at || 0) <= record.at) this.byId.set(record.hit.id, record);
  }

  forgetAlias(show: SeriesIdentity) {
    const key = showKey(show);
    const previous = this.shows.get(key);
    if (!previous) return;
    this.shows.delete(key);
    if (this.byId.get(previous.hit.id) === previous) this.byId.delete(previous.hit.id);
    this.changed();
    void AsyncStorage.removeItem(PREFIX + key).catch(() => {});
  }

  private show(show: SeriesIdentity) {
    const key = showKey(show);
    const exact = this.shows.get(key);
    // A verified season subtitle need not equal the canonical series name.
    if (exact && (show.tmdbId ? exact.hit.id === show.tmdbId : exact.matchedKey === key ||
      selectBestTmdbTvMatch([exact.hit], show.title, show.year || '', !!show.year, show.language))) return this.byId.get(exact.hit.id) || exact;
    if (show.tmdbId) return this.byId.get(show.tmdbId);
    // A folder can include a release year that is absent from its children's filenames.
    const title = normalizeSeriesTitle(show.title);
    let match: Show | undefined;
    for (const row of this.byId.values()) {
      if (![row.hit.name, row.hit.original_name].some(name => name && normalizeSeriesTitle(name) === title)) continue;
      if (show.year && row.hit.first_air_date?.slice(0, 4) !== show.year) continue;
      if (match) return undefined;
      match = row;
    }
    return match;
  }
  season(show: SeriesIdentity, number: number) {
    const id = show.tmdbId || this.show(show)?.hit.id;
    return id ? this.seasons.get(seasonKey(id, number)) : undefined;
  }
  series(show: SeriesIdentity) { return this.show(show)?.hit; }

  backdrop(id?: number) { return id ? this.backdrops.get(id) : undefined; }

  async rememberBackdrop(id: number, selection: ReturnType<typeof selectSeriesBackdrops>, repairedPath?: string) {
    await this.hydrate();
    const record: SeriesBackdrop = {at: Date.now(), ...selection, repairedPath};
    this.backdrops.set(id, record);
    const writes: Record<string, string> = {[PREFIX + 'landscape.' + id]: JSON.stringify(record)};
    if (repairedPath) {
      for (const [key, row] of this.shows) {
        if (row.hit.id !== id || row.hit.backdrop_path === repairedPath) continue;
        const updated = {...row, hit: {...row.hit, backdrop_path: repairedPath}};
        this.rememberShow(key, updated);
        writes[PREFIX + key] = JSON.stringify(updated);
      }
    }
    this.changed();
    await Promise.all(Object.entries(writes).map(([key, value]) => AsyncStorage.setItem(key, value))).catch(() => {});
  }

  async loadBackdrop(id: number, metadataEnabled: boolean, original = '') {
    await this.hydrate();
    const previous = this.backdrop(id);
    if (!metadataEnabled || !id || fresh(previous)) return;
    await this.single('landscape.' + id, async () => {
      const lang = imageLanguage(original || this.byId.get(id)?.hit.original_language);
      const languages = [...new Set(['en', 'null', lang].filter(Boolean))].join(',');
      const url = TMDB_API + '/tv/' + id + '/images';
      const raw = await catalogJson(url + '?include_image_language=' + languages);
      if (raw?.id !== id || !Array.isArray(raw.backdrops)) return;
      let selection = selectSeriesBackdrops(raw.backdrops, lang);
      if (!selection.english && !selection.neutral && !selection.regional) {
        const all = await catalogJson(url);
        if (all?.id !== id || !Array.isArray(all.backdrops)) return;
        selection = selectSeriesBackdrops(all.backdrops, lang);
      }
      // Home may have refreshed this record while the ordinary lookup was in flight.
      if (this.backdrop(id) === previous) await this.rememberBackdrop(id, selection);
    }).catch(() => {});
  }

  async resolve(show: SeriesIdentity, metadataEnabled: boolean, mode?: 'reload', hints?: SearchHints) {
    await this.hydrate();
    const key = showKey(show), cached = this.show(show);
    if (cached && ((!mode && fresh(cached)) || !metadataEnabled)) {
      if (this.shows.get(key)?.hit.id !== cached.hit.id) {
        const alias = {...cached, matchedKey: key};
        this.rememberShow(key, alias);
        this.changed();
        await AsyncStorage.setItem(PREFIX + key, JSON.stringify(alias)).catch(() => {});
      }
      return cached.hit;
    }
    if (!metadataEnabled) return;
    return this.single(key + ':' + (show.tmdbId || '') + (mode || '') + (hints?.excludeId || ''), async () => {
      const before = this.shows.get(key);
      let hit: Show['hit'] | undefined;
      if (show.tmdbId) {
        hit = await catalogJson(TMDB_API + '/tv/' + show.tmdbId);
        if (hit?.id !== show.tmdbId || hit?.media_type === 'movie') return cached?.hit;
      } else {
        hit = await searchTmdbTitle('tv', metadataEnabled, show.title, show.year, show.language, mode, hints);
      }
      if (!hit?.id) return mode ? undefined : cached?.hit;
      // A late lookup must not restore a retired identity after a rematch.
      const current = this.shows.get(key);
      if (before && !current) return;
      if (!mode && !show.tmdbId && current && current !== before && current.hit.id !== hit.id) return current.hit;
      const old = cached?.hit.id === hit.id ? cached.hit : undefined;
      const record: Show = {at: Date.now(), matchedKey: key, hit: {id: hit.id, name: hit.name || old?.name,
        original_name: hit.original_name || old?.original_name, original_language: hit.original_language || old?.original_language,
        first_air_date: hit.first_air_date || old?.first_air_date, poster_path: hit.poster_path || old?.poster_path,
        backdrop_path: this.backdrop(hit.id)?.repairedPath || hit.backdrop_path || old?.backdrop_path, overview: hit.overview || old?.overview,
        vote_average: hit.vote_average || old?.vote_average, genre_ids: hit.genre_ids || old?.genre_ids}};
      this.rememberShow(key, record);
      this.changed();
      await AsyncStorage.setItem(PREFIX + key, JSON.stringify(record)).catch(() => {});
      return record.hit;
    }).catch(() => mode ? undefined : cached?.hit);
  }

  private warm(season: Season) {
    for (const ep of Object.values(season.episodes)) {
      const uri = displayArtwork(ep?.stillUrl, 'thumbnail');
      if (!uri || this.warmed.has(uri)) continue;
      this.warmed.add(uri);
      this.prefetchQueue.push(uri);
    }
    this.prefetch();
  }
  private prefetch() {
    while (this.fetchingImages < 3 && this.prefetchQueue.length) {
      const url = this.prefetchQueue.shift()!;
      this.fetchingImages++;
      void Promise.resolve().then(() => Image.prefetch(url)).then(ok => {
        if (!ok) this.warmed.delete(url);
      }, () => this.warmed.delete(url)).finally(() => { this.fetchingImages--; this.prefetch(); });
    }
  }

  async load(show: SeriesIdentity, numbers: number[], metadataEnabled: boolean, cancelled: () => boolean) {
    if (!numbers.length) return;
    await this.hydrate();
    const hit = await this.resolve(show, metadataEnabled);
    const id = show.tmdbId || hit?.id;
    if (!id) return;
    for (const n of new Set(numbers)) {
      if (cancelled()) break;
      const key = seasonKey(id, n), cached = this.seasons.get(key);
      if (cached) this.warm(cached);
      const incomplete = cached && incompleteSeason(cached);
      if (!metadataEnabled || (fresh(cached) && (!incomplete || (cached?.retryAfter || 0) > Date.now()))) continue;
      await this.single(key, async () => {
        const url = `${TMDB_API}/tv/${id}/season/${n}`;
        const raw = incomplete ? await catalogJson(url, 'reload') : await catalogJson(url);
        if (!Array.isArray(raw?.episodes) || (raw.season_number != null && raw.season_number !== n)) return;
        const episodes: Season['episodes'] = {...cached?.episodes};
        for (const ep of raw.episodes) {
          const number = Number(ep?.episode_number);
          if (!Number.isSafeInteger(number) || number <= 0 || (ep.season_number != null && ep.season_number !== n)) continue;
          const old = episodes[number];
          const name = typeof ep.name === 'string' ? ep.name.trim() : '';
          episodes[number] = {seasonNumber: n, episodeNumber: number,
            episodeTitle: placeholder(name) ? old?.episodeTitle || name : name,
            stillUrl: displayArtwork(ep.still_path, 'thumbnail') || old?.stillUrl || null,
            overview: ep.overview || old?.overview || '', runtime: Number(ep.runtime) || old?.runtime || 0,
            rating: Number(ep.vote_average) || old?.rating || 0, airDate: ep.air_date || old?.airDate || ''};
        }
        const record: Season = {at: Date.now(), episodes};
        if (incomplete && incompleteSeason(record)) record.retryAfter = record.at + episodeRetry;
        this.seasons.set(key, record);
        this.changed();
        this.warm(record);
        await AsyncStorage.setItem(PREFIX + key, JSON.stringify(record)).catch(() => {});
      }).catch(() => {}); // Keep a stale season readable if TMDB is offline.
    }
  }
}

export const episodeMetadata = new EpisodeMetadataCache();
