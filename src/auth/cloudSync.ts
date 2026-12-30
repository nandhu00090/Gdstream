import {FIREBASE_PROJECT_ID} from './firebaseConfig';
import {mergeHistoryPrefs, portablePrefs, safeLabel, type HistoryTrackPrefs} from '../player/trackFingerprint';
import type {PlaybackMode, StreamHdrFlags} from '../../hdrRouting';
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface Change {mediaKey: string; updatedAt: number; deleted?: boolean}
export interface MyListEntry extends Change {deleted: boolean; reaction?: string}
export type MediaType = 'direct' | 'zip' | 'rar' | 'dvd_iso' | 'bluray_iso';
export interface WatchEntry extends Change, HistoryTrackPrefs {
  trackFileId?: string; trackSeriesKey?: string;
  title: string; fileName: string; filePath: string; streamUrl: string; mediaType: MediaType;
  archiveEntryPath: string; archiveEntryName: string; selectedTitleId: string; playlistId: string; vobGroup: string;
  posterUrl: string; backdropUrl: string; positionMs: number; durationMs: number; progressPct: number;
  isSeries: boolean; episodeLabel: string; sourceSize: number; hdrMode?: PlaybackMode; hdrFlags?: StreamHdrFlags;
}

export function progressPercent(ms: number, duration: number) {
  return duration > 0 ? Math.min(100, Math.max(0, 100 * ms / duration)) : 0;
}

export function isContinuable(row: Pick<WatchEntry, 'deleted' | 'positionMs' | 'progressPct'>) {
  return !row.deleted && row.positionMs > 0 && row.progressPct < 95;
}

export function mergeChanges<T extends Change>(left: T[], right: T[], limit = Infinity, combine?: (winner: T, other: T) => T): T[] {
  const byKey = new Map<string, T>();
  for (const item of [...left, ...right]) {
    if (!item || typeof item.mediaKey !== 'string' || !item.mediaKey || !Number.isFinite(item.updatedAt)) continue;
    const prev = byKey.get(item.mediaKey);
    if (!prev) { byKey.set(item.mediaKey, item); continue; }
    const takeItem = item.updatedAt > prev.updatedAt || (item.updatedAt === prev.updatedAt && item.deleted);
    const winner = takeItem ? item : prev;
    byKey.set(item.mediaKey, combine ? combine(winner, takeItem ? prev : item) : winner);
  }
  return [...byKey.values()].sort((a, b) => b.updatedAt - a.updatedAt ||
    (a.mediaKey < b.mediaKey ? -1 : a.mediaKey > b.mediaKey ? 1 : 0)).slice(0, limit);
}

export function sameWatchTitle(first: WatchEntry, second: WatchEntry) {
  if (first.mediaType !== second.mediaType || first.mediaKey !== second.mediaKey) return false;
  if (first.trackFileId && second.trackFileId && first.trackFileId !== second.trackFileId) return false;
  if (first.mediaType !== 'dvd_iso' && first.mediaType !== 'bluray_iso') return true;
  return (['playlistId', 'selectedTitleId', 'vobGroup'] as const).every(k => String(first[k] ?? '') === String(second[k] ?? ''));
}

export function mergeWatchFields<T extends Change>(winner: T, other: T): T {
  const latest = winner as T & WatchEntry, old = other as T & WatchEntry;
  // The history rail has one slot per ISO. Different disc titles can expose
  // entirely different catalogs, even though their progress shares a slot.
  if (!sameWatchTitle(latest, old)) return winner;
  const prefs = mergeHistoryPrefs(latest, old);
  if ((!latest.trackFileId && old.trackFileId) || (!latest.trackSeriesKey && old.trackSeriesKey))
    return {...prefs, trackFileId: latest.trackFileId || old.trackFileId, trackSeriesKey: latest.trackSeriesKey || old.trackSeriesKey};
  return prefs;
}

export const HISTORY_LIMIT = 40;
const api = 'https://firestore.googleapis.com/v1/';
export const firestoreDocuments = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;
const localWrites = new Map<string, Promise<void>>();

// The local journal is durable independently of the network. A Firestore version precondition
// protects changes made after our last GET (including an older app instance finishing a write).
export async function waitForLegacyWrites(uid: string) {
  const prefix = 'gdstream.userData.' + encodeURIComponent(uid) + '.';
  await Promise.all([localWrites.get(prefix+'myList'),localWrites.get(prefix+'watchHistory')]);
}

export class CloudDocument<T extends Change> {
  rows: T[] = [];
  private readonly key: string;
  private readonly name: string;
  private readonly url: string;
  private readonly limit: number;
  private live = true;
  private hydration?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private job?: Promise<void>;
  private again = false;
  private readNeeded = true;
  private version?: string;
  private remoteJson = '[]';

  constructor(uid: string, kind: 'watchHistory' | 'myList', private token: () => string | undefined,
    private changed: (rows: T[]) => void, private enrich?: (row: T) => T) {
    this.key = 'gdstream.userData.' + encodeURIComponent(uid) + '.' + kind;
    this.name = firestoreDocuments + '/users/' + uid + '/userData/' + kind;
    this.url = api + firestoreDocuments + '/users/' + encodeURIComponent(uid) + '/userData/' + kind;
    this.limit = kind === 'watchHistory' ? HISTORY_LIMIT : Infinity;
  }

  private decode(json: string): T[] {
    const rows = JSON.parse(json);
    if (!Array.isArray(rows)) throw new Error('Invalid user data');
    if (this.limit === Infinity) return rows;
    return rows.flatMap(row => {
      if (!row || typeof row.filePath !== 'string' || !Number.isFinite(row.positionMs) ||
          !Number.isFinite(row.durationMs) || !['direct', 'zip', 'rar', 'dvd_iso', 'bluray_iso'].includes(row.mediaType)) return [];
      let name = row.fileName || (['zip', 'rar'].includes(row.mediaType) && row.archiveEntryName);
      if (!name) {
        name = row.filePath.split('/').pop() || '';
        try { name = decodeURIComponent(name); } catch { /* Preserve a literal percent in a local filename. */ }
      }
      const {audioPref, subtitlePref, audioFromSeries, subtitleFromSeries, trackFileId, trackSeriesKey, ...history} = row;
      return [{...history, ...portablePrefs({audioPref, subtitlePref}),
        ...(audioFromSeries === true && audioPref && {audioFromSeries: true}),
        ...(subtitleFromSeries === true && subtitlePref && {subtitleFromSeries: true}),
        ...(safeLabel(trackFileId) && {trackFileId: safeLabel(trackFileId)}),
        ...(safeLabel(trackSeriesKey) && {trackSeriesKey: safeLabel(trackSeriesKey)}), fileName: name, sourceSize: Number(row.sourceSize) || 0,
        progressPct: progressPercent(row.positionMs, row.durationMs)}];
    });
  }

  private pendingCheckpoint = false;
  publishCheckpoint() {
    if (this.live && this.pendingCheckpoint) {
      this.pendingCheckpoint = false;
      this.changed(this.rows);
    }
  }

  private merge(incoming: T[], deferCheckpoint = false) {
    const items = this.enrich ? incoming.map(this.enrich) : incoming;
    const merged = mergeChanges(this.rows, items, this.limit, this.limit === Infinity ? undefined : mergeWatchFields);
    if (merged.length === this.rows.length && merged.every((v, i) => v === this.rows[i])) return false;
    this.rows = merged;
    this.pendingCheckpoint = true;
    if (!deferCheckpoint) this.publishCheckpoint();
    return true;
  }

  private hydrate() {
    return this.hydration ??= (async () => {
      await localWrites.get(this.key);
      const raw = await AsyncStorage.getItem(this.key);
      if (raw) this.merge(this.decode(raw));
    })().catch(() => {});
  }

  private persist() {
    // Serialize across close/reopen of the same account, including mutations during hydration.
    const ready = this.hydrate();
    const write = Promise.all([ready, localWrites.get(this.key)]).then(() =>
      AsyncStorage.setItem(this.key, JSON.stringify(this.rows))).catch(() => {});
    localWrites.set(this.key, write);
    void write.then(() => { if (localWrites.get(this.key) === write) localWrites.delete(this.key); });
  }

  update(items: T[], immediate = false, deferCheckpoint = false) {
    if (!this.live) return;
    if (this.merge(items, deferCheckpoint && !immediate)) this.persist();
    else if (!immediate) return;
    if (immediate) void this.flush();
    else this.schedule(20000);
  }

  private schedule(ms: number) {
    if (!this.timer && this.live && this.token())
      this.timer = setTimeout(() => { this.timer = undefined; void this.flush(); }, ms);
  }

  refresh() { this.readNeeded = true; return this.flush(); }

  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.job) { this.again = true; return this.job; }
    this.job = (async () => {
      await this.hydrate();
      do {
        this.again = false;
        if (!this.live || !this.token()) break;
        await this.sync();
      } while (this.again || this.readNeeded);
    })().catch(() => { this.schedule(60000); }).finally(() => { this.job = undefined; });
    return this.job;
  }

  private async request(url: string, method: 'GET' | 'POST', body?: string) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, {method, signal: controller.signal, body,
        headers: {Authorization: 'Bearer ' + this.token(), 'Content-Type': 'application/json'}});
      if (method === 'GET' && response.status === 404) return null;
      if (!response.ok) {
        if (method === 'POST' && [400, 404, 409, 412].includes(response.status)) this.readNeeded = true;
        throw new Error('Firestore ' + response.status);
      }
      return await response.json();
    } finally { clearTimeout(timer); }
  }

  private async sync() {
    if (this.readNeeded) {
      this.readNeeded = false;
      try {
        const doc = await this.request(this.url, 'GET');
        if (!this.live) return;
        const remote = doc ? this.decode(doc.fields.payloadJson.stringValue) : [];
        this.remoteJson = JSON.stringify(mergeChanges<T>([], remote, this.limit));
        this.version = doc?.updateTime;
        if (this.merge(remote)) this.persist();
      } catch (error) { this.readNeeded = true; throw error; }
    }
    const json = JSON.stringify(this.rows);
    if (!this.live || json === this.remoteJson) return;
    const currentDocument = this.version ? {updateTime: this.version} : {exists: false};
    const fields = {payloadJson: {stringValue: json}, updatedAt: {timestampValue: new Date().toISOString()}};
    const result = await this.request(api + firestoreDocuments + ':commit', 'POST', JSON.stringify({
      writes: [{update: {name: this.name, fields}, currentDocument}],
    }));
    const version = result.writeResults?.[0]?.updateTime;
    if (!version) {
      this.readNeeded = true;
      throw new Error('Missing Firestore write version');
    }
    this.remoteJson = json;
    this.version = version;
  }

  open() { this.live = true; }
  close() { this.live = false; clearTimeout(this.timer); this.timer = undefined; }
}
