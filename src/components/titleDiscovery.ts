import AsyncStorage from '@react-native-async-storage/async-storage';
import {catalogJson} from '../../catalogRequests';
import {artworkTarget, selectArtwork, titleArtwork} from './tmdbArtwork';
import {episodeMetadata} from './episodeMetadata';
import {searchTmdbTitle} from './tmdbSearch';
import {currentTitle, type StudioEntry} from './studioCatalog';
import {isVideoFileItem, parseMediaFilename, selectBestTmdbMovieMatch} from '../../mediaClassification';

import {extractHeroRelease} from './heroReleases';
import {castMembers, incompleteTitle, mergeTitleMetadata, needsTitleDetails, realOverview, titleMeta, type DiscoveryMeta, type Person} from './titleMetadata';
export {titleMeta, realOverview, needsTitleDetails, type DiscoveryMeta} from './titleMetadata';

interface Genre {id: number; name: string}
export interface TitleDetails {
  summary?: DiscoveryMeta; runtimeMinutes?: number;
  cast: Person[]; directors: string[]; creators: string[]; genres: Genre[]; released?: string;
  language?: string; languageName?: string; recommendations: string[];
  videos: {key: string; site: string; type: string; iso_639_1?: string; name?: string; official?: boolean}[];
}

type Kind = 'movie' | 'tv';

function titleSummary(raw: any, mediaType: Kind): DiscoveryMeta {
  const date = raw.release_date || raw.first_air_date;
  const imageUrl = (size: string, path?: string) => path ? 'https://image.tmdb.org/t/p/' + size + path : undefined;
  const art = raw.images && selectArtwork({backdrops: raw.images.backdrops || [], posters: raw.images.posters || [],
    logos: raw.images.logos || []}, raw.original_language, raw.poster_path);
  const summary: DiscoveryMeta = {
    title: raw.title || raw.name, tmdbId: raw.id, mediaType, originalLanguage: raw.original_language,
    year: date?.slice(0, 4), effectiveReleaseDate: date, popularity: raw.popularity,
    genreIds: raw.genres?.map((genre: Genre) => genre.id) || raw.genre_ids,
    overview: realOverview(raw.overview), voteAverage: raw.vote_average > 0 ? Number(raw.vote_average) : undefined,
    rating: raw.vote_average > 0 ? Number(raw.vote_average).toFixed(1) : undefined,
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
      id: c.id, name: c.name, character: c.character || '', profileUrl: c.profile_path ? 'https://image.tmdb.org/t/p/w185' + c.profile_path : undefined,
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
  const release = extractHeroRelease(type, raw);
  summary.director = (data.directors.length ? data.directors : data.creators).join(', ');
  summary.cast = data.cast.length ? data.cast : undefined;
  summary.genres = data.genres.map(genre => genre.name).filter(Boolean);
  summary.certification = release.certification;
  summary.runtimeMinutes = data.runtimeMinutes;
  if (type === 'tv' || Array.isArray(raw.release_dates?.results)) summary.ottReleaseDate = release.ottReleaseDate || null;
  summary.detailsFetchedAt = Date.now();
  summary.sparseDetails = incompleteTitle(summary);
  // Automatically revisit sparse responses sooner during background scans.
  summary.detailsRefreshAfter = Date.now() + (summary.sparseDetails ? 1 : 7) * 86400000;
  data.summary = summary;
  return data;
}

type Saved = {at: number; data: TitleDetails};
const memory = new Map<string, Saved>();
type DetailMode = 'background' | 'explicit' | 'reload';
const pending = new Map<string, Promise<TitleDetails | undefined>>();
const downloads = new Map<string, Promise<TitleDetails | undefined>>();
export function loadTitleDetails(type: Kind, id: number, apiKey: string, mode: DetailMode = 'background') {
  const key = 'onyx_title_detail_v1_' + type + '_' + id;
  const readKey = key + '/' + mode;
  const existing = pending.get(readKey);
  if (existing) return existing;
  const lookup = async () => {
    let saved = memory.get(key);
    if (!saved) {
      try { saved = JSON.parse(await AsyncStorage.getItem(key) || 'null') || undefined; } catch {}
    }
    if (!apiKey) return saved?.data;
    const cached = saved?.data;
    if (cached && mode !== 'reload' && !needsTitleDetails(cached.summary, mode === 'explicit')) {
      const completeCredits = (cached.directors?.length || cached.creators?.length) &&
        cached.cast?.length && castMembers(cached.cast).every(p => p.profileUrl);
      if (completeCredits || (mode === 'background' && cached.summary?.sparseDetails)) return cached;
    }

    // Share the HTTP request across modes, never a background cache hit with an explicit repair.
    const active = downloads.get(key);
    if (active) return active;
    const releases = type === 'movie' ? 'release_dates' : 'content_ratings';
    const url = `https://api.themoviedb.org/3/${type}/${id}?api_key=${encodeURIComponent(apiKey)}&append_to_response=credits,images,${releases},videos,recommendations&include_image_language=null,en,ta,hi,te,ml,kn&include_video_language=en,ta,ml,hi,te,kn,ja,ko,null`;
    const network = catalogJson(url).then(async raw => {
      if (raw?.id !== id) return cached;
      const data = normalizeDetails(raw, type);
      data.summary = mergeTitleMetadata(cached?.summary, data.summary);
      const fresh = {at: Date.now(), data};
      memory.set(key, fresh);
      await AsyncStorage.setItem(key, JSON.stringify(fresh)).catch(() => {});
      return data;
    }).catch(() => cached).finally(() => downloads.delete(key));
    downloads.set(key, network);
    return network;
  };
  const request = lookup().finally(() => pending.delete(readKey));
  pending.set(readKey, request);
  return request;
}

// Home scans and an explicit Details repair can finish in either order for the same edition.
const writes = new Map<string, Promise<void>>();
export function saveTitleMetadata(key: string, meta: DiscoveryMeta) {
  const write = (writes.get(key) || Promise.resolve()).then(async () => {
    let saved: DiscoveryMeta | undefined;
    try { saved = JSON.parse(await AsyncStorage.getItem(key) || 'null'); } catch {}
    await AsyncStorage.setItem(key, JSON.stringify(mergeTitleMetadata(saved, meta)));
  }).catch(() => {}).finally(() => { if (writes.get(key) === write) writes.delete(key); });
  writes.set(key, write);
  return write;
}

export async function resolveTitleMetadata(kind: Kind, apiKey: string, title: string, year: string, language: string,
  previous: DiscoveryMeta | undefined, mode: 'language' | 'explicit' | 'background' = 'background') {
  const languageOnly = mode === 'language';
  const cached = previous?.mediaType && previous.mediaType !== kind ? undefined : previous;
  let hit;
  let artId = titleArtwork.resolvedId(kind, title, year);
  if (!cached?.tmdbId && apiKey) {
    try {
      hit = kind === 'tv' ? await episodeMetadata.resolve({title, year, language}, apiKey)
        : await searchTmdbTitle(kind, apiKey, title, year, language);
    } catch (error) {
      if (!artId) throw error;
    }
    // Older artwork rows kept the successful search label but omitted its ID.
    if (!hit && !artId && cached?.title && cached.title !== title) {
      const target = artworkTarget(cached, kind === 'tv', title, year);
      if (titleArtwork.snapshot(target)?.detailBackdrops.length) {
        artId = titleArtwork.resolvedId(kind, cached.title, cached.year || year);
        if (!artId) hit = await searchTmdbTitle(kind, apiKey, cached.title, cached.year || year, language);
      }
    }
  } else if (apiKey && languageOnly && cached?.tmdbId && !cached.originalLanguage) {
    const raw = await catalogJson('https://api.themoviedb.org/3/' + kind + '/' + cached.tmdbId + '?api_key=' + encodeURIComponent(apiKey));
    if (raw?.id === cached.tmdbId) hit = raw;
  }
  const id = cached?.tmdbId || hit?.id || artId;
  if (!id) return;
  const detailMode = mode === 'explicit' && incompleteTitle(cached) ? 'reload' : mode === 'explicit' ? 'explicit' : 'background';
  let details = languageOnly ? undefined : await loadTitleDetails(kind, id, apiKey, detailMode);
  const summary = details?.summary;
  // Older movie searches could select an unrelated result on year and language alone.
  // Only replace a saved ID when a new search positively identifies the title.
  if (apiKey && !languageOnly && kind === 'movie' && cached?.tmdbId && (!cached.detailsRefreshAfter || mode === 'explicit') &&
    !selectBestTmdbMovieMatch([{id, title: summary?.title, release_date: summary?.effectiveReleaseDate}], title, year, language)) {
    const verified = await searchTmdbTitle(kind, apiKey, title, year, language).catch(() => null);
    if (verified && verified.id !== id) {
      hit = verified;
      details = await loadTitleDetails(kind, verified.id, apiKey, detailMode);
    }
  }
  const sameTitle = !hit || !cached?.tmdbId || cached.tmdbId === hit.id ? cached : undefined;
  const searchMeta = hit ? titleSummary(hit, kind) : undefined;
  const identity: DiscoveryMeta = {year: year || undefined, ...sameTitle, tmdbId: hit?.id || id, mediaType: kind};
  // Older canonical rows kept credits beside the summary. Recover them even on an offline open.
  const credits: DiscoveryMeta | undefined = details && {
    director: (details.directors?.length ? details.directors : details.creators)?.join(', '),
    cast: details.cast?.length ? castMembers(details.cast) : undefined,
    genres: details.genres?.map(g => g.name), runtimeMinutes: details.runtimeMinutes,
  };
  const meta = mergeTitleMetadata(mergeTitleMetadata(identity, searchMeta), mergeTitleMetadata(credits, details?.summary));
  return {meta, details};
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
