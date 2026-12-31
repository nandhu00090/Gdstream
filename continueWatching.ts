import {encodeLibraryName, getPlayableUrl, isoMovieDetails} from './archivePlayback';
import {parseMediaFilename} from './mediaClassification';
import {progressPercent, type WatchEntry} from './src/auth/cloudSync';

export function archiveRows(entries: any[], outer: any, parent: string, url: string) {
  return entries.map(entry => ({...entry, outerName: outer.name, outerUrl: url, outerSize: Number(outer.size) || 0,
    outerPath: outer.localPath ? 'file://' + outer.localPath.replace(/^file:\/\//, '') :
      /^(file|content):/.test(outer.link || '') ? outer.link : parent.replace(/\/?$/, '/') + encodeLibraryName(outer.name),
    _parentPath: parent, archiveFormat: entry.archiveFormat || outer.name.split('.').pop()?.toUpperCase()}));
}

function sourceIdentity(file: any, parent: string) {
  if (!file?.name) return;
  const outer = file.outerName || file.name;
  // Old process-local proxy links cannot identify an enclosing archive on another install.
  if (file.isZipEntry && !file.outerPath && !file.outerUrl) return;
  const path = file.outerPath || (file.localPath ? 'file://' + file.localPath.replace(/^file:\/\//, '') :
    /^(file|content):/.test(file.link || '') && !file.isZipEntry ? file.link :
    (file._parentPath || parent).replace(/\/?$/, '/') + encodeLibraryName(outer));
  const ext = file.archiveFormat?.toLowerCase() || outer.split('.').pop()?.toLowerCase();
  const iso = ext === 'iso' || file.archiveFormat === 'ISO';
  const inner = file.archiveEntryName || file.innerName || (file.isZipEntry ? file.name : '');
  const mediaType = iso ? (/\.vob$/i.test(inner) ? 'dvd_iso' : 'bluray_iso') :
    ext === 'zip' || ext === 'rar' ? ext : 'direct';
  const entry = file.archiveEntryPath || inner;
  const name = iso ? outer : file.name;
  return {mediaKey: file._historyKey || JSON.stringify([path, iso ? '' : entry]), name, path, inner, entry, mediaType} as const;
}

export function historyKey(file: any, parent: string) { return sourceIdentity(file, parent)?.mediaKey; }

export function watchRecord(file: any, parent: string, base: string, meta: any, sec: number, duration: number,
  updatedAt: number, hdrMode?: WatchEntry['hdrMode'], flags?: WatchEntry['hdrFlags']): WatchEntry | undefined {
  const identity = sourceIdentity(file, parent);
  if (!identity || !Number.isFinite(sec) || sec < 0) return;
  const {mediaKey, name, path, entry, inner, mediaType} = identity;
  const info = parseMediaFilename(name, false);
  const positionMs = Math.round(sec * 1000);
  const durationMs = Math.round(Math.max(0, Number(duration) || 0) * 1000);
  return {mediaKey, title: meta?.title || info.cleanTitle,
    fileName: name, filePath: path, streamUrl: getPlayableUrl(base, '', '', path), mediaType,
    archiveEntryPath: entry, archiveEntryName: inner, selectedTitleId: String(file.selectedTitleId ?? ''),
    playlistId: String(file.playlistId ?? ''), vobGroup: String(file.vobGroup ?? ''),
    sourceSize: Number(file.outerSize ?? file.size) || 0, positionMs, durationMs,
    progressPct: progressPercent(positionMs, durationMs), isSeries: !!info.seasonEpisode || info.episodeNum > 0,
    episodeLabel: info.seasonEpisode || (info.episodeNum > 0 ? 'Episode ' + info.episodeNum : ''), posterUrl: meta?.poster || '', backdropUrl: meta?.backdrop || '',
    hdrMode, hdrFlags: flags && {dvProfile: flags.dvProfile, hasDV: flags.hasDV, hasHDR: flags.hasHDR, hasHDR10: flags.hasHDR10,
      hasHDR10Plus: flags.hasHDR10Plus, hasHLG: flags.hasHLG}, updatedAt};
}

export async function resolveContinueWatching(row: WatchEntry, base: string,
  scan: (url: string, size: number) => Promise<string>) {
  // Rebuild the Worker URL from the current vault. Never send a JWT or library credentials to
  // an origin supplied by a cloud document, or try to reopen a previous process's loopback port.
  if (!/^\/\d+:\//.test(row.filePath) && !/^(?:file:\/\/|content:\/\/)/i.test(row.filePath))
    throw new Error('The saved library path is unavailable.');
  const source = getPlayableUrl(base, '', '', row.filePath);
  const parent = row.filePath.slice(0, row.filePath.lastIndexOf('/') + 1);
  if (row.mediaType === 'direct') return {_historyKey: row.mediaKey, _trackFileId: row.trackFileId, _trackSeriesKey: row.trackSeriesKey, name: row.fileName, link: source, _parentPath: parent, size: row.sourceSize};
  const lastPart = row.filePath.split('/').pop()!;
  let outerName = lastPart;
  try { outerName = decodeURIComponent(lastPart); } catch { /* A local filename may contain a literal percent. */ }
  const url = source.split('#')[0] + '#name=' + encodeURIComponent(outerName);
  const raw = JSON.parse(await scan(url, row.sourceSize));
  if (!Array.isArray(raw)) throw new Error('Could not read the archive index.');
  const outer = {name: outerName, size: row.sourceSize, link: source};
  const entries = archiveRows(raw, outer, parent, url);
  const iso = row.mediaType === 'dvd_iso' || row.mediaType === 'bluray_iso';
  let matches = entries;
  for (const key of ['playlistId', 'selectedTitleId', 'vobGroup'] as const)
    if (row[key]) matches = matches.filter(e => String(e[key] ?? '') === row[key]);
  if (row.archiveEntryPath && !(iso && (row.playlistId || row.selectedTitleId || row.vobGroup))) {
    const exact = matches.filter(e => e.archiveEntryPath === row.archiveEntryPath);
    matches = exact.length ? exact : matches.filter(e => e.name === row.archiveEntryName &&
      (!e.archiveEntryPath || row.archiveEntryPath === row.archiveEntryName));
  }
  if (matches.length !== 1 || !matches[0].link) throw new Error('The saved title or episode could not be identified in this archive.');
  if (matches[0].zipCompression === 'RAR_COMPRESSED') throw new Error('Playback requires a stored (uncompressed) RAR entry.');
  const file = iso ? isoMovieDetails({...outer, _parentPath: parent}, matches) : matches[0];
  if (!file) throw new Error('The saved disc is unavailable.');
  return {...file, _historyKey: row.mediaKey, _trackSeriesKey: row.trackSeriesKey, _archiveSiblings: iso ? undefined : entries};
}

// Only complete, non-empty network listings can prove a Drive path is gone.
// Keep the raw names here, before editions, seasons and UI filters collapse rows.
type ListingFile = {name: string; id?: string; mimeType?: string};
export type HistoryListing = {files: ListingFile[]; complete: boolean};

function indexListing({files, complete}: HistoryListing) {
  if (!complete || !files.length || !files.every(file => typeof file?.name === 'string' && file.name.trim())) return;
  const names = new Map<string, ListingFile>();
  const ids = new Set<string>();
  for (const file of files) {
    names.set(encodeLibraryName(file.name), file);
    if (file.id) ids.add(file.id);
  }
  return {names, ids};
}

export function historyCatalog(root: HistoryListing, read: (path: string) => Promise<HistoryListing>) {
  const first = indexListing(root);
  if (!first) return;
  // Share reads across episodes and late profile hydration for this refresh only.
  const folders = new Map<string, Promise<ReturnType<typeof indexListing>>>();
  return async (row: WatchEntry, downloads: Set<string>) => {
    if (!row.filePath?.startsWith('/0:/') || /^(?:file|content):/i.test(row.streamUrl)) return false;
    const parts = row.filePath.slice(4).split('/').map(encodeLibraryName);
    if (parts.some(part => !part || part === '.' || part === '..') ||
        downloads.has(encodeLibraryName(row.fileName)) || downloads.has(parts[parts.length - 1])) return false;
    let listing = first;
    let path = '/0:/';
    for (const [i, name] of parts.entries()) {
      if (row.trackFileId && listing.ids.has(row.trackFileId)) return false;
      const file = listing.names.get(name);
      if (!file) return true;
      // A ZIP/RAR member or ISO title is identified by its outer Drive file.
      if (i === parts.length - 1 || !file.mimeType?.includes('folder')) return false;
      path += name + '/';
      if (!folders.has(path)) folders.set(path, read(path).then(indexListing).catch(() => undefined));
      const child = await folders.get(path);
      if (!child) return false;
      listing = child;
    }
    return false;
  };
}
