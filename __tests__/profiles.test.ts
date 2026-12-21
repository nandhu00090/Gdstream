const { performance } = require('node:perf_hooks');
const { pbkdf2Sync, webcrypto } = require('crypto');
import AsyncStorage from '@react-native-async-storage/async-storage';
import { writeDebugLog } from '../src/utils/debugMode';
import { NativeModules } from 'react-native';
import { ProfileStore, PROFILE_AVATARS, hashProfilePin, verifyProfilePin } from '../src/profiles/profileStorage';
import { profileFirestore } from '../testUtils/profileFirestore';
import type { WatchEntry } from '../src/auth/cloudSync';

jest.mock('../src/utils/debugMode', () => ({writeDebugLog: jest.fn()}));
jest.mock('@react-native-async-storage/async-storage', () => {
  const disk = new Map<string, string>();
  return {
    getItem: async (k: string) => disk.get(k) ?? null,
    getAllKeys: async () => [...disk.keys()],
    getMany: async (keys: string[]) => Object.fromEntries(keys.map(k => [k, disk.get(k) ?? null])),
    setItem: async (k: string, v: string) => {
      disk.set(k, v);
    },
    clear: async () => disk.clear(),
    removeItem: async (k: string) => disk.delete(k),
  };
});

const cloud = profileFirestore();
const {docs, commits} = cloud;
const originalFetch = globalThis.fetch;
const oldCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
let offline = false;
const stores: ProfileStore[] = [];
const store = (uid = 'viewer') => {
  const s = new ProfileStore(uid, () => 'token');
  stores.push(s);
  return s;
};
const key = (path: string) => 'users/viewer/' + path;
const json = (path: string) => JSON.parse(docs.get(key(path))?.fields.payloadJson.stringValue || 'null');
function put(path: string, data: unknown) {
  cloud.put(key(path), data);
}
const list = (mediaKey: string, updatedAt: number, reaction?: string) => ({
  mediaKey,
  updatedAt,
  deleted: false,
  reaction,
});
function history(mediaKey: string, positionMs: number, updatedAt: number): WatchEntry {
  return {
    mediaKey,
    filePath: '/0:/' + mediaKey,
    fileName: mediaKey,
    title: mediaKey,
    positionMs,
    durationMs: 100000,
    progressPct: positionMs / 1000,
    updatedAt,
    mediaType: 'direct',
    streamUrl: '',
    sourceSize: 0,
    isSeries: false,
    episodeLabel: '',
    archiveEntryName: '',
    archiveEntryPath: '',
    selectedTitleId: '',
    playlistId: '',
    vobGroup: '',
    posterUrl: '',
    backdropUrl: '',
  };
}
beforeEach(async () => {
  await AsyncStorage.clear();
  docs.clear();
  commits.length = 0;
  offline = false;
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  NativeModules.VideoPlayerManager = { getAllWatchProgress: async () => ({ times: { 'old.mkv': 12 } }) };
  globalThis.fetch = jest.fn(async (input, opts) => {
    if (offline) throw new Error('offline');
    return cloud.fetch(input, opts);
  });
});
afterEach(() => {
  stores.splice(0).forEach(s => s.close());
  if (oldCrypto) Object.defineProperty(globalThis, 'crypto', oldCrypto);
  else Reflect.deleteProperty(globalThis, 'crypto');
  globalThis.fetch = originalFetch;
  jest.useRealTimers();
});

test('first profile atomically merges cloud, disk, old filename progress and reactions, and restores after reinstall', async () => {
  put('userData/myList', [list('cloud', 3, 'Fire'), list('removed', 1)]);
  put('userData/watchHistory', [history('movie', 35000, 3)]);
  await AsyncStorage.setItem('gdstream.legacyHistoryOwner', 'viewer');
  await AsyncStorage.setItem('gdstream_watchlist_v1', JSON.stringify({ legacy: true }));
  await AsyncStorage.setItem(
    'gdstream.userData.viewer.myList',
    JSON.stringify([list('disk', 4, 'Loved'), { ...list('removed', 4), deleted: true }]),
  );
  await AsyncStorage.setItem(
    'gdstream.userData.viewer.watchHistory',
    JSON.stringify([history('movie', 28000, 2)]),
  );
  const one = store();
  expect(await one.hasLegacyUserData()).toBe(true);
  const id = await one.createProfile('  First  ');
  await one.flush();
  expect(commits.filter(w => w.length)).toHaveLength(1);
  expect(commits[0].filter(w => w.update).map(w => w.update!.name.split('/').pop()).sort()).toEqual([id, 'profileMeta'].sort());
  const first = json('profiles/' + id);
  expect(first.name).toBe('First');
  expect(
    first.myList
      .filter((e: any) => !e.deleted)
      .map((e: any) => e.mediaKey)
      .sort(),
  ).toEqual(['cloud', 'disk', 'legacy']);
  expect(first.myList.find((e: any) => e.mediaKey === 'disk').reaction).toBe('Loved');
  expect(first.continueWatching).toEqual([history('movie', 35000, 3)]);
  expect(first.resume['old.mkv'].seconds).toBe(12);
  expect(json('userData/profileMeta').legacyMigrationDone).toBe(true);
  const second = await one.createProfile('Second');
  await one.flush();
  expect(json('profiles/' + second)).toMatchObject({ myList: [], continueWatching: [], resume: {} });
  await one.updateProfile(second, { avatarId: PROFILE_AVATARS[2].id, preferences: { preferredAudioLang: 'ta' } });
  await one.flush();
  one.close();
  await AsyncStorage.clear();
  const restored = store();
  await restored.hydrateProfilesFromCloud('viewer');
  expect(restored.getSnapshot().profiles[0]).toEqual(first);
  expect(await restored.hasLegacyUserData()).toBe(false);
  await restored.switchActiveProfile(second);
  expect(restored.getSnapshot().activeProfile).toMatchObject({
    preferences: { preferredAudioLang: 'ta' },
    myList: [],
  });
  restored.updateRows(second, { myList: [list('mine', 8)] }, true);
  await restored.flush();
  await restored.switchActiveProfile(id);
  expect(restored.getSnapshot().activeProfile?.myList.some(row => row.mediaKey === 'mine')).toBe(false);
  await restored.deleteProfile(second);
  await restored.flush();
  expect(json('profiles/' + second)).toBeNull();
  await expect(restored.deleteProfile(id)).rejects.toThrow('one profile');
});

test('offline journal survives process death and retries incomplete first migration against live cloud data', async () => {
  put('userData/myList', [list('remote', 3)]);
  offline = true;
  const old = store();
  await old.hydrateProfilesFromCloud();
  const id = await old.createProfile('Offline');
  await old.flush();
  old.updateRows(id, { myList: [list('local', 5, 'Loved')] }, true);
  await old.flush();
  old.close();
  const next = store();
  await next.hydrateProfilesFromCloud();
  expect(next.getSnapshot().activeProfile?.myList[0].reaction).toBe('Loved');
  offline = false;
  await next.hydrateProfilesFromCloud();
  expect(json('profiles/' + id).myList.map((r: any) => r.mediaKey)).toEqual(['local', 'remote']);
  const before = commits.length;
  await next.hydrateProfilesFromCloud();
  expect(commits).toHaveLength(before);
});

test('docked checkpoints persist and sync silently until expansion or a real profile change', async () => {
  jest.useFakeTimers();
  const s = store();
  const id = await s.createProfile('One');
  await s.flush();
  const notify = jest.fn();
  const unsubscribe = s.subscribe(notify);
  const initial = s.getSnapshot();
  s.updateRows(id, {continueWatching: [history('film', 17000, 1)]}, false, true);
  expect(s.watchRows(id)?.[0].positionMs).toBe(17000);
  expect(s.getSnapshot()).toBe(initial);
  await jest.advanceTimersByTimeAsync(30000);
  expect(json('profiles/' + id).continueWatching[0].positionMs).toBe(17000);
  expect(notify).not.toHaveBeenCalled();
  s.publishCheckpoint();
  expect(s.getSnapshot().activeProfile?.continueWatching[0].positionMs).toBe(17000);
  expect(notify).toHaveBeenCalledTimes(1);
  s.updateRows(id, {continueWatching: [history('film', 29000, 2)]}, false, true);
  s.updateRows(id, {myList: [list('show', 8)]});
  expect(notify).toHaveBeenCalledTimes(2);
  expect(s.getSnapshot().activeProfile?.continueWatching[0].positionMs).toBe(29000);
  unsubscribe();
});

test('playback updates are local immediately, coalesce for 30s and flush on exit/switch', async () => {
  jest.useFakeTimers();
  const s = store();
  const id = await s.createProfile('One');
  const b = await s.createProfile('Two');
  await s.flush();
  commits.length = 0;
  for (let i = 0; i < 30; i++) {
    s.updateRows(id, { continueWatching: [history('film', i * 1000, i)] });
    expect(s.getSnapshot().activeProfile?.continueWatching[0].positionMs).toBe(i * 1000);
    await jest.advanceTimersByTimeAsync(1000);
  }
  expect(commits).toHaveLength(1);
  expect(json('profiles/' + id).continueWatching[0].positionMs).toBe(29000);
  s.updateRows(id, { continueWatching: [history('film', 31000, 31)] }, true);
  await s.flush();
  expect(json('profiles/' + id).continueWatching[0].positionMs).toBe(31000);
  s.updateRows(id, { continueWatching: [history('film', 34000, 34)] });
  await s.switchActiveProfile(b);
  await s.flush();
  expect(json('profiles/' + id).continueWatching[0].positionMs).toBe(34000);
  expect(s.getSnapshot().activeProfile?.continueWatching).toEqual([]);
});

test('PIN lifecycle, routing and remembered selection survive restart without storing a PIN in plaintext', async () => {
  const s = store();
  expect(s.getLaunchProfileRoute()).toBe('create-first');
  const a = await s.createProfile('One');
  expect(s.getLaunchProfileRoute()).toBe('home');
  const b = await s.createProfile('Two');
  expect(s.getLaunchProfileRoute()).toBe('picker');
  await s.switchActiveProfile(b);
  await s.setRememberLastProfile(true);
  expect(s.getLaunchProfileRoute()).toBe('home');
  await s.setProfilePin(b, '0735');
  expect(s.getLaunchProfileRoute()).toBe('picker');
  await expect(s.changeProfilePin(b, '5555', '2345')).rejects.toThrow('Incorrect');
  await s.changeProfilePin(b, '0735', '2345');
  expect(await s.verifyProfilePin(b, '0735')).toBe(false);
  await s.flush();
  s.close();
  const again = store();
  await again.hydrateLocal();
  expect(again.getSnapshot()).toMatchObject({
    activeProfileId: b,
    activeProfile: null,
    rememberLastProfile: true,
  });
  await expect(again.switchActiveProfile(b)).rejects.toThrow('Incorrect');
  await again.switchActiveProfile(b, '2345');
  await again.removeProfilePin(b, '2345');
  expect(again.getLaunchProfileRoute()).toBe('home');
  await again.switchActiveProfile(a);
  await expect(again.createProfile('   ')).rejects.toThrow('name');
  await expect(again.createProfile('x'.repeat(21))).rejects.toThrow('name');
  await expect(again.createProfile('Name', 'bad')).rejects.toThrow('avatar');
  expect(PROFILE_AVATARS).toHaveLength(20);
  await expect(hashProfilePin('123')).rejects.toThrow('four-digit');
});
const pinSalt = '0123456789abcdef0123456789abcdef';
const legacyHash = (pin: string) =>
  'pbkdf2-sha256$100000$' + pinSalt + '$' + pbkdf2Sync(pin, pinSalt, 100000, 32, 'sha256').toString('hex');

test('fast v2 profiles agree across crypto engines and verify in milliseconds without WebCrypto', async () => {
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
  const expected = 'v2:' + pinSalt + ':' + pbkdf2Sync('0192', pinSalt, 128, 32, 'sha256').toString('hex');
  expect(await hashProfilePin('0192', pinSalt)).toBe(expected);
  const elapsed: number[] = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    expect(await hashProfilePin('0192', pinSalt)).toBe(expected);
    expect(await verifyProfilePin('0192', expected)).toBe(true);
    expect(await verifyProfilePin('9192', expected)).toBe(false);
    elapsed.push(performance.now() - start);
  }
  expect(elapsed.sort((a,b) => a-b)[2]).toBeLessThan(50);
  Object.defineProperty(globalThis, 'crypto', {value:webcrypto, configurable:true});
  expect(await verifyProfilePin('0192', expected)).toBe(true);
  expect(await hashProfilePin('0192')).not.toBe(await hashProfilePin('0192'));
  expect(await verifyProfilePin('0192', 'v2:malformed')).toBe(false);
});

test('a legacy PIN verifies on the JS fallback and upgrades only after successful authentication', async () => {
  const old = legacyHash('0192');
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
  expect(await verifyProfilePin('0192', old)).toBe(true);
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  const s = store();
  const id = await s.createProfile('Legacy');
  await s.flush();
  const path = 'profiles/'+id;
  put(path, {...json(path), pinHash:old});
  await s.hydrateProfilesFromCloud();
  await expect(s.switchActiveProfile(id,'0000')).rejects.toThrow('Incorrect');
  expect(s.getSnapshot().profiles[0].pinHash).toBe(old);
  await s.switchActiveProfile(id, '0192');
  const next = s.getSnapshot().activeProfile?.pinHash;
  expect(next).toBe(await hashProfilePin('0192',pinSalt));
  await s.flush();
  expect(json(path).pinHash).toBe(next);
  const restored = store();
  await restored.hydrateLocal();
  expect(restored.getSnapshot().activeProfile).toBeNull();
  await restored.switchActiveProfile(id,'0192');
  expect(restored.getSnapshot().activeProfile?.id).toBe(id);
}, 30000);

test('create, edit and activate a locked profile while its Firestore write is still pending',async()=>{
  const fetchCloud = globalThis.fetch;
  let resume!:()=>void;
  const suspended = new Promise<void>(r=>{resume=r;});
  globalThis.fetch = async (...args) => {await suspended; return fetchCloud(...args);};
  const s=store();
  try {
    const id=await s.createProfile('First', PROFILE_AVATARS[0].id,'0314');
    await s.updateProfile(id,{name:'Nisha'});
    await s.switchActiveProfile(id,'0314');
    expect(s.getSnapshot().activeProfile?.name).toBe('Nisha');
    expect(await AsyncStorage.getItem('gdstream.profiles.v1.viewer')).toContain('Nisha');
    expect(commits).toHaveLength(0);
    resume();
    await s.flush();
    expect(json('profiles/'+id)).toMatchObject({name:'Nisha',pinHash:expect.stringMatching(/^v2:/)});
  } finally {resume();}
});

test('concurrent first creates share a single migration and simultaneous fifth-slot claims respect capacity', async () => {
  put('userData/myList', [list('heirloom', 3)]);
  const a = store(),
    b = store();
  await Promise.all([a.createProfile('Left'), b.createProfile('Right')]);
  await Promise.all([a.flush(), b.flush()]);
  await a.hydrateProfilesFromCloud();
  expect(
    a
      .getSnapshot()
      .profiles.map(p => p.myList.length)
      .sort(),
  ).toEqual([0, 1]);
  await a.createProfile('Three');
  await a.createProfile('Four');
  await a.flush();
  await b.hydrateProfilesFromCloud();
  await Promise.all([a.createProfile('Five'), b.createProfile('Racing five')]);
  await Promise.all([a.flush(), b.flush()]);
  await a.hydrateProfilesFromCloud();
  expect(a.getSnapshot().profiles).toHaveLength(5);
  await expect(a.createProfile('Six')).rejects.toThrow('five');
});

test('a second installation contributes its unsynced legacy progress only to the original first profile', async () => {
  const firstDevice = store();
  const first = await firstDevice.createProfile('Owner');
  const second = await firstDevice.createProfile('Guest');
  await firstDevice.flush();
  firstDevice.close();
  await AsyncStorage.clear();
  await AsyncStorage.setItem(
    'gdstream.userData.viewer.watchHistory',
    JSON.stringify([history('local-only', 19000, 8)]),
  );
  const other = store();
  await other.hydrateProfilesFromCloud();
  expect(json('profiles/' + first).continueWatching).toEqual([history('local-only', 19000, 8)]);
  expect(json('profiles/' + second).continueWatching).toEqual([]);
  const before = commits.length;
  await other.hydrateProfilesFromCloud();
  expect(commits).toHaveLength(before);
});

test('concurrent writes from two devices keep newer progress and independent My List edits', async () => {
  const a = store();
  const id = await a.createProfile('Shared');
  await a.flush();
  const b = store();
  await b.hydrateProfilesFromCloud();
  a.updateRows(id, { myList: [list('movie', 10, 'Fire')], continueWatching: [history('film', 55000, 20)] });
  b.updateRows(id, { myList: [list('show', 12, 'Loved')], continueWatching: [history('film', 40000, 15)] });
  await Promise.all([a.flush(), b.flush()]);
  expect(json('profiles/' + id).continueWatching).toEqual([history('film', 55000, 20)]);
  expect(json('profiles/' + id).myList.map((r: any) => r.reaction)).toEqual(['Loved', 'Fire']);
});

test('writes sanitized profile payloads to the authenticated account and acknowledges them before clearing the journal', async () => {
  const s = store('other-account');
  const id = await s.createProfile('New viewer');
  await s.updateProfile(id, { preferences: { preferredAudioLang: 'ta', preferredSubtitleLang: undefined } });
  s.updateRows(id, { myList: [list('film', 9, undefined)] }, true);
  await s.flush();
  const path = 'users/other-account/profiles/' + id;
  const document = docs.get(path)!;
  expect(document.name).toMatch(new RegExp('/documents/' + path + '$'));
  const profile = JSON.parse(document.fields.payloadJson.stringValue);
  expect(profile.pinHash).toBeNull();
  expect(profile.preferences).toEqual({ preferredAudioLang: 'ta' });
  expect(profile.myList[0]).not.toHaveProperty('reaction');
  expect([...docs.keys()].every(k => k.startsWith('users/other-account/'))).toBe(true);
  expect(
    jest
      .mocked(globalThis.fetch)
      .mock.calls.every(
        ([, init]) => (init?.headers as Record<string, string>).Authorization === 'Bearer token',
      ),
  ).toBe(true);
  expect(JSON.parse((await AsyncStorage.getItem('gdstream.profiles.v1.other-account'))!).pending).toEqual([]);
});

test('startup repairs an empty profiles collection from the durable base even without pending mutations', async () => {
  const first = store();
  const id = await first.createProfile('Device one');
  await first.updateProfile(id, { preferences: { preferredAudioLang: 'ta' } });
  first.updateRows(
    id,
    { myList: [list('movie', 3, 'Loved')], continueWatching: [history('series', 32000, 8)] },
    true,
  );
  await first.flush();
  const second = await first.createProfile('Also local');
  await first.flush();
  const original = json('profiles/' + id);
  first.close();
  docs.clear();
  put('userData/profileMeta', { ids: [id], legacyMigrationDone: true, firstProfileId: id });

  const device = store();
  await device.hydrateProfilesFromCloud();
  expect(json('profiles/' + id)).toEqual(original);
  expect(json('profiles/' + second).name).toBe('Also local');
  expect(json('userData/profileMeta').ids).toEqual([id, second]);

  // Merge newer profile metadata in either direction and keep independently updated rows.
  put('profiles/' + id, {
    ...original,
    updatedAt: 1,
    name: 'Older remote',
    myList: [list('remote-film', 20, 'Fire')],
    continueWatching: [],
  });
  put('profiles/' + second, {
    ...json('profiles/' + second),
    name: 'Newer remote',
    updatedAt: Date.now() + 1000,
  });
  await device.hydrateProfilesFromCloud();
  expect(json('profiles/' + id)).toMatchObject({
    name: 'Device one',
    continueWatching: original.continueWatching,
  });
  expect(json('profiles/' + id).myList.map((r: any) => r.reaction)).toEqual(['Fire', 'Loved']);
  expect(device.getSnapshot().profiles.find(p => p.id === second)?.name).toBe('Newer remote');
  const count = commits.length;
  await device.hydrateProfilesFromCloud();
  expect(commits).toHaveLength(count);
});

test('a stale device cannot resurrect a profile deleted on another device during startup backfill', async () => {
  const a = store();
  await a.createProfile('Owner');
  const gone = await a.createProfile('Remove');
  await a.flush();
  const b = store();
  await b.hydrateProfilesFromCloud();
  await a.deleteProfile(gone);
  await a.flush();
  await b.hydrateProfilesFromCloud();
  expect(json('profiles/' + gone)).toBeNull();
  expect(b.getSnapshot().profiles.map(p => p.name)).toEqual(['Owner']);
});

test('logs the Firestore rejection, keeps the failed save on disk, and retries after restart', async () => {
  const s = store();
  const original = globalThis.fetch;
  globalThis.fetch = (input, opts) =>
    String(input).endsWith(':commit')
      ? Promise.resolve(
          new Response(
            JSON.stringify({
              error: { status: 'PERMISSION_DENIED', message: 'Profile write rejected by policy' },
            }),
            { status: 403 },
          ),
        )
      : original(input, opts);
  const id = await s.createProfile('Still local');
  await s.flush();
  expect(writeDebugLog).toHaveBeenCalledWith(
    'PROFILE_SYNC',
    expect.stringContaining('403 PERMISSION_DENIED: Profile write rejected by policy'),
  );
  expect(json('profiles/' + id)).toBeNull();
  const cached = JSON.parse((await AsyncStorage.getItem('gdstream.profiles.v1.viewer'))!);
  expect(cached.pending).toContainEqual(expect.objectContaining({ kind: 'create', id }));
  s.close();
  globalThis.fetch = original;
  await store().hydrateProfilesFromCloud();
  expect(json('profiles/' + id)?.name).toBe('Still local');
});

test('readable cloud profiles remain usable while a rejected index repair is waiting to retry', async () => {
  const device = store();
  const id = await device.createProfile('Synced viewer');
  await device.flush();
  device.close();
  docs.delete(key('userData/profileMeta'));
  await AsyncStorage.clear();
  const original = globalThis.fetch;
  globalThis.fetch = (url, opts) =>
    String(url).endsWith(':commit')
      ? Promise.resolve(
          new Response(
            JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: 'Index read-only' } }),
            { status: 403 },
          ),
        )
      : original(url, opts);
  const fresh = store();
  await fresh.hydrateProfilesFromCloud();
  expect(fresh.getSnapshot().activeProfile?.id).toBe(id);
  expect(fresh.getSnapshot().syncError).toContain('Index read-only');
  globalThis.fetch = original;
  await fresh.hydrateProfilesFromCloud();
  expect(json('userData/profileMeta').ids).toEqual([id]);
  expect(fresh.getSnapshot().syncError).toBeNull();
});

test('failed optimistic creation rereads a concurrently changed legacy document before marking migration complete', async () => {
  const original = globalThis.fetch;
  let first = true;
  globalThis.fetch = (url, opts) => {
    if (first && String(url).endsWith(':commit')) {
      first = false;
      put('userData/myList', [list('added-during-create', 14, 'Fire')]);
    }
    return original(url, opts);
  };
  const device = store();
  const id = await device.createProfile('One');
  await device.flush();
  expect(json('profiles/' + id).myList).toEqual([list('added-during-create', 14, 'Fire')]);
  expect(commits).toHaveLength(1);
});

test('PIN cooldown survives store reloads and escalates across switch, edit and verification', async () => {
  const a = store();
  const id = await a.createProfile('Protected', PROFILE_AVATARS[0].id, '4821');
  const other = await a.createProfile('Other', PROFILE_AVATARS[1].id, '7531');
  await a.flush();
  const now = jest.spyOn(Date, 'now');
  let clock = Date.now();
  now.mockImplementation(() => clock);
  try {
    await Promise.all(Array.from({length: 4}, () => a.verifyProfilePin(id, '1111')));
    expect(await a.pinLockedUntil(id)).toBe(0);
    await expect(a.switchActiveProfile(id, '2222')).rejects.toThrow('Incorrect');
    expect(await a.pinLockedUntil(id)).toBe(clock + 30_000);
    a.close();
    const b = store();
    await b.hydrateLocal();
    expect(await b.verifyProfilePin(id, '4821')).toBe(false);
    expect(await b.verifyProfilePin(other, '7531')).toBe(true);
    await expect(b.removeProfilePin(id, '4821')).rejects.toThrow('Incorrect');
    clock += 30_000;
    await expect(b.changeProfilePin(id, '1111', '1234')).rejects.toThrow('Incorrect');
    expect(await b.pinLockedUntil(id)).toBe(clock + 120_000);
    clock += 120_000;
    expect(await b.verifyProfilePin(id, '4444')).toBe(false);
    expect(await b.pinLockedUntil(id)).toBe(clock + 300_000);
    clock += 300_000;
    expect(await b.verifyProfilePin(id, '4821')).toBe(true);
    expect(await b.verifyProfilePin(id, '1111')).toBe(false);
    expect(await b.pinLockedUntil(id)).toBe(0);
  } finally {
    now.mockRestore();
  }
});
