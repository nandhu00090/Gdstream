import AsyncStorage from '@react-native-async-storage/async-storage';
import {catalogJson} from '../../catalogRequests';
import {currentTitle, type StudioEntry} from './studioCatalog';
import {isVideoFileItem, parseMediaFilename} from '../../mediaClassification';

export interface DiscoveryMeta {
  effectiveReleaseDate?: string; popularity?: number;
  tmdbId?: number; mediaType?: 'tv' | 'movie'; originalLanguage?: string; genreIds?: number[];
  title?: string; overview?: string; rating?: string; year?: string; poster?: string; backdrop?: string; cast?: string;
}
export interface Person {id: number; name: string; character: string; photo?: string}
interface Genre {id: number; name: string}
export interface TitleDetails {
  cast: Person[]; directors: string[]; creators: string[]; genres: Genre[]; released?: string;
  language?: string; languageName?: string; recommendations: string[];
  videos: {key: string; site: string; type: string; iso_639_1?: string; name?: string; official?: boolean}[];
}

function normalizeDetails(raw: any, type: 'tv' | 'movie'): TitleDetails {
  const names = (rows: any[]): string[] => [...new Set<string>(rows.map(r => r.name).filter(Boolean))];
  return {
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
    if (saved?.data && Date.now() - saved.at < 7 * 86400000) {
      memory.set(key, saved);
      return saved.data;
    }
    if (!apiKey) return saved?.data;
    try {
      const raw = await catalogJson(`https://api.themoviedb.org/3/${type}/${id}?api_key=${encodeURIComponent(apiKey)}&append_to_response=credits,recommendations,videos&include_video_language=en,ta,ml,hi,te,kn,ja,ko,null`);
      if (raw?.id !== id) return saved?.data;
      const data = normalizeDetails(raw, type);
      const fresh = {at: Date.now(), data};
      memory.set(key, fresh);
      void AsyncStorage.setItem(key, JSON.stringify(fresh)).catch(() => {});
      return data;
    } catch { return saved?.data; }
  };
  const request = lookup().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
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
