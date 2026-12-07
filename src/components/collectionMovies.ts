import {historyKey} from '../../continueWatching';
import {highestResolutionLabel, isQualityOnlyTitle, mediaInfoKey, parseMediaFilename} from '../../mediaClassification';
import type {WatchEntry} from '../auth/cloudSync';
import {catalogItemKey} from './catalogLayout';
import {displayArtwork} from './imageSizing';
import {artworkTarget, titleArtwork} from './tmdbArtwork';
import {titleMeta, titleRating, type DiscoveryMeta} from './titleMetadata';

export interface CollectionMovie {
  id: string; file: any; title: string; year: string; poster?: string; backdrop?: string;
  resumeEdition?: any; historyRow?: WatchEntry; quality: string; dv: boolean; rating: number; progress: number; updatedAt: number;
}
type Progress = Pick<CollectionMovie, 'progress' | 'updatedAt' | 'historyRow'>;

export function collectionProgressLookup(history: WatchEntry[], times: Record<string, number>, durations: Record<string, number>) {
  const records = new Map(history.map(row => [row.mediaKey, row]));
  const knownNames = new Set(history.map(row => row.fileName));
  const archives = new Map<string, WatchEntry>();
  for (const row of history) {
    if (row.deleted || (row.mediaType !== 'zip' && row.mediaType !== 'rar')) continue;
    const outerKey = JSON.stringify([row.filePath, '']);
    if ((archives.get(outerKey)?.updatedAt ?? -1) < row.updatedAt) archives.set(outerKey, row);
  }
  return (file: any): Progress => {
    const key = historyKey(file, file._parentPath || '/0:/');
    let row = key ? records.get(key) : undefined;
    if (!row && key && /\.(rar|zip)$/i.test(file.name)) row = archives.get(key);
    if (row) return {progress: row.deleted ? 0 : row.progressPct || (row.positionMs > 0 ? 1 : 0), updatedAt: row.updatedAt, historyRow: row};
    const seconds = knownNames.has(file.name) ? 0 : times[file.name] || 0;
    if (seconds <= 3) return {progress: 0, updatedAt: 0};
    const duration = durations[file.name];
    return {progress: duration > 0 ? Math.min(100, seconds * 100 / duration) : 1, updatedAt: 0};
  };
}

export function collectionMovies(files: any[], metadata: Record<string, DiscoveryMeta>, probes: Record<string, any>,
  progressFor: (file: any) => Progress): CollectionMovie[] {
  return files.map(file => {
    const info = parseMediaFilename(file.name);
    const meta = titleMeta(file, metadata);
    const editions: any[] = file._versions?.length ? file._versions : [file];
    const progress = editions.map(edition => ({...progressFor(edition), resumeEdition: edition})).sort((a, b) =>
      Number(b.progress > 0) - Number(a.progress > 0) || b.updatedAt - a.updatedAt || b.progress - a.progress)[0];
    const art = titleArtwork.snapshot(artworkTarget(meta, false, info.searchTitle, info.year));
    return {id: catalogItemKey(file), file, title: meta.title || (file._folderName && isQualityOnlyTitle(info.cleanTitle)
      ? parseMediaFilename(file._folderName, true).cleanTitle : info.cleanTitle),
      year: meta.year || info.year || file._folderYear || '', poster: displayArtwork(art?.posterUrl || meta.poster || file.posterUrl, 'poster'),
      backdrop: art?.heroBackdropUrl || meta.backdrop || file.backdropUrl, quality: highestResolutionLabel(file, probes),
      dv: editions.some(v => (v.mediaInfo || probes[mediaInfoKey(v)])?.hasDV ?? parseMediaFilename(v.name).hasDV),
      rating: titleRating(meta), ...progress};
  }).sort((a, b) => (Number(a.year) || Infinity) - (Number(b.year) || Infinity) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

export function collectionAction(movies: CollectionMovie[]) {
  if (!movies.length) return undefined;
  const inProgress = movies.filter(m => m.progress > 0 && m.progress < 95).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (inProgress) return {movie: inProgress, label: 'Continue • ' + inProgress.title};
  const next = movies.findIndex(m => m.progress < 95);
  if (next > 0) return {movie: movies[next], label: 'Play Next • Part ' + (next + 1)};
  return {movie: movies[0], label: 'Start Collection • Part 1'};
}

// Keep a single descriptive card for each folder, with artwork only from owned movies.
export function collectionPosters(files: any[], metadata: Record<string, DiscoveryMeta>) {
  const posters = new Set<string>();
  for (const file of files) {
    const meta = titleMeta(file, metadata);
    const art = titleArtwork.snapshot(artworkTarget(meta, false, parseMediaFilename(file.name).searchTitle, meta.year));
    const uri = displayArtwork(art?.posterUrl || meta.poster || file.posterUrl, 'poster');
    if (uri) posters.add(uri);
    if (posters.size === 4) break;
  }
  return [...posters];
}
