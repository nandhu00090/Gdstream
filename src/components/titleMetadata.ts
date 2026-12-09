import {metadataBackdrop} from './tmdbBackdrops';
import {isQualityOnlyTitle, metadataCacheKey, parseMediaFilename} from '../../mediaClassification';

export interface Person {id: number; name: string; character: string; profileUrl?: string; photo?: string}
type CastEntry = string | Partial<Person>;
export interface DiscoveryMeta {
  backdropCheckedAt?: number; detailsRefreshAfter?: number; detailsFetchedAt?: number; sparseDetails?: boolean; detailBackdrops?: string[];
  effectiveReleaseDate?: string; ottReleaseDate?: string | null; popularity?: number;
  tmdbId?: number; mediaType?: 'tv' | 'movie'; originalLanguage?: string; genreIds?: number[];
  title?: string; overview?: string; rating?: string; voteAverage?: number; year?: string; poster?: string; backdrop?: string;
  director?: string; cast?: string | CastEntry[]; runtimeMinutes?: number; genres?: string[]; certification?: string | null;
}

export function realOverview(value?: string) {
  const text = value?.trim();
  return text && !/^(?:[^•\n]{1,35}\s*•\s*)?starring\s*:/i.test(text) ? text : undefined;
}

export function castMembers(cast?: DiscoveryMeta['cast']): Person[] {
  const rows = typeof cast === 'string' ? cast.split(',') : cast || [];
  return rows.flatMap((row, i) => {
    const person = typeof row === 'string' ? {name: row} : row;
    const name = person?.name?.trim();
    return name ? [{id: person.id ?? -(i + 1), name, character: person.character || '',
      profileUrl: person.profileUrl || person.photo}] : [];
  });
}

export function titleRating(meta?: DiscoveryMeta) {
  const score = Number(meta?.rating) > 0 ? Number(meta?.rating) : Number(meta?.voteAverage);
  return Number.isFinite(score) && score > 0 ? score : 0;
}

export function incompleteTitle(meta?: DiscoveryMeta) {
  if (!meta?.tmdbId || !titleRating(meta) || !realOverview(meta.overview) || !meta.director?.trim()) return true;
  const cast = castMembers(meta.cast);
  return !cast.length || cast.some(p => !p.profileUrl);
}

export function needsTitleDetails(meta?: DiscoveryMeta, explicit = false) {
  if (!meta?.tmdbId || !(Number(meta.detailsRefreshAfter) > Date.now())) return true;
  // Background scans may reuse a recently checked, genuinely sparse TMDB response.
  // A user opening Details or refreshing Home can always retry the missing fields.
  return incompleteTitle(meta) && (explicit || !meta.sparseDetails || !meta.detailsFetchedAt);
}

const empty: DiscoveryMeta = {};

export function mergeTitleMetadata(previous: DiscoveryMeta | undefined, incoming: DiscoveryMeta | undefined): DiscoveryMeta {
  if (!previous || previous === incoming) return incoming || empty;
  if (!incoming) return previous;
  const preferPrevious = (previous.detailsFetchedAt || 0) > (incoming.detailsFetchedAt || 0) || (!!previous.tmdbId && !incoming.tmdbId);
  const [base, best] = preferPrevious ? [incoming, previous] : [previous, incoming];
  if ((base.tmdbId && best.tmdbId && base.tmdbId !== best.tmdbId) ||
      (base.mediaType && best.mediaType && base.mediaType !== best.mediaType)) return best;
  const score = titleRating(best) || titleRating(base);
  let cast = best.cast || base.cast;
  if (base.cast && best.cast) {
    const old = castMembers(base.cast);
    const next = castMembers(best.cast);
    if (old.some(person => person.profileUrl)) {
      cast = next.some(person => person.profileUrl) ? next.map(person => person.profileUrl ? person :
        {...person, profileUrl: old.find(p => (person.id > 0 && p.id === person.id) || p.name === person.name)?.profileUrl}) : base.cast;
    }
  }
  // Credits and worldwide artwork refresh independently. An older Details summary may arrive last.
  const art = (base.backdropCheckedAt || 0) > (best.backdropCheckedAt || 0) ? base : best;
  const otherArt = art === base ? best : base;
  return {...base, ...best, backdropCheckedAt: art.backdropCheckedAt,
    backdrop: metadataBackdrop(art) || metadataBackdrop(otherArt) || art.backdrop || otherArt.backdrop, cast, director: best.director || base.director,
    runtimeMinutes: best.runtimeMinutes || base.runtimeMinutes, genres: best.genres?.length ? best.genres : base.genres,
    overview: realOverview(best.overview) || realOverview(base.overview), rating: score ? score.toFixed(1) : undefined, voteAverage: score || undefined,
    detailBackdrops: art.detailBackdrops?.length ? art.detailBackdrops : otherArt.detailBackdrops};
}

export function titleMeta(file: any, map: Record<string, DiscoveryMeta>): DiscoveryMeta {
  let meta: DiscoveryMeta | undefined = file?.metadata;
  if (file?.tmdbId && !meta?.tmdbId) meta = {...meta, tmdbId: file.tmdbId};
  const names = [...(file?._versions || []).map((v: any) => v.name), file?.name]
    .filter(name => name && (!file?._folderName || !isQualityOnlyTitle(parseMediaFilename(name).cleanTitle)));
  const aliases = [file?.outerName, ...names, file?._folderName];
  for (const name of new Set(aliases)) {
    if (name && map[name]) meta = mergeTitleMetadata(meta, map[name]);
  }
  return meta || empty;
}

// Quality-only filenames such as "1080p.mkv" belong to their movie folder.
export function editionCacheKeys(files: any[]) {
  const keys = new Map<string, string>();
  for (const file of files) {
    if (!file?.name) continue;
    const info = parseMediaFilename(file.name);
    if (!file._folderName || !isQualityOnlyTitle(info.cleanTitle)) keys.set(file.name, metadataCacheKey(info));
    if (file._folderName) {
      const folder = parseMediaFilename(file._folderName);
      folder.year ||= file._folderYear || '';
      folder.langCode ||= file._folderLangCode || '';
      keys.set(file._folderName, metadataCacheKey(folder));
    }
  }
  return keys;
}

export function mergeCatalogMetadata(map: Record<string, DiscoveryMeta>, changes: Record<string, DiscoveryMeta>) {
  const result = {...map};
  for (const [name, meta] of Object.entries(changes)) result[name] = mergeTitleMetadata(map[name], meta);
  return result;
}
