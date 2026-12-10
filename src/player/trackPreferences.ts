import AsyncStorage from '@react-native-async-storage/async-storage';
import {historyKey} from '../../continueWatching';
import type {WatchEntry} from '../auth/cloudSync';
import {episodeIdentity, normalizeSeriesTitle} from '../components/episodeMetadata';
import {mergeHistoryPrefs, mergePrefs, portablePrefs, safeLabel, type TrackKind, type TrackPrefs, type HistoryTrackPrefs} from './trackFingerprint';

type Subject = {mediaKey: string; pathKey?: string; trackFileId?: string; trackSeriesKey?: string; disc?: string};
const seriesKey = (name?: string) => name && safeLabel(name) ? normalizeSeriesTitle(name) : undefined;
function discKey(file: any) {
  return JSON.stringify([String(file.playlistId || ''), String(file.selectedTitleId ?? ''), String(file.vobGroup || '')]);
}

export function trackSubject(file: any, parent: string, folderTitle = ''): Subject | undefined {
  const mediaKey = historyKey(file, parent);
  if (!mediaKey) return;
  const episode = episodeIdentity(file, file._discoveryTitle || folderTitle, 1, parent);
  const trackSeriesKey = seriesKey(file._trackSeriesKey || [episode?.show.title, episode?.show.year].filter(Boolean).join(' '));
  const pathKey = file._historyKey ? historyKey({...file, _historyKey: undefined}, parent) : undefined;
  return {mediaKey, pathKey, trackSeriesKey, trackFileId: !file.isZipEntry && !file.archiveFormat ? safeLabel(file._trackFileId || file.id) : undefined,
    disc: file.archiveFormat === 'ISO' ? discKey(file) : undefined};
}

function rowSubject(row: WatchEntry): Subject {
  let key = seriesKey(row.trackSeriesKey);
  if (!key && row.isSeries) {
    const ep = episodeIdentity({name: row.archiveEntryName || row.fileName, archiveEntryPath: row.archiveEntryPath}, row.title, 1, row.filePath);
    key = seriesKey([ep?.show.title || row.title, ep?.show.year].filter(Boolean).join(' '));
  }
  const entry = row.mediaType === 'zip' || row.mediaType === 'rar' ? row.archiveEntryPath || row.archiveEntryName || '' : '';
  return {mediaKey: row.mediaKey, pathKey: row.filePath && JSON.stringify([row.filePath, entry]), trackFileId: safeLabel(row.trackFileId), trackSeriesKey: key,
    disc: row.mediaType === 'bluray_iso' || row.mediaType === 'dvd_iso' ? discKey(row) : undefined};
}
const itemKeys = (subject: Subject) => [
  ...(subject.trackFileId ? ['file:' + subject.trackFileId] : []),
  JSON.stringify([subject.mediaKey, subject.disc || '']),
  ...(subject.pathKey && subject.pathKey !== subject.mediaKey ? [JSON.stringify([subject.pathKey, subject.disc || ''])] : []),
];
const writes = new Map<string, Promise<void>>();

export class TrackPreferences {
  private items = new Map<string, TrackPrefs & {fileId?: string}>();
  private readonly key: string;
  private ready?: Promise<void>;
  constructor(uid: string, profileId?: string) {
    this.key = profileId ? 'gdstream.profileTracks.' + encodeURIComponent(uid) + '.' + profileId : 'gdstream.trackPrefs.v1.' + encodeURIComponent(uid);
  }

  hydrate() {
    return this.ready ??= (async () => {
      await writes.get(this.key);
      const rows = JSON.parse(await AsyncStorage.getItem(this.key) || '[]');
      if (Array.isArray(rows)) for (const row of rows.slice(0, 500)) {
        if (Array.isArray(row) && typeof row[0] === 'string') this.put(row[0], portablePrefs(row[1]), safeLabel(row[1]?.fileId));
      }
      this.trim();
    })().catch(() => {});
  }
  private put(key: string, prefs: TrackPrefs, fileId?: string) {
    if (!prefs.audioPref && !prefs.subtitlePref) return false;
    const stored = this.items.get(key);
    const old = fileId && stored?.fileId && fileId !== stored.fileId ? {} : stored || {};
    const next = mergePrefs(old, prefs);
    if (next === old && (!fileId || stored?.fileId === fileId)) return false;
    this.items.set(key, fileId ? {...next, fileId} : next);
    return true;
  }
  private trim() {
    if (this.items.size <= 500) return;
    const stamp = (p: TrackPrefs) => Math.max(p.audioPref?.updatedAt || 0, p.subtitlePref?.updatedAt || 0);
    const keep = [...this.items].sort((a, b) => stamp(b[1]) - stamp(a[1])).slice(0, 500);
    this.items = new Map(keep);
  }
  private persist() {
    this.trim();
    const previous = writes.get(this.key);
    const write = Promise.all([this.hydrate(), previous]).then(() => {
      this.trim();
      return AsyncStorage.setItem(this.key, JSON.stringify([...this.items]));
    }).catch(() => {});
    writes.set(this.key, write);
    void write.then(() => { if (writes.get(this.key) === write) writes.delete(this.key); });
    return write;
  }
  explicit(subject?: Subject): TrackPrefs {
    if (!subject) return {};
    return itemKeys(subject).reduce((all, key) => {
      const prefs = this.items.get(key);
      if (!prefs || (subject.trackFileId && prefs.fileId && subject.trackFileId !== prefs.fileId)) return all;
      return mergePrefs(all, prefs);
    }, {} as TrackPrefs);
  }
  resolve(subject?: Subject): TrackPrefs {
    const inherited = subject?.trackSeriesKey && this.items.get('series:' + subject.trackSeriesKey);
    return {...(inherited || {}), ...this.explicit(subject)};
  }
  forHistory(subject?: Subject): HistoryTrackPrefs {
    const own = this.explicit(subject), prefs = this.resolve(subject);
    return {...prefs, ...(prefs.audioPref && !own.audioPref && {audioFromSeries: true}),
      ...(prefs.subtitlePref && !own.subtitlePref && {subtitleFromSeries: true})};
  }
  nextStamp(subject: Subject, kind: TrackKind) {
    const field = kind === 'audio' ? 'audioPref' : 'subtitlePref';
    return Math.max(Date.now(), (this.explicit(subject)[field]?.updatedAt || 0) + 1,
      (this.items.get('series:' + subject.trackSeriesKey)?.[field]?.updatedAt || 0) + 1);
  }
  private apply(subject: Subject, prefs: TrackPrefs) {
    let changed = false;
    for (const key of itemKeys(subject)) if (this.put(key, prefs, subject.trackFileId)) changed = true;
    if (subject.trackSeriesKey && this.put('series:' + subject.trackSeriesKey, prefs)) changed = true;
    return changed;
  }
  save(subject: Subject, prefs: TrackPrefs) {
    if (this.apply(subject, portablePrefs(prefs))) return this.persist();
    return Promise.resolve();
  }
  importHistory(rows: WatchEntry[]) {
    let changed = false;
    for (const row of rows) {
      if (!row.audioPref && !row.subtitlePref) continue;
      const subject = rowSubject(row), prefs = portablePrefs(row);
      const explicit = {audioPref: row.audioFromSeries ? undefined : prefs.audioPref,
        subtitlePref: row.subtitleFromSeries ? undefined : prefs.subtitlePref};
      for (const key of itemKeys(subject)) if (this.put(key, explicit, subject.trackFileId)) changed = true;
      if (subject.trackSeriesKey && this.put('series:' + subject.trackSeriesKey, prefs)) changed = true;
    }
    if (changed) return this.persist();
    return Promise.resolve();
  }
  enrich(row: WatchEntry) {
    return mergeHistoryPrefs(row, this.forHistory(rowSubject(row)));
  }
}
