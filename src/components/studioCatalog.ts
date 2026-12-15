import {encodeLibraryName} from '../../archivePlayback';
import {catalogTmdbId, classifyFolderContents, processCatalogItems, prepareCatalogItems, hasEpisodeMarker, seasonNumbersInName, extractSeasonNumberFromFolder, isSeriesContainerItem, isVideoFileItem, parseMediaFilename, type FolderClassification} from '../../mediaClassification';

function epoch(value: unknown) {
  if (typeof value === 'number' || typeof value === 'string' && /^\d{10,13}$/.test(value)) {
    const n = Number(value);
    return Number.isFinite(n) ? (n < 1e11 ? n * 1000 : n) : 0;
  }
  return typeof value === 'string' && value.length > 4 ? Date.parse(value) || 0 : 0;
}

export function uploadTime(file: any): number {
  return Math.max(epoch(file?.createdTime), epoch(file?.modifiedTime)) ||
    Math.max(epoch(file?.uploadedAt), epoch(file?.date));
}

export async function indexSeries(rows: any[], path: string, read: (path: string) => Promise<any[]>, cancelled: () => boolean) {
  const episodes: any[] = [];
  let latestUpload = 0;
  const visited = new Set<string>();
  async function walk(files: any[], parent: string, season: number) {
    for (const file of files) {
      if (cancelled()) return;
      if (file.mimeType?.includes('folder')) {
        if (/^(extras?|subs?|subtitles?|artwork|samples?|trailers?)$/i.test(file.name)) continue;
        const child = parent + encodeLibraryName(file.name) + '/';
        const key = String(file.id || child);
        if (visited.has(key)) continue;
        visited.add(key);
        latestUpload = Math.max(latestUpload, uploadTime(file));
        await walk(await read(child), child, extractSeasonNumberFromFolder(file.name) ?? season);
      } else if (isVideoFileItem(file) || /\.(zip|rar)$/i.test(file.name)) {
        if (/\b(sample|trailer)\b/i.test(file.name)) continue;
        latestUpload = Math.max(latestUpload, uploadTime(file));
        episodes.push({...file, _parentPath: parent, _seriesSeason: season});
      }
    }
  }
  await walk(rows, path, 0);
  return {latestUpload, episodes};
}

// Collections can contain both loose movies and complete series folders.
export async function indexCatalogFolder(info: FolderClassification, rows: any[],
  read: (path: string) => Promise<any[]>, cancelled: () => boolean, visited = new Set<string>()): Promise<FolderClassification> {
  if (info.kind === 'series') return {...info, ...await indexSeries(rows, info.folderPath, read, cancelled)};
  if (info.kind === 'movie') return info;

  const children: Record<string, FolderClassification> = {};
  const parent = info.folderPath;
  const getFolderPath = (file: any) => parent + encodeLibraryName(file.name) + '/';
  for (const file of rows) {
    if (cancelled()) break;
    if (!file.mimeType?.includes('folder') || /^(extras?|subs?|subtitles?|artwork|samples?|trailers?)$/i.test(file.name)) continue;
    const path = getFolderPath(file);
    const identity = String(file.id || path);
    if (visited.has(identity)) continue;
    visited.add(identity);
    const files = await read(path);
    children[path] = await indexCatalogFolder(classifyFolderContents(file.name, files, path, !!file.metadata?.tmdbId && file.metadata.mediaType === 'tv'), files, read, cancelled, visited);
  }
  const entries = processCatalogItems({rawList: rows.map(file => ({...file, _parentPath: file._parentPath || parent})), isEpFolder: false, activeCategory: 'all',
    searchQuery: '', sortBy: 'newest', folderClassifications: children, getFolderPath});
  const catalogItems = entries.flatMap(file => {
    if (!file.mimeType?.includes('folder')) return [{...file, _parentPath: file._parentPath || parent}];
    const child = children[getFolderPath(file)];
    return child?.catalogItems || (child?.kind === 'series' ? [{...file, _parentPath: parent, _studioInfo: child}] : []);
  });
  // Promote a folder of per-film edition directories only after all children are
  // identified. A mixed library must retain navigation to its series and folders.
  const movies = ownedCollectionFiles(catalogItems, parent);
  const movieChildren = Object.values(children).every(child => child.kind === 'movie' || child.kind === 'collection');
  const kind = movieChildren && movies.length >= 2 ? 'collection' : 'folder';
  return {...info, kind, catalogItems: kind === 'collection' ? movies : catalogItems};
}

export function isCollectionMovie(file: any) {
  return !file.mimeType?.includes('folder') && (isVideoFileItem(file) || /\.(zip|rar)$/i.test(file.name)) &&
    !/\b(sample|trailer)\b/i.test(file.name) && !hasEpisodeMarker(file.name);
}

// Group again after flattening: another encode of a loose movie may live in a
// different child directory. Older cached edition arrays lack their parent path.
export function ownedCollectionFiles(files: any[], parent: string, metadataMap = {}) {
  const rawList = files.filter(isCollectionMovie).map(file => {
    const path = file._parentPath || parent;
    const editions: any[] | undefined = file._versions;
    if (file._parentPath && !editions?.some(edition => !edition._parentPath)) return file;
    return {...file, _parentPath: path, _versions: editions?.map(v => v._parentPath ? v : {...v, _parentPath: path})};
  });
  return prepareCatalogItems({rawList, isEpFolder: false, folderClassifications: {}, metadataMap,
    getFolderPath: file => file._folderPath}).map(entry => entry.item);
}

export type StudioEntry = {
  key: string; item: any; upload: number; series: boolean; episodes: any[];
  ownedSeasons?: {numbers: Set<number>; labels: Set<string>};
};

// Read ownership only from Drive. A TMDB show name can describe a different season.
export function driveSeasons(item: any, episodes: any[], classified?: FolderClassification) {
  const numbers = new Set<number>(classified?.seasons);
  const labels = new Set<string>();
  const add = (name: string) => {
    const markers = seasonNumbersInName(name);
    if (markers.length) markers.forEach(n => numbers.add(n));
    else if (name) labels.add(parseMediaFilename(name).cleanTitle);
  };
  add(item.name || '');
  if (item._folderName) add(item._folderName);
  const paths = new Set<string>();
  for (const episode of episodes) {
    if (episode._seriesSeason > 0) numbers.add(episode._seriesSeason);
    seasonNumbersInName(episode.name || '').forEach(n => numbers.add(n));
    if (episode._parentPath) paths.add(episode._parentPath);
  }
  for (const path of paths) {
    const folder = path.split('/').filter(Boolean).pop();
    if (folder && !/^\d+:$/.test(folder)) {
      try { add(decodeURIComponent(folder)); } catch { add(folder); }
    }
  }
  return {numbers, labels};
}
export function studioLibrary(items: any[], classifications: Record<string, FolderClassification>, metadataMap: Record<string, {tmdbId?: number; mediaType?: string}> = {}) {
  const titles = new Map<string, StudioEntry>();
  const candidates = items.flatMap(item => {
    const path = (item._parentPath || '/0:/') + encodeLibraryName(item.name) + '/';
    return classifications[path]?.catalogItems || [item];
  });
  // Collection indexing can expose the same movie from several parent directories.
  const entries = processCatalogItems({rawList: candidates, isEpFolder: false, activeCategory: 'all', searchQuery: '',
    sortBy: 'newest', folderClassifications: classifications, metadataMap,
    getFolderPath: item => (item._parentPath || '/0:/') + encodeLibraryName(item.name) + '/'});
  for (const item of entries) {
    const folder = !!item.mimeType?.includes('folder');
    const info = parseMediaFilename(item.name, folder);
    const classified: FolderClassification | undefined = item._studioInfo || classifications[(item._parentPath || '/0:/') + encodeLibraryName(item.name) + '/'];
    if (folder && (!classified && !isSeriesContainerItem(item) || (classified?.kind === 'collection' || classified?.kind === 'folder'))) continue;
    if (!folder && !isVideoFileItem(item) && !/\.(zip|rar)$/i.test(item.name)) continue;
    const series = folder ? classified?.kind === 'series' || isSeriesContainerItem(item, classified) : !!info.seasonEpisode;
    const titleKey = (classified?.searchTitle || info.searchTitle).toLowerCase() + '|' + (info.year || '');
    const tmdb = catalogTmdbId(item, metadataMap, series ? 'tv' : 'movie');
    const key = (series ? 'series:' : 'movie:') + (tmdb ? 'tmdb:' + tmdb : titleKey);
    const episodes = classified?.episodes || (info.episodeNum > 0 ? [item] : []);
    const upload = Math.max(uploadTime(item), uploadTime(item._uploadParent), classified?.latestUpload || 0,
      ...(item._versions || []).map(uploadTime));
    const old = titles.get(key);
    const ownedSeasons = series ? driveSeasons(item, episodes, classified) : undefined;
    if (!old) titles.set(key, {key, item, series, episodes: [...episodes], upload, ownedSeasons});
    else {
      old.episodes.push(...episodes);
      // The representative item can change with upload order. Keep every owned folder.
      ownedSeasons?.numbers.forEach(n => old.ownedSeasons?.numbers.add(n));
      ownedSeasons?.labels.forEach(label => old.ownedSeasons?.labels.add(label));
      if (folder || (upload > old.upload && !old.item.mimeType?.includes('folder'))) old.item = item;
      old.upload = Math.max(old.upload, upload);
    }
  }
  return Array.from(titles.values()).sort((a, b) => b.upload - a.upload || a.key.localeCompare(b.key));
}

export function currentTitle(entry: StudioEntry, current: any) {
  if (!current) return false;
  const sameFile = (file: any) => file && ((file.id && file.id === current.id) ||
    ([current.name, current.outerName].includes(file.name) &&
      (!file._parentPath || !current._parentPath || file._parentPath === current._parentPath)));
  if (sameFile(entry.item) || entry.episodes.some(sameFile) || entry.item._versions?.some(sameFile)) return true;
  const folder = entry.item.mimeType?.includes('folder') && (entry.item._parentPath || '/0:/') + encodeLibraryName(entry.item.name) + '/';
  return !!(folder && current._parentPath?.startsWith(folder));
}

export function watchNext(library: StudioEntry[], current: any, random = Math.random) {
  const pool = library.filter(entry => !currentTitle(entry, current));
  for (let i = pool.length - 1; i > 0; --i) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, 12);
}

export function followingEpisode(current: any, files: any[]) {
  if (!current) return null;
  const order = (file: any) => {
    const info = parseMediaFilename(file.name, false);
    return [file._seriesSeason || info.seasonNum || 1, info.episodeNum];
  };
  const [season, episode] = order(current);
  if (!episode) return null;
  return files.map(file => ({file, pos: order(file)}))
    .filter(({pos: [s, e]}) => s === season && e > episode || s > season && e === 1)
    .sort((a, b) => a.pos[0] - b.pos[0] || a.pos[1] - b.pos[1])[0]?.file ?? null;
}
