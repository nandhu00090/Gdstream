import AsyncStorage from '@react-native-async-storage/async-storage';
import {trackSubject, TrackPreferences} from '../src/player/trackPreferences';
import {matchTrack, portablePrefs, trackFingerprint} from '../src/player/trackFingerprint';
import type {WatchEntry} from '../src/auth/cloudSync';

jest.mock('@react-native-async-storage/async-storage', () => {
  const data = new Map<string, string>();
  return {getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => { data.set(key, value); }, clear: async () => data.clear()};
});
beforeEach(() => AsyncStorage.clear());
const tamil = {audioPref: {language: 'Tamil', updatedAt: 20}};
const off = {subtitlePref: {subtitleDisabled: true, updatedAt: 30}};
const spanish = {language: 'Spanish', subtitleDisabled: false, updatedAt: 24};
const episode = (n: number) => trackSubject({name: 'Harbor.S02E0' + n + '.mkv', id: String(n)}, '/0:/')!;

test('disk restores independent choices, series inheritance, per-episode overrides and account isolation', async () => {
  const writer = new TrackPreferences('one');
  await writer.hydrate();
  await writer.save(episode(1), tamil);
  await writer.save(episode(1), {subtitlePref: spanish});
  await writer.save(episode(2), off);
  const restarted = new TrackPreferences('one');
  await restarted.hydrate();
  expect(restarted.resolve(episode(1))).toEqual({...tamil, subtitlePref: spanish});
  expect(restarted.resolve(episode(2))).toEqual({...tamil, ...off});
  expect(restarted.resolve(episode(3))).toEqual({...tamil, ...off});
  expect(restarted.explicit(episode(3))).toEqual({});
  const zip = trackSubject({name: 'E08.mp4', archiveFormat: 'ZIP', isZipEntry: true,
    outerName: 'Harbor.zip', outerPath: '/0:/Harbor.zip', archiveEntryPath: 'Season 3/E08.mp4'}, '/0:/')!;
  expect(restarted.resolve(zip)).toEqual({...tamil, ...off});
  const other = new TrackPreferences('other');
  await other.hydrate();
  expect(other.resolve(episode(1))).toEqual({});
});

test('history imports merge each timestamp independently and refresh the local journal', async () => {
  const store = new TrackPreferences('user');
  await store.save(episode(1), tamil);
  const row = {...episode(1), isSeries: true, fileName: 'Harbor.S02E01.mkv', title: 'Harbor', filePath: '/0:/Harbor.S02E01.mkv',
    audioPref: {language: 'English', updatedAt: 10}, subtitlePref: spanish} as WatchEntry;
  await store.importHistory([row]);
  expect(store.enrich(row)).toMatchObject({...tamil, subtitlePref: spanish});
  const restarted = new TrackPreferences('user');
  await restarted.hydrate();
  expect(restarted.resolve(episode(1))).toEqual({...tamil, subtitlePref: spanish});
});

test('a title keeps its file ID across a rename, archives use entry paths and discs use title IDs', async () => {
  const s = new TrackPreferences('one');
  const first = trackSubject({name: 'Film.mkv', id: 'drive-id'}, '/0:/')!;
  await s.save(first, tamil);
  expect(s.resolve(trackSubject({name: 'Film.mp4', id: 'drive-id'}, '/0:/New/'))).toEqual(tamil);
  const replacement = trackSubject({name: 'Film.mkv', id: 'another-drive-id'}, '/0:/')!;
  expect(s.resolve(replacement)).toEqual({});
  await s.save(replacement, off);
  expect(s.resolve(first)).toEqual(tamil);
  expect(s.resolve(replacement)).toEqual(off);
  for (const ext of ['zip', 'rar']) {
    const inner = {name: 'Cut.mkv', isZipEntry: true, outerPath: '/0:/Film.' + ext, outerName: 'Film.' + ext,
      archiveEntryPath: 'A/Cut.mkv', link: 'http://127.0.0.1:123/old'};
    await s.save(trackSubject(inner, '/0:/')!, tamil);
    expect(s.resolve(trackSubject({...inner, link: 'http://127.0.0.1:888/new'}, '/0:/'))).toEqual(tamil);
    expect(s.resolve(trackSubject({...inner, archiveEntryPath: 'B/Cut.mkv'}, '/0:/'))).toEqual({});
  }
  for (const locator of ['playlistId', 'selectedTitleId']) {
    const disc = {name: 'Film.iso', archiveFormat: 'ISO', isZipEntry: true, outerName: 'Film.iso',
      outerPath: '/0:/Film.iso', innerName: 'feature.vob', [locator]: 1};
    await s.save(trackSubject(disc, '/0:/')!, off);
    expect(s.resolve(trackSubject({...disc, [locator]: 2}, '/0:/'))).toEqual({});
  }
});

test('track matching handles stable IDs, reordered slots, authored roles, codecs and fallback languages', () => {
  const main = {language: 'ta', index: 1, title: 'Tamil Main', type: 'audio/ac3', channelCount: 6};
  const pref = trackFingerprint('audio', main, 0, 42).audioPref!;
  const tracks = [{...main, index: 1, language: 'eng'}, {...main, index: 5, title: 'Tamil Commentary', channelCount: 2},
    {...main, language: 'tam', index: 7, title: 'Main Tamil • surround'}];
  expect(matchTrack('audio', pref, tracks)).toBe(2);
  expect(matchTrack('audio', pref, [{language: 'en'}, {language: 'tam'}])).toBe(1);
  expect(matchTrack('audio', pref, [{language: 'de'}])).toBe(-1);
  const authored = {...pref, trackId: 'aud-1'};
  expect(matchTrack('audio', authored, [...tracks, {id: 'aud-1', language: 'en'}])).toBe(3);
  expect(matchTrack('audio', authored, [...tracks, {id: 'aud-1', language: 'en'}], false)).toBe(2);
  expect(matchTrack('subtitle', {trackId: 'index:0', language: 'en', title: 'English SDH', subtitleDisabled: false, updatedAt: 20},
    [{language: 'eng', title: 'English'}, {language: 'en', title: 'English SDH'}])).toBe(1);
});

test('fingerprints allow only compact portable fields and the journal keeps at most 500 keys', async () => {
  expect(portablePrefs({audioPref: {trackId: 'content://local/id', title: '/sdcard/file', mimeType: 'file:///a', language: 'en', updatedAt: 5,
    uri: 'content://secret', picker: {path: '/sdcard/file'}} as any, subtitlePref: {subtitleDisabled: true, title: 'file:///a', updatedAt: 9}}))
    .toEqual({audioPref: {language: 'en', updatedAt: 5}, subtitlePref: {subtitleDisabled: true, updatedAt: 9}});
  const store = new TrackPreferences('bounded');
  const rows = Array.from({length: 520}, (_, i) => ({mediaKey: 'film' + i, audioPref: {language: 'en', updatedAt: i}} as WatchEntry));
  await store.importHistory(rows);
  expect(JSON.parse((await AsyncStorage.getItem('gdstream.trackPrefs.v1.bounded'))!)).toHaveLength(500);
  expect(store.resolve({mediaKey: 'film0'})).toEqual({});
  expect(store.resolve({mediaKey: 'film519'})).toMatchObject({audioPref: {updatedAt: 519}});
});

test('progress carries series choices across the history limit without creating episode overrides', async () => {
  const store = new TrackPreferences('binge');
  await store.save(episode(1), tamil);
  const carried = store.forHistory(episode(2));
  expect(carried).toEqual({...tamil, audioFromSeries: true});
  await AsyncStorage.clear();
  const other = new TrackPreferences('binge');
  await other.importHistory([{...episode(2), ...carried} as WatchEntry]);
  expect(other.explicit(episode(2))).toEqual({});
  expect(other.resolve(episode(3))).toEqual(tamil);
  await other.save(episode(1), {audioPref: {language: 'Spanish', updatedAt: 40}});
  expect(other.resolve(episode(2)).audioPref?.language).toBe('Spanish');
  await other.save(episode(2), tamil);
  expect(other.forHistory(episode(2))).toEqual(tamil);
});
