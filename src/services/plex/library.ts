import type {DiscoveryMeta} from '../../components/titleMetadata';
import {PlexError, request, type Section, type Session} from './client';

type Tag = {tag: string; role?: string; thumb?: string};
type Stream = {streamType: number; codec?: string; displayTitle?: string; language?: string; key?: string;
  DOVIPresent?: boolean; DOVIBLCompatID?: number; colorTrc?: string};
type Media = {videoResolution?: string; videoCodec?: string; audioCodec?: string; audioChannels?: number;
  Part?: {key?: string; size?: number; Stream?: Stream[]}[]};
export type Item = {
  ratingKey: string; title: string; type: 'movie' | 'show' | 'season' | 'episode'; year?: number;
  index?: number; parentIndex?: number; parentRatingKey?: string; grandparentRatingKey?: string;
  addedAt?: number; parentTitle?: string; parentThumb?: string; parentArt?: string; grandparentArt?: string;
  grandparentTitle?: string; grandparentThumb?: string; thumb?: string; art?: string; summary?: string;
  audienceRating?: number; rating?: number; duration?: number; viewOffset?: number; librarySectionID?: number;
  Genre?: Tag[]; Role?: Tag[]; Director?: Tag[]; Media?: Media[];
};
type Container = {Metadata?: Item[]; Directory?: Item[]; totalSize?: number; Hub?: (Container & {hubIdentifier?: string})[]};
export type Subtitle = {path: string; name: string};

function safePath(path?: string) {
  return !!path && !path.includes('..') && /^\/library\/[\w./-]+$/.test(path);
}
const artwork = (origin: string, path?: string) =>
  safePath(path) && path?.startsWith('/library/metadata/') ? origin + path :
    path && /^https:\/\/(?:[\w-]+\.)+plex\.tv\/[\w./-]+$/.test(path) ? path : undefined;

// Recent seasons and episodes are links to shows. Keep the original episode
// identity for Continue Watching, Direct Play and timeline reporting.
export function cardInfo(row: Item) {
  const episode = row.type === 'episode';
  if (!episode && row.type !== 'season') return {title: row.title, details: row};
  const key = episode ? row.grandparentRatingKey : row.parentRatingKey;
  const title = (episode ? row.grandparentTitle : row.parentTitle)?.trim() || 'TV series';
  const season = episode ? row.parentIndex : row.index;
  const subtitle = episode ? [season != null && 'S' + season, row.index != null && 'E' + row.index].filter(Boolean).join(' • ')
    : season != null ? 'Season ' + season : row.title;
  const details: Item = key && /^\d+$/.test(key) ? {
    ratingKey: key, title, type: 'show', art: row.grandparentArt || row.parentArt || row.art,
    thumb: (episode ? row.grandparentThumb : row.parentThumb) || row.thumb,
  } : row;
  return {title, subtitle, details};
}

export function mapItem(origin: string, row: Item) {
  const media = row.Media?.[0];
  const part = media?.Part?.[0];
  const streams = part?.Stream ?? [];
  const video = streams.find(s => s.streamType === 1);
  const hasDV = !!video?.DOVIPresent || /Dolby Vision|\bDV\b/i.test(video?.displayTitle || '');
  const hasHDR = /HDR|HLG/i.test(video?.displayTitle || '') || /smpte2084|arib-std-b67/.test(video?.colorTrc || '') || video?.DOVIBLCompatID === 1;
  const resolution = media?.videoResolution?.replace(/^(\d+)$/, '$1p').replace(/^4k$/i, '4K');
  const poster = (row.type === 'episode' && artwork(origin, row.grandparentThumb)) ||
    artwork(origin, row.thumb) || artwork(origin, row.parentThumb) || artwork(origin, row.grandparentThumb);
  const metadata: DiscoveryMeta = {
    title: row.title, mediaType: row.type === 'movie' ? 'movie' : 'tv',
    year: row.year ? String(row.year) : undefined, overview: row.summary,
    poster,
    backdrop: artwork(origin, row.art) || artwork(origin, row.parentArt) || artwork(origin, row.grandparentArt) || poster,
    voteAverage: Number(row.audienceRating || row.rating) || undefined,
    runtimeMinutes: row.duration ? Math.round(row.duration / 60000) : undefined,
    genres: row.Genre?.map(g => g.tag), director: row.Director?.map(d => d.tag).join(', '),
    cast: row.Role?.map(p => ({name: p.tag, character: p.role, profileUrl: artwork(origin, p.thumb)})),
  };
  const subtitles = streams.flatMap(s => s.streamType === 3 && safePath(s.key) && s.key?.startsWith('/library/streams/') &&
    /^(srt|vtt|webvtt|subrip)$/i.test(s.codec || '') ? [{path: s.key, name: s.displayTitle || s.language || 'Plex subtitle'}] : []);
  const link = safePath(part?.key) && part?.key?.startsWith('/library/parts/') ? origin + part.key : '';
  const name = row.type === 'episode' ? [row.grandparentTitle, 'S' + row.parentIndex + ' E' + row.index, row.title].join(' • ') : row.title;
  return {name, link, metadata, size: part?.size, durationSec: (row.duration || 0) / 1000,
    mediaInfo: {resolution, hasDV, hasHDR, hasHDR10: hasHDR, videoCodec: media?.videoCodec,
      audioCodec: media?.audioCodec, audioChannels: media?.audioChannels},
    plex: {id: row.ratingKey, offset: row.viewOffset || 0, subtitles, type: row.type}};
}
export type PlexFile = ReturnType<typeof mapItem>;
const rows = (result: Container) => (result.Metadata || result.Directory || []).filter(r =>
  /^\d+$/.test(r.ratingKey) && ['movie','show','season','episode'].includes(r.type));
const metadataPath = (id: string) => {
  if (!/^\d+$/.test(id)) throw new PlexError('Invalid library item.');
  return '/library/metadata/' + id;
};
export const pageSize = 40;
type Cursor = {section: Section; offset: number; more: boolean; pending: Item[]};
export type BrowsePage = {items: Item[]; more: boolean; cursors: Cursor[]};

// One instance per selected server. Only the visible page starts requests.
export class Library {
  private lifetime = new AbortController();
  private cache = new Map<string, {until: number; data: Promise<Container>}>();
  private report?: {id: string; time: number};
  constructor(readonly session: Session, readonly available = session.sections) {}
  dispose() { this.lifetime.abort(); this.cache.clear(); this.report = undefined; }
  private fetch(path: string, options?: Parameters<typeof request>[4]) {
    const {origin, client, server} = this.session;
    return request(origin + path, client, server.accessToken, this.lifetime.signal, options);
  }
  private read(path: string, start?: number, size?: number): Promise<Container> {
    const key = [path, start, size].join('|');
    const found = this.cache.get(key);
    if (found && Date.now() < found.until) return found.data;
    const data = this.fetch(path, {start, size}).then(result => {
      if (!result?.MediaContainer) throw new PlexError('Invalid Plex response.');
      return result.MediaContainer;
    });
    this.cache.set(key, {until: Date.now() + 60000, data});
    if (this.cache.size > 60) this.cache.delete(this.cache.keys().next().value!);
    data.catch(() => { if (this.cache.get(key)?.data === data) this.cache.delete(key); });
    return data;
  }
  private allowed = (r: Item) => r.librarySectionID == null ||
    this.session.sections.some(s => s.key === String(r.librarySectionID));
  async home() {
    const [recent, hubs] = await Promise.all([
      this.read('/library/recentlyAdded', 0, 24).catch((): Container => ({})),
      this.read('/hubs').catch((): Container => ({})),
    ]);
    const resume = (hubs.Hub || []).filter(h => /(?:^|\.)(?:continue(?:watching)?|ondeck)(?:\.|$)/i.test(h.hubIdentifier || ''))
      .flatMap(rows).filter(this.allowed);
    return {resume: unique(resume), items: unique(rows(recent).filter(this.allowed))};
  }
  async page(type: Section['type'] | 'all', previous?: BrowsePage, sectionKey?: string): Promise<BrowsePage> {
    const cursors: Cursor[] = previous ? previous.cursors.map(c => ({...c, pending: [...c.pending]})) :
      this.session.sections.filter(s => (type === 'all' || s.type === type) && (!sectionKey || s.key === sectionKey))
        .map(section => ({section, offset: 0, more: true, pending: []}));
    const items = previous ? [...previous.items] : [];
    const seen = new Set(items.map(item => item.ratingKey));
    const limit = items.length + pageSize;
    // Merge the sorted heads, retaining unused rows. Fetch at most one block
    // per section per scroll, even if a server returns only duplicates.
    const fetched = new Set<Cursor>();
    while (items.length < limit) {
      const empty = cursors.filter(c => !c.pending.length && c.more);
      if (empty.some(c => fetched.has(c))) break;
      if (empty.length) await Promise.all(empty.map(async cursor => {
        fetched.add(cursor);
        const {section, offset} = cursor;
        const path = '/library/sections/' + section.key + '/all?type=' + (section.type === 'movie' ? 1 : 2) + '&sort=addedAt:desc';
        const result = await this.read(path, offset, pageSize);
        // Container offsets include collections and any other filtered rows.
        const count = (result.Metadata || result.Directory || []).length;
        cursor.offset += count;
        cursor.more = count > 0 && (result.totalSize != null ? cursor.offset < result.totalSize : count === pageSize);
        cursor.pending = rows(result).filter(item => item.type === section.type);
      }));
      let newest: Cursor | undefined;
      for (const cursor of cursors) {
        if (cursor.pending.length && (!newest || (cursor.pending[0].addedAt ?? 0) > (newest.pending[0].addedAt ?? 0))) newest = cursor;
      }
      if (!newest) break;
      const item = newest.pending.shift()!;
      if (!seen.has(item.ratingKey)) {
        seen.add(item.ratingKey);
        items.push(item);
      }
    }
    return {items, cursors, more: cursors.some(c => c.more || c.pending.length > 0)};
  }
  async search(query: string) {
    return rows(await this.read('/search?query=' + encodeURIComponent(query), 0, 60)).filter(this.allowed);
  }
  async detail(id: string) {
    const row = rows(await this.read(metadataPath(id))).find(r => r.ratingKey === id);
    if (!row) throw new PlexError('Title unavailable on this server.');
    return row;
  }
  async children(id: string) { return rows(await this.read(metadataPath(id) + '/children')); }
  async next(row: Item) {
    if (row.type !== 'episode' || !row.parentRatingKey) return;
    const siblings = await this.children(row.parentRatingKey);
    const index = siblings.findIndex(r => r.ratingKey === row.ratingKey);
    let next = index >= 0 ? siblings[index + 1] : undefined;
    if (!next && row.grandparentRatingKey) {
      const seasons = await this.children(row.grandparentRatingKey);
      const season = seasons.find(s => Number(s.index) > Number(row.parentIndex));
      if (season) next = (await this.children(season.ratingKey))[0];
    }
    if (next) return this.detail(next.ratingKey);
  }
  subtitle(track: Subtitle): Promise<string> {
    if (!safePath(track.path) || !track.path.startsWith('/library/streams/')) throw new PlexError('Invalid subtitle.');
    return this.fetch(track.path, {format: 'text'});
  }
  progress(file: PlexFile, seconds: number, duration: number, stopped: boolean) {
    const id = file.plex.id;
    if (!stopped && this.report?.id === id && Date.now() - this.report.time < 10000) return;
    this.report = stopped ? undefined : {id, time: Date.now()};
    if (stopped) this.cache.clear();
    const params = '&identifier=com.plexapp.plugins.library&state=' + (stopped ? 'stopped' : 'playing') +
      '&time=' + Math.round(seconds * 1000) + '&duration=' + Math.round(duration * 1000);
    void this.fetch('/:/timeline?ratingKey=' + id + '&key=' + encodeURIComponent(metadataPath(id)) + params,
      {format: 'empty'}).then(() => {
        // A fast back navigation can read a pre-stop hub while the write is in flight.
        if (stopped) this.cache.clear();
      }).catch(() => {});
  }
}

export function unique(items: Item[]) {
  return Array.from(new Map(items.map(item => [item.ratingKey, item])).values());
}
