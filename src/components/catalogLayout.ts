import {encodeLibraryName} from '../../archivePlayback';

export type CatalogViewMode = 'grid2' | 'grid3' | 'list';

export function restoreCatalogView(value: string | null): CatalogViewMode {
  return value === 'grid3' || value === 'list' ? value : 'grid2';
}

export function nextCatalogView(mode: CatalogViewMode): CatalogViewMode {
  switch (mode) {
    case 'grid2': return 'grid3';
    case 'grid3': return 'list';
    case 'list': return 'grid2';
  }
}

export function catalogColumns(mode: CatalogViewMode, width: number, height: number, isTV: boolean) {
  if (mode === 'list') return 1;
  const wide = isTV || (width >= 640 && width > height);
  return mode === 'grid2' ? (wide ? 4 : 2) : (wide ? 5 : 3);
}

// Grouped movie folders keep their directory identity when their best edition changes.
// Legacy listings without Drive IDs are identified by their source filesystem path.
export function catalogItemKey(item: any): string {
  if (item._folderId != null) return 'id:' + item._folderId;
  if (item._folderPath) return 'path:' + item._folderPath.replace(/\/$/, '');
  if (item.isZipEntry) return JSON.stringify([item.outerPath || item.outerName, item.archiveEntryPath || item.innerName || item.name]);
  if (item.id != null) return 'id:' + item.id;
  return 'path:' + (item._parentPath || '/0:/') + encodeLibraryName(item.name);
}

// A scroll anchor can still show the cached row while Drive supplies IDs or TMDB
// combines editions. Match its source, even when the group's primary file changed.
export function resolveCatalogCard(rendered: any, current: readonly any[], parent: string) {
  const sources = [rendered, ...(rendered._versions || [])];
  const keys = new Set(sources.map(catalogItemKey));
  const byKey = (file: any) => keys.has(catalogItemKey(file));
  const exact = current.find(file => byKey(file) || file._versions?.some(byKey));
  if (exact) return exact;

  const sourcePath = (file: any) => file.isZipEntry ? catalogItemKey(file)
    : file._folderPath?.replace(/\/$/, '') || (file._parentPath || parent) + encodeLibraryName(file.name);
  const paths = new Set(sources.map(sourcePath));
  const byPath = (file: any) => paths.has(sourcePath(file));
  return current.find(file => byPath(file) || file._versions?.some(byPath)) ?? rendered;
}

type Identity = {tmdbId?: number; mediaType?: 'movie' | 'tv'};
export function catalogIdentities(metadata: Record<string, Identity>, previous: Record<string, Identity>) {
  const next: Record<string, Identity> = {};
  let count = 0;
  let changed = false;
  for (const name of Object.keys(metadata)) {
    const {tmdbId, mediaType} = metadata[name];
    if (!tmdbId) continue;
    count++;
    next[name] = {tmdbId, mediaType};
    if (previous[name]?.tmdbId !== tmdbId || previous[name]?.mediaType !== mediaType) changed = true;
  }
  return changed || count !== Object.keys(previous).length ? next : previous;
}

export const catalogWindow = {
  initialNumToRender: 8, maxToRenderPerBatch: 6, windowSize: 5,
  updateCellsBatchingPeriod: 50, removeClippedSubviews: true, strictMode: true,
} as const;

export function catalogRowMetrics(width: number, columns: number, fontScale: number) {
  const scale = Math.max(1, fontScale || 1);
  const footer = 9 + Math.ceil(50 * scale);
  const listHeight = Math.max(90, footer + 30);
  const artWidth = Math.max(0, width - 20) * (1 / columns - 0.024);
  const row = columns === 1 ? listHeight + 10 : artWidth * 1.5 + footer + 15;
  const episodeRow = columns === 1 ? row : artWidth * 9 / 16 + footer + 15;
  return {footer, listHeight, artWidth, row, episodeRow};
}
