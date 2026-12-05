import AsyncStorage from '@react-native-async-storage/async-storage';
import {catalogJson} from '../../catalogRequests';
import {selectArtwork} from './tmdbArtwork';
import {episodeMetadata} from './episodeMetadata';
import {searchTmdbTitle} from './tmdbSearch';
import {currentTitle, type StudioEntry} from './studioCatalog';
import {isVideoFileItem, parseMediaFilename, selectBestTmdbMovieMatch} from '../../mediaClassification';

export interface DiscoveryMeta {
  detailsRefreshAfter?: number; sparseDetails?: boolean; detailBackdrops?: string[];
  effectiveReleaseDate?: string; popularity?: number;
  tmdbId?: number; mediaType?: 'tv' | 'movie'; originalLanguage?: string; genreIds?: number[];
  title?: string; overview?: string; rating?: string; year?: string; poster?: string; backdrop?: string; cast?: string;
}
export interface Person {id: number; name: string; character: string; photo?: string}
interface Genre {id: number; name: string}
export interface TitleDetails {
  summary?: DiscoveryMeta; runtimeMinutes?: number;
  cast: Person[]; directors: string[]; creators: string[]; genres: Genre[]; released?: string;
  language?: string; languageName?: string; recommendations: string[];
  videos: {key: string; site: string; type: string; iso_639_1?: string; name?: string; official?: boolean}[];
}

type Kind = 'movie' | 'tv';

export function realOverview(value?: string) {
  const text = value?.trim();
  return text && !/^(?:[^•\n]{1,35}\s*•\s*)?starring\s*:/i.test(text) ? text : undefined;
}

export function needsTitleDetails(meta?: DiscoveryMeta) {
  return !meta?.tmdbId || !(Number(meta.detailsRefreshAfter) > Date.now()) ||
    (!meta.sparseDetails && (!realOverview(meta.overview) || !(Number(meta.rating) > 0)));
}

function hasCredits(data: TitleDetails) {
  return (data.directors?.length || data.creators?.length) && data.cast?.length && data.cast.every(person => person.photo);
}

function titleSummary(raw: any, mediaType: Kind): DiscoveryMeta {
  const date = raw.release_date || raw.first_air_date;
  const imageUrl = (size: string, path?: string) => path ? 'https://image.tmdb.org/t/p/' + size + path : undefined;
  const art = raw.images && selectArtwork({backdrops: raw.images.backdrops || [], posters: raw.images.posters || [],
    logos: raw.images.logos || []}, raw.original_language, raw.poster_path);
  const summary: DiscoveryMeta = {
    title: raw.title || raw.name, tmdbId: raw.id, mediaType, originalLanguage: raw.original_language,
    year: date?.slice(0, 4), effectiveReleaseDate: date, popularity: raw.popularity,
    genreIds: raw.genres?.map((genre: Genre) => genre.id) || raw.genre_ids,
    overview: realOverview(raw.overview), rating: raw.vote_average > 0 ? Number(raw.vote_average).toFixed(1) : undefined,
    poster: art?.posterUrl || imageUrl('w342', raw.poster_path), backdrop: art?.detailBackdrops.length ? art.heroBackdropUrl : imageUrl('w780', raw.backdrop_path),
    detailBackdrops: art?.detailBackdrops.length ? art.detailBackdrops : undefined,
  };
  // Partial responses must preserve usable search and offline fields during repair.
  return Object.fromEntries(Object.entries(summary).filter(([, value]) => value != null));
}

function normalizeDetails(raw: any, type: 'tv' | 'movie'): TitleDetails {
  const names = (rows: any[]): string[] => [...new Set<string>(rows.map(r => r.name).filter(Boolean))];
  const data: TitleDetails = {
    runtimeMinutes: raw.runtime || raw.episode_run_time?.[0] || raw.last_episode_to_air?.runtime || undefined,
    cast: (raw.credits?.cast || []).filter((c: any) => c.id && c.name).slice(0, 24).map((c: any) => ({
      id: c.id, name: c.name, character: c.character || '', photo: c.profile_path ? 'https://image.tmdb.org/t/p/w185' + c.profile_path : undefined,
    })),
    videos: (raw.videos?.results || []).filter((v: any) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser')),
    creators: names(raw.created_by || []),
    directors: names((raw.credits?.crew || []).filter((c: any) => c.job === 'Director')),
    genres: raw.genres || [], released: raw.release_date || raw.first_air_date,
    language: raw.original_language,
    languageName: raw.spoken_languages?.find((l: any) => l.iso_639_1 === raw.original_language)?.english_name,
    recommendations: (raw.recommendations?.results || []).map((r: any) => (r.media_type || type) + ':' + r.id),
  };
  const summary = titleSummary(raw, type);
  summary.sparseDetails = !(summary.overview && summary.rating && hasCredits(data));
  // Sparse credits can be genuine. Recheck them sooner without refetching on every visit.
  summary.detailsRefreshAfter = Date.now() + (summary.sparseDetails ? 1 : 7) * 86400000;
  data.summary = summary;
  return data;
}

type Saved = {at: number; data: TitleDetails};
const memory = new Map<string, Saved>();
const pending = new Map<string, Promise<TitleDetails | undefined>>();
export function loadTitleDetails(type: 'tv' | 'movie', id: number, apiKey: string) {
  const key = 'onyx_title_detail_v1_' + type + '_' + id;
  const existing = pending.get(key);
  if (existing) return existing;
  const lookup = async () => {
    let saved = memory.get(key);
    if (!saved) {
      try { saved = JSON.parse(await AsyncStorage.getItem(key) || 'null') || undefined; } catch {}
    }
    if (saved?.data && !needsTitleDetails(saved.data.summary) && (saved.data.summary?.sparseDetails || hasCredits(saved.data))) {
      memory.set(key, saved);
      return saved.data;
    }
    if (!apiKey) return saved?.data;
    try {
      const releases = type === 'movie' ? 'release_dates' : 'content_ratings';
      const raw = await catalogJson(`https://api.themoviedb.org/3/${type}/${id}?api_key=${encodeURIComponent(apiKey)}&append_to_response=credits,images,${releases},videos,recommendations&include_image_language=null,en,ta,hi,te,ml,kn&include_video_language=en,ta,ml,hi,te,kn,ja,ko,null`);
      if (raw?.id !== id) return saved?.data;
      const data = normalizeDetails(raw, type);
      const fresh = {at: Date.now(), data};
      memory.set(key, fresh);
      await AsyncStorage.setItem(key, JSON.stringify(fresh)).catch(() => {});
      return data;
    } catch { return saved?.data; }
  };
  const request = lookup().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

export async function resolveTitleMetadata(kind: Kind, apiKey: string, title: string, year: string, language: string,
  previous: DiscoveryMeta | undefined, languageOnly = false) {
  const cached = previous?.mediaType && previous.mediaType !== kind ? undefined : previous;
  let hit;
  if (!cached?.tmdbId) {
    hit = kind === 'tv' ? await episodeMetadata.resolve({title, year, language}, apiKey)
      : await searchTmdbTitle(kind, apiKey, title, year, language);
  } else if (languageOnly && !cached.originalLanguage) {
    const raw = await catalogJson('https://api.themoviedb.org/3/' + kind + '/' + cached.tmdbId + '?api_key=' + encodeURIComponent(apiKey));
    if (raw?.id === cached.tmdbId) hit = raw;
  }
  const id = cached?.tmdbId || hit?.id;
  if (!id) return;
  let details = languageOnly ? undefined : await loadTitleDetails(kind, id, apiKey);
  const summary = details?.summary;
  // Older movie searches could select an unrelated result on year and language alone.
  // Only replace a saved ID when a new search positively identifies the title.
  if (!languageOnly && kind === 'movie' && cached?.tmdbId && !cached.detailsRefreshAfter &&
    !selectBestTmdbMovieMatch([{id, title: summary?.title, release_date: summary?.effectiveReleaseDate}], title, year, language)) {
    const verified = await searchTmdbTitle(kind, apiKey, title, year, language).catch(() => null);
    if (verified && verified.id !== id) {
      hit = verified;
      details = await loadTitleDetails(kind, verified.id, apiKey);
    }
  }
  const sameTitle = !hit || !cached?.tmdbId || cached.tmdbId === hit.id ? cached : undefined;
  const meta: DiscoveryMeta = {year: year || undefined, ...sameTitle, overview: realOverview(sameTitle?.overview),
    ...(hit && titleSummary(hit, kind)), ...details?.summary};
  return {meta, details};
}

export function titleMeta(file: any, map: Record<string, DiscoveryMeta>): DiscoveryMeta {
  const mapped = map[file?.name] || map[file?.outerName] || map[file?._folderName];
  return mapped?.tmdbId ? mapped : file?.metadata || mapped || {};
}

// A recommendation must have a local Details target. Unindexed archive folders have no such target yet.
function playable(f: any) {
  return isVideoFileItem(f) && f.zipCompression !== 'RAR_COMPRESSED';
}
export function detailsTarget(entry: StudioEntry) {
  if (entry.series) return entry.episodes.filter(playable).sort((a, b) => {
    const ai = parseMediaFilename(a.name), bi = parseMediaFilename(b.name);
    return (a._seriesSeason || ai.seasonNum) - (b._seriesSeason || bi.seasonNum) || ai.episodeNum - bi.episodeNum;
  })[0];
  return (entry.item._versions || [entry.item]).find(playable);
}

export function similarLibrary(library: StudioEntry[], file: any, meta: DiscoveryMeta, details: TitleDetails | undefined,
  map: Record<string, DiscoveryMeta>) {
  const genres = new Set(details?.genres.map(g => g.id) || meta.genreIds);
  const recommendations = new Set(details?.recommendations);
  const language = details?.language || meta.originalLanguage;
  const matches = library.flatMap(entry => {
    if (currentTitle(entry, file)) return [];
    const candidate = titleMeta(entry.item, map);
    const type = entry.series ? 'tv' : 'movie';
    const id = candidate.tmdbId || entry.item.tmdbId;
    if (id && id === meta.tmdbId && type === meta.mediaType) return [];
    const shared = (candidate.genreIds || []).filter(g => genres.has(g)).length;
    const score = (recommendations.has(type + ':' + id) ? 100 : 0) + shared * 3 +
      (language && language === candidate.originalLanguage ? 1 : 0);
    const files = entry.series ? entry.episodes : entry.item._versions || [entry.item];
    return score && files.some(playable) ? [{entry, score}] : [];
  }).sort((a,b) => b.score - a.score || b.entry.upload - a.entry.upload);
  return matches.length >= 2 ? matches.slice(0, 12).map(m => m.entry) : [];
}
