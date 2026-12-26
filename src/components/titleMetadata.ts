import {displayArtwork} from './imageSizing';
import {distinctBackdrop, metadataBackdrop} from './tmdbBackdrops';
import {validTmdbId, isQualityOnlyTitle, metadataCacheKey, parseMediaFilename} from '../../mediaClassification';

export interface Person {id: number; name: string; character: string; profileUrl?: string; photo?: string}
type CastEntry = string | (Partial<Person> & {profile_path?: string | null});
export interface SeasonDate {number: number; name: string; day: string}
export interface DiscoveryMeta {
  seasonDates?: SeasonDate[];
  creditsChecked?: boolean; backdropCheckedAt?: number; detailsRefreshAfter?: number; detailsFetchedAt?: number; sparseDetails?: boolean; detailBackdrops?: string[];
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
      profileUrl: person.profileUrl || person.photo || displayArtwork(person.profile_path, 'avatar')}] : [];
  });
}

export function titleRating(meta?: DiscoveryMeta) {
  const score = Number(meta?.rating) > 0 ? Number(meta?.rating) : Number(meta?.voteAverage);
  return Number.isFinite(score) && score > 0 ? score : 0;
}

export function incompleteTitle(meta?: DiscoveryMeta, checkBackdrop = true) {
  if (!validTmdbId(meta?.tmdbId) || (checkBackdrop && !metadataBackdrop(meta)) || !titleRating(meta) || !realOverview(meta.overview) || !meta.director?.trim()) return true;
  const cast = castMembers(meta.cast);
  return !cast.length || cast.some(p => !p.profileUrl);
}

export function needsTitleDetails(meta?: DiscoveryMeta, explicit = false) {
  if (!validTmdbId(meta?.tmdbId) || !(Number(meta.detailsRefreshAfter) > Date.now())) return true;
  // Older sparse rows may be IMDb initials or incomplete TMDB lookups. Recheck
  // them once on upgrade, then retain the short TTL for genuinely sparse credits.
  const incomplete = incompleteTitle(meta);
  if (!meta.creditsChecked && meta.poster && incomplete) return true;
  // Background scans may reuse a recently checked, genuinely sparse TMDB response.
  // A user opening Details or refreshing Home can always retry the missing fields.
  return incomplete && (explicit || !meta.sparseDetails || !meta.detailsFetchedAt);
}

// Prefer billed credits to a suggestion's names, even when the suggestion arrives last.
export function mergeCast(previous: DiscoveryMeta['cast'], incoming: DiscoveryMeta['cast']) {
  if (!previous || previous === incoming) return incoming;
  if (!incoming) return previous;
  const old = castMembers(previous), next = castMembers(incoming);
  const billed = (people: Person[]) => people.some(p => p.id > 0 || p.profileUrl || p.character);
  const useOld = billed(old) !== billed(next) ? billed(old) : old.length > next.length;
  const [primary, other] = useOld ? [old, next] : [next, old];
  return primary.map(person => {
    if (person.profileUrl) return person;
    const match = other.find(p => person.id > 0 && p.id > 0 ? p.id === person.id : p.name === person.name);
    return match?.profileUrl ? {...person, profileUrl: match.profileUrl} : person;
  });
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
  const cast = mergeCast(base.cast, best.cast);
  // Credits and worldwide artwork refresh independently. An older Details summary may arrive last.
  const art = (base.backdropCheckedAt || 0) > (best.backdropCheckedAt || 0) ? base : best;
  const otherArt = art === base ? best : base;
  const distinct = (path?: string) => distinctBackdrop(path, base.poster, best.poster);
  const stills = art.detailBackdrops?.filter(distinct);
  return {...base, ...best, poster: best.poster || base.poster, backdropCheckedAt: art.backdropCheckedAt,
    backdrop: distinct(metadataBackdrop(art)) || distinct(metadataBackdrop(otherArt)), cast, director: best.director || base.director,
    runtimeMinutes: best.runtimeMinutes || base.runtimeMinutes, genres: best.genres?.length ? best.genres : base.genres,
    overview: realOverview(best.overview) || realOverview(base.overview), rating: score ? score.toFixed(1) : undefined, voteAverage: score || undefined,
    detailBackdrops: stills?.length ? stills : otherArt.detailBackdrops?.filter(distinct)};
}

export function titleMeta(file: any, map: Record<string, DiscoveryMeta>, series = false): DiscoveryMeta {
  let meta: DiscoveryMeta | undefined = file?.metadata;
  if (series && meta?.mediaType === 'movie') meta = undefined;
  else if (file?.tmdbId && !meta?.tmdbId) meta = {...meta, tmdbId: file.tmdbId};
  const names = [...(file?._versions || []).map((v: any) => v.name), file?.name]
    .filter(name => name && (!file?._folderName || !isQualityOnlyTitle(parseMediaFilename(name).cleanTitle)));
  const aliases = [file?.outerName, ...names, file?._folderName];
  for (const name of new Set(aliases)) {
    if (name && map[name] && !(series && map[name].mediaType === 'movie')) meta = mergeTitleMetadata(meta, map[name]);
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
  for (const [name, meta] of Object.entries(changes)) {
    const old = map[name];
    result[name] = meta.mediaType === 'tv' && meta.tmdbId && old?.mediaType === 'movie'
      ? meta : mergeTitleMetadata(old, meta);
  }
  return result;
}
