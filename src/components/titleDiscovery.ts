import type {CatalogTitleCache} from './catalogHydration';
import {TMDB_API} from '../../tmdbEndpoints';
import {displayArtwork} from './imageSizing';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {catalogJson} from '../../catalogRequests';
import {artworkLanguages, artworkTarget, selectArtwork, titleArtwork, type TitleArtwork} from './tmdbArtwork';
import {episodeMetadata} from './episodeMetadata';
import {writeDebugLog} from '../utils/debugMode';
import {matchesSeason, searchTmdbTitle, tmdbFailureCode} from './tmdbSearch';
import {currentTitle, type StudioEntry} from './studioCatalog';
import {isVideoFileItem, parseMediaFilename, selectBestTmdbMovieMatch, selectBestTmdbTvMatch, validTmdbId} from '../../mediaClassification';

import {extractHeroRelease} from './heroReleases';
import {castMembers, incompleteTitle, mergeTitleMetadata, needsTitleDetails, realOverview, titleMeta, type DiscoveryMeta, type Person} from './titleMetadata';
export {titleMeta, realOverview, needsTitleDetails, type DiscoveryMeta} from './titleMetadata';

interface Genre {id: number; name: string}
export interface TitleDetails {
  // Preserve the offline copy while re-resolving a retired TMDB ID.
  staleId?: boolean;
  summary?: DiscoveryMeta; runtimeMinutes?: number;
  cast: Person[]; directors: string[]; creators: string[]; genres: Genre[]; released?: string;
  language?: string; languageName?: string; recommendations: string[];
  videos: {key: string; site: string; type: string; iso_639_1?: string; name?: string; official?: boolean}[];
}

type Kind = 'movie' | 'tv';

function appendedArtwork(raw: any): TitleArtwork | undefined {
  return raw.images && selectArtwork({backdrops: raw.images.backdrops || [], posters: raw.images.posters || [],
    logos: raw.images.logos || []}, raw.original_language, raw.poster_path, raw.backdrop_path);
}

function titleSummary(raw: any, mediaType: Kind, art?: TitleArtwork): DiscoveryMeta {
  const date = raw.release_date || raw.first_air_date;
  const summary: DiscoveryMeta = {
    title: raw.title || raw.name, tmdbId: raw.id, mediaType, originalLanguage: raw.original_language,
    year: date?.slice(0, 4), effectiveReleaseDate: date, popularity: raw.popularity,
    genreIds: raw.genres?.map((genre: Genre) => genre.id) || raw.genre_ids,
    overview: realOverview(raw.overview), voteAverage: raw.vote_average > 0 ? Number(raw.vote_average) : undefined,
    rating: raw.vote_average > 0 ? Number(raw.vote_average).toFixed(1) : undefined,
    poster: art?.posterUrl || displayArtwork(raw.poster_path, 'poster'), backdrop: art?.detailBackdrops.length ? art.heroBackdropUrl || undefined : displayArtwork(raw.backdrop_path, 'hero'),
    detailBackdrops: art?.detailBackdrops.length ? art.detailBackdrops : undefined,
  };
  // Partial responses must preserve usable search and offline fields during repair.
  return Object.fromEntries(Object.entries(summary).filter(([, value]) => value != null));
}

function normalizeDetails(raw: any, type: Kind, art?: TitleArtwork): TitleDetails {
  const names = (rows: any[]): string[] => [...new Set<string>(rows.map(r => r.name).filter(Boolean))];
  const data: TitleDetails = {
    runtimeMinutes: raw.runtime || raw.episode_run_time?.[0] || raw.last_episode_to_air?.runtime || undefined,
    cast: (raw.credits?.cast || []).filter((c: any) => c.id && c.name)
      .sort((a: any, b: any) => (a.order ?? Infinity) - (b.order ?? Infinity)).slice(0, 12).map((c: any) => ({
      id: c.id, name: c.name, character: c.character || '', profileUrl: displayArtwork(c.profile_path, 'avatar'),
    })),
    videos: (raw.videos?.results || []).filter((v: any) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser')),
    creators: names(raw.created_by || []),
    directors: names((raw.credits?.crew || []).filter((c: any) => c.job === 'Director')),
    genres: raw.genres || [], released: raw.release_date || raw.first_air_date,
    language: raw.original_language,
    languageName: raw.spoken_languages?.find((l: any) => l.iso_639_1 === raw.original_language)?.english_name,
    recommendations: (raw.recommendations?.results || []).map((r: any) => (r.media_type || type) + ':' + r.id),
  };
  const summary = titleSummary(raw, type, art);
  const release = extractHeroRelease(type, raw);
  summary.director = (data.directors.length ? data.directors : data.creators).join(', ');
  summary.cast = data.cast.length ? data.cast : undefined;
  summary.genres = data.genres.map(genre => genre.name).filter(Boolean);
  summary.certification = release.certification;
  summary.runtimeMinutes = data.runtimeMinutes;
  if (type === 'tv') summary.seasonDates = release.seasonDates;
  else if (Array.isArray(raw.release_dates?.results)) summary.ottReleaseDate = release.ottReleaseDate || null;
  summary.detailsFetchedAt = Date.now();
  summary.creditsChecked = true;
  summary.sparseDetails = incompleteTitle(summary);
  // Automatically revisit sparse responses sooner during background scans.
  summary.detailsRefreshAfter = Date.now() + (summary.sparseDetails ? 1 : 7) * 86400000;
  data.summary = summary;
  return data;
}

// Preserve the failure signal even when the catalog ID has no canonical detail row.
function staleDetails(cached?: TitleDetails): TitleDetails {
  return {cast: [], directors: [], creators: [], genres: [], recommendations: [], videos: [], ...cached, staleId: true};
}

type Saved = {at: number; data: TitleDetails};
const memory = new Map<string, Saved>();
// Only read already-hydrated records during render. Disk/network repair stays
// in loadTitleDetails and may update the screen after launch.
export function cachedTitleDetails(meta: DiscoveryMeta) {
  if (!meta.mediaType || !meta.tmdbId) return;
  return memory.get('onyx_title_detail_v1_' + meta.mediaType + '_' + meta.tmdbId)?.data;
}

type DetailMode = 'background' | 'explicit' | 'reload';
const pending = new Map<string, Promise<TitleDetails | undefined>>();
const downloads = new Map<string, Promise<TitleDetails | undefined>>();
export async function repairDetailsBackdrop(meta: DiscoveryMeta, cache: CatalogTitleCache) {
  if (!meta.tmdbId || !meta.mediaType) return;
  const key = 'onyx_title_detail_v1_' + meta.mediaType + '_' + meta.tmdbId;
  let saved = memory.get(key);
  if (!saved && cache.mayHave(key)) {
    try { saved = JSON.parse(await AsyncStorage.getItem(key) || 'null'); } catch {}
    saved = memory.get(key) || saved;
  }
  if (!saved?.data || (saved.data.summary?.backdropCheckedAt ?? 0) > (meta.backdropCheckedAt ?? 0)) return;
  const summary = {...saved.data.summary, backdrop: meta.backdrop, detailBackdrops: meta.detailBackdrops, backdropCheckedAt: meta.backdropCheckedAt};
  const updated = {...saved, data: {...saved.data, summary}};
  memory.set(key, updated);
  cache.stage(key, updated);
}

export function loadTitleDetails(type: Kind, id: number, metadataEnabled: boolean, mode: DetailMode = 'background', cache?: CatalogTitleCache, original?: string) {
  const key = 'onyx_title_detail_v1_' + type + '_' + id;
  const readKey = key + '/' + mode;
  const existing = pending.get(readKey);
  if (existing) return existing;
  const lookup = async () => {
    let saved = memory.get(key);
    if (!saved && (!cache || cache.mayHave(key))) {
      try { saved = JSON.parse(await AsyncStorage.getItem(key) || 'null') || undefined; } catch {}
    }
    saved = memory.get(key) || saved;
    if (saved?.data) memory.set(key, saved);
    if (!metadataEnabled) return saved?.data;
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
    const url = `${TMDB_API}/${type}/${id}?append_to_response=credits,images,${releases},videos,recommendations&include_image_language=${artworkLanguages(original || cached?.summary?.originalLanguage).join(',')}&include_video_language=en,ta,ml,hi,te,kn,ja,ko,null`;
    const request = mode === 'reload' ? catalogJson(url, 'reload') : catalogJson(url);
    const network = request.then(async raw => {
      if (raw?.id !== id || (raw.media_type && raw.media_type !== type)) {
        writeDebugLog('TMDB_DETAILS_REPAIR', 'kind=' + type + ' error=ID_MISMATCH');
        return staleDetails(cached);
      }
      const art = appendedArtwork(raw);
      const data = normalizeDetails(raw, type, art);
      if (art) await titleArtwork.rememberDetails(type, id, art);
      const backdrop = titleArtwork.repairedBackdrop(type, id);
      if (backdrop) data.summary = {...data.summary, ...backdrop};
      data.summary = mergeTitleMetadata(memory.get(key)?.data.summary || cached?.summary, data.summary);
      const fresh = {at: Date.now(), data};
      memory.set(key, fresh);
      if (cache) cache.stage(key, fresh);
      else await AsyncStorage.setItem(key, JSON.stringify(fresh)).catch(() => {});
      return data;
    }).catch(error => {
      const code = tmdbFailureCode(error);
      writeDebugLog('TMDB_DETAILS_REPAIR', 'kind=' + type + ' error=' + code);
      return code === 'HTTP_404' ? staleDetails(cached) : cached;
    }).finally(() => downloads.delete(key));
    downloads.set(key, network);
    return network;
  };
  const request = lookup().finally(() => pending.delete(readKey));
  pending.set(readKey, request);
  return request;
}

export async function resolveTitleMetadata(kind: Kind, metadataEnabled: boolean, title: string, year: string, language: string,
  previous: DiscoveryMeta | undefined, mode: 'language' | 'explicit' | 'background' | 'retired' = 'background',
  cache?: CatalogTitleCache, onMatch?: (meta: DiscoveryMeta) => void) {
  const languageOnly = mode === 'language';
  const cached = previous?.mediaType && previous.mediaType !== kind ? undefined :
    previous?.tmdbId && !validTmdbId(previous.tmdbId) ? {...previous, tmdbId: undefined} : previous;
  const cast = castMembers(cached?.cast).map(person => person.name);
  const search = (excludeId?: number) => {
    const reload = excludeId ? 'reload' : undefined;
    const hints = {excludeId, cast};
    return kind === 'tv' ? episodeMetadata.resolve({title, year, language}, true, reload, hints)
      : searchTmdbTitle(kind, true, title, year, language, reload, hints);
  };
  let hit;
  let retired = mode === 'retired';
  let artId = titleArtwork.resolvedId(kind, title, year);
  if (!cached?.tmdbId && metadataEnabled) {
    try {
      hit = await search();
    } catch (error) {
      if (!artId) throw error;
    }
    // Older artwork rows kept the successful search label but omitted its ID.
    if (!hit && !artId && cached?.title && cached.title !== title) {
      const target = artworkTarget(cached, kind === 'tv', title, year);
      if (titleArtwork.snapshot(target)?.detailBackdrops.length) {
        artId = titleArtwork.resolvedId(kind, cached.title, cached.year || year);
        if (!artId) hit = await searchTmdbTitle(kind, metadataEnabled, cached.title, cached.year || year, language);
      }
    }
  } else if (metadataEnabled && languageOnly && cached?.tmdbId && !cached.originalLanguage) {
    try {
      const raw = await catalogJson(TMDB_API + '/' + kind + '/' + cached.tmdbId);
      if (raw?.id === cached.tmdbId && (!raw.media_type || raw.media_type === kind)) hit = raw;
    } catch (error) {
      if (tmdbFailureCode(error) !== 'HTTP_404') throw error;
      retired = true;
    }
  }
  const id = cached?.tmdbId || hit?.id || artId;
  if (!validTmdbId(id)) return;
  let searchMeta = hit ? titleSummary(hit, kind) : undefined;
  if (searchMeta?.poster || searchMeta?.backdrop) onMatch?.(mergeTitleMetadata(cached, searchMeta));
  const detailMode = mode === 'explicit' && incompleteTitle(cached) ? 'reload' : mode === 'explicit' ? 'explicit' : 'background';
  let details = retired ? staleDetails() : languageOnly ? undefined
    : await loadTitleDetails(kind, id, metadataEnabled, detailMode, cache, hit?.original_language || cached?.originalLanguage);
  const summary = details?.summary;
  // A search or an artwork alias can itself point to a retired ID. Retry
  // once, excluding that ID even when it still tops the search results.
  const checkTitle = cached?.tmdbId && summary?.title && (mode === 'explicit' || needsTitleDetails(cached));
  const candidate = {id, title: summary?.title, release_date: summary?.effectiveReleaseDate};
  const mismatch = checkTitle && !(kind === 'movie' ? selectBestTmdbMovieMatch([candidate], title, year, language)
    : matchesSeason(title, summary?.seasonDates) || selectBestTmdbTvMatch([candidate], title, year, !!year, language));
  if (metadataEnabled && (details?.staleId || mismatch)) {
    const verified = await search(id).catch(() => null);
    if (verified && verified.id !== id) {
      const fresh = await loadTitleDetails(kind, verified.id, true, 'reload', cache, verified.original_language);
      if (fresh?.summary && !fresh.staleId) {
        hit = verified;
        searchMeta = titleSummary(verified, kind);
        details = fresh;
      }
    }
    if (details?.staleId) {
      // Keep usable offline fields but never publish a known-dead identity as a new match.
      return cached ? {meta: {...cached, tmdbId: undefined}, details} : undefined;
    }
  }
  const sameTitle = !hit || !cached?.tmdbId || cached.tmdbId === hit.id ? cached : undefined;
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
    const candidate = titleMeta(entry.item, map, entry.series);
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
