import AsyncStorage from '@react-native-async-storage/async-storage';
import {CloudDocument, isContinuable, mergeChanges, progressPercent, type MyListEntry, type WatchEntry} from '../src/auth/cloudSync';

jest.mock('@react-native-async-storage/async-storage', () => {
  const data = new Map<string, string>();
  return {getItem: async (k: string) => data.get(k) ?? null,
    setItem: async (k: string, v: string) => { data.set(k, v); }, clear: async () => data.clear()};
});

const entry = (mediaKey: string, updatedAt: number, deleted = false) => ({mediaKey, updatedAt, deleted});
const response = (status: number, data: any) => ({status, ok: status >= 200 && status < 300, json: async () => data});
const doc = (rows: MyListEntry[], version: string) => ({fields: {payloadJson: {stringValue: JSON.stringify(rows)}}, updateTime: version});
const committed = (version: string) => response(200, {writeResults: [{updateTime: version}]});
const oldFetch = globalThis.fetch;
beforeEach(async () => { await AsyncStorage.clear(); jest.useFakeTimers(); });
afterEach(() => { globalThis.fetch = oldFetch; jest.useRealTimers(); });

test('merge keeps the latest progress even after rewinding, respects removal, and caps recents at 40', () => {
  const old = Array.from({length: 50}, (_, i) => ({...entry(String(i), i), positionMs: i * 1000}));
  const rewind = {...entry('49', 100), positionMs: 1000};
  const remove = {...entry('48', 101, true), positionMs: 48000};
  const result = mergeChanges(old, [rewind, remove], 40);
  expect(result).toHaveLength(40);
  expect(result.slice(0, 2)).toEqual([remove, rewind]);
  expect(mergeChanges(result, old, 40)).toEqual(result);
  expect(progressPercent(94999, 100000)).toBeLessThan(95);
  expect(isContinuable({positionMs: 94999, progressPct: progressPercent(94999, 100000)})).toBe(true);
  expect(isContinuable({positionMs: 95000, progressPct: progressPercent(95000, 100000)})).toBe(false);
  expect(isContinuable({...remove, progressPct: 50})).toBe(false);
});

test('Firestore uses one authenticated GET, merges local changes and writes the compact document conditionally', async () => {
  const call = jest.fn().mockResolvedValueOnce(response(200, doc([entry('remote', 4)], 'v1')))
    .mockResolvedValueOnce(committed('v2'))
    .mockResolvedValueOnce(committed('v3'));
  globalThis.fetch = call;
  let token = 'first';
  const sync = new CloudDocument<MyListEntry>('alice', 'myList', () => token, () => {});
  await AsyncStorage.setItem('gdstream.userData.alice.myList', JSON.stringify([entry('local', 3)]));
  await sync.refresh();
  expect(call.mock.calls[0][0]).toBe('https://firestore.googleapis.com/v1/projects/demo-onyx-tests/databases/(default)/documents/users/alice/userData/myList');
  expect(call.mock.calls[1][0]).toBe('https://firestore.googleapis.com/v1/projects/demo-onyx-tests/databases/(default)/documents:commit');
  const [first] = JSON.parse(call.mock.calls[1][1].body).writes;
  expect(first.update.name).toBe('projects/demo-onyx-tests/databases/(default)/documents/users/alice/userData/myList');
  expect(first.currentDocument).toEqual({updateTime: 'v1'});
  expect(sync.rows.map(r => r.mediaKey)).toEqual(['remote', 'local']);
  token = 'rotated';
  sync.update([entry('remote', 5, true)], true);
  await sync.flush();
  const request = call.mock.calls[2][1];
  expect(request.headers.Authorization).toBe('Bearer rotated');
  const fields = JSON.parse(request.body).writes[0].update.fields;
  expect(fields.updatedAt.timestampValue).toBeDefined();
  expect(JSON.parse(fields.payloadJson.stringValue)).toEqual(sync.rows);
  expect(call).toHaveBeenCalledTimes(3);
  sync.close();
});

test('offline edits survive remount, merge before upload, and never cross account boundaries', async () => {
  const call = jest.fn().mockRejectedValue(new Error('offline'));
  globalThis.fetch = call;
  const writer = new CloudDocument<MyListEntry>('a', 'myList', () => 'jwt', () => {});
  writer.update([entry('keep', 12)], true);
  await writer.flush();
  writer.close();
  call.mockResolvedValueOnce(response(200, doc([entry('other', 13)], 'fresh')))
    .mockResolvedValueOnce(committed('next'));
  const reopened = new CloudDocument<MyListEntry>('a', 'myList', () => 'jwt', () => {});
  await reopened.refresh();
  expect(reopened.rows.map(r => r.mediaKey)).toEqual(['other', 'keep']);
  const other = new CloudDocument<MyListEntry>('b', 'myList', () => undefined, () => {});
  await other.refresh();
  expect(other.rows).toEqual([]);
  other.close(); reopened.close();
});

test('continuous progress persists locally before a single timed upload and pause flushes the latest position', async () => {
  const call = jest.fn().mockResolvedValueOnce(response(404, {})).mockResolvedValue(committed('v'));
  globalThis.fetch = call;
  const sync = new CloudDocument<MyListEntry & {positionMs: number}>('alice', 'watchHistory', () => 'token', () => {});
  await sync.refresh();
  for (let i = 1; i <= 4; i++) {
    sync.update([{...entry('one', i), positionMs: i * 1000}]);
    await jest.advanceTimersByTimeAsync(4000);
    expect(call).toHaveBeenCalledTimes(1);
  }
  expect(JSON.parse((await AsyncStorage.getItem('gdstream.userData.alice.watchHistory'))!)[0].positionMs).toBe(4000);
  await jest.advanceTimersByTimeAsync(4000);
  expect(JSON.parse(call.mock.calls[1][1].body).writes[0].currentDocument).toEqual({exists: false});
  sync.update([{...entry('one', 5), positionMs: 5050}], true);
  await sync.flush();
  expect(call).toHaveBeenCalledTimes(3);
  sync.close();
});

test('a conflicting write re-reads the remote version and preserves both edits on retry', async () => {
  const call = jest.fn().mockResolvedValueOnce(response(404, {})).mockResolvedValueOnce(response(412, {}))
    .mockResolvedValueOnce(response(200, doc([entry('elsewhere', 7)], 'current')))
    .mockResolvedValueOnce(committed('final'));
  globalThis.fetch = call;
  const sync = new CloudDocument<MyListEntry>('alice', 'myList', () => 'token', () => {});
  await sync.refresh();
  sync.update([entry('here', 8)], true);
  await sync.flush();
  await jest.advanceTimersByTimeAsync(60000);
  expect(call).toHaveBeenCalledTimes(4);
  const write = JSON.parse(call.mock.calls[3][1].body).writes[0];
  expect(write.currentDocument).toEqual({updateTime: 'current'});
  expect(JSON.parse(write.update.fields.payloadJson.stringValue))
    .toEqual([entry('here', 8), entry('elsewhere', 7)]);
  sync.close();
});

test('a competing progress write preserves each newer track choice, including explicit Off', async () => {
  const source = {mediaKey: 'key', updatedAt: 50, mediaType: 'direct', filePath: '/0:/Movie.mkv', fileName: 'Movie.mkv',
    durationMs: 100000, positionMs: 40000, audioPref: {language: 'Tamil', updatedAt: 48},
    subtitlePref: {language: 'English', subtitleDisabled: false, updatedAt: 5}} as WatchEntry;
  const remote = {...source, updatedAt: 90, positionMs: 55000, audioPref: {language: 'English', updatedAt: 4},
    subtitlePref: {subtitleDisabled: true, updatedAt: 70}};
  const get = response(200, {fields: {payloadJson: {stringValue: JSON.stringify([remote])}}, updateTime: 'v3'});
  const call = jest.fn().mockResolvedValueOnce(get).mockResolvedValueOnce(committed('v4'));
  globalThis.fetch = call;
  await AsyncStorage.setItem('gdstream.userData.merge.watchHistory', JSON.stringify([source]));
  const sync = new CloudDocument<WatchEntry>('merge', 'watchHistory', () => 'test', () => {});
  await sync.refresh();
  const [result] = JSON.parse(JSON.parse(call.mock.calls[1][1].body).writes[0].update.fields.payloadJson.stringValue);
  expect(result).toMatchObject({updatedAt: 90, positionMs: 55000, audioPref: source.audioPref, subtitlePref: remote.subtitlePref});
  sync.close();
});
