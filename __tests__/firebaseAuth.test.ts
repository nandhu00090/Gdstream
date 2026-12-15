import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';
import { signInWithUsernamePassword, signOut, getDeviceUsage, verifyAndRefreshSession } from '../src/auth/firebaseAuth';

jest.mock('@react-native-async-storage/async-storage', () => {
  const values = new Map<string, string>();
  return {getItem: jest.fn(async (k: string) => values.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => { values.set(k, v); }),
    removeItem: jest.fn(async (k: string) => { values.delete(k); })};
});
const sessionKey = 'gdstream.firebase.session.v1';
// Opaque handles let tests check that only bridge output reaches AsyncStorage.
const records = new Map<string, string>();
const encryptSession = jest.fn(async (plaintext: string) => {
  const sealed = 'enc:v1:' + records.size;
  records.set(sealed, plaintext);
  return sealed;
});
const decryptSession = jest.fn(async (sealed: string) => {
  const plaintext = records.get(sealed);
  if (!plaintext) throw new Error('Invalid ciphertext');
  return plaintext;
});
const transport = jest.fn();
const native = jest.fn(async (_value: string | null) => {});
const auth = {localId: 'uid', idToken: 'first', refreshToken: 'r+&', expiresIn: '3600'};
const renewed = {user_id: 'uid', id_token: 'second', refresh_token: 'rotated', expires_in: '3600'};
const lock = (deviceId: string) => ({updateTime: '2026-12-10T01:00:00Z', fields: {deviceId: {stringValue: deviceId}}});
const reply = (status: number, body: unknown) => ({status, ok: status >= 200 && status < 300, json: async () => body});
const next = (status: number, body: unknown) => transport.mockResolvedValueOnce(reply(status, body));
const originalFetch = globalThis.fetch;
beforeEach(async () => {
  records.clear();
  NativeModules.SecurityVault = {setAuthToken: native, encryptSession, decryptSession};
  globalThis.fetch = transport;
  await AsyncStorage.removeItem("gdstream.firebase.session.v1");
  jest.clearAllMocks();
  transport.mockReset();
});
afterAll(() => { globalThis.fetch = originalFetch; });

test('normalizes usernames, creates the first device slot, then publishes the verified session', async () => {
  next(200, auth); next(404, {}); next(200, lock('tv'));
  const session = await signInWithUsernamePassword('  Nandhu ', 'secret', 'tv', 'Fire TV');
  const [sign, read, create] = transport.mock.calls;
  expect(JSON.parse(sign[1].body)).toEqual({email: 'nandhu@gdstream.app', password: 'secret', returnSecureToken: true});
  expect(read[0]).toMatch(/documents\/users\/uid$/);
  expect(create[0]).toMatch(/documents\/users\?documentId=uid$/);
  expect(create[1].headers.Authorization).toBe('Bearer first');
  expect(JSON.parse(create[1].body).fields).toEqual({devices:{arrayValue:{values:[{mapValue:{fields:{
    deviceId:{stringValue:'tv'}, deviceName:{stringValue:'Fire TV'},lastActiveAt:{timestampValue:expect.any(String)},
  }}}]}},username:{stringValue:'nandhu'}});
  expect(session.expiresAt).toBeGreaterThan(Date.now());
  expect(native).toHaveBeenLastCalledWith('first');
  expect(await AsyncStorage.getItem(sessionKey)).toBe('enc:v1:0');
  expect(encryptSession).toHaveBeenCalledWith(JSON.stringify(session));
});

function slots(ids: string[], max?: number) {
  return {updateTime:'version',fields:{devices:{arrayValue:{values:ids.map(id=>({mapValue:{fields:{
    deviceId:{stringValue:id}, deviceName:{stringValue:id}, lastActiveAt:{timestampValue:'2026-12-10T01:00:00Z'},
  }}}))}},...(max!==undefined && {maxDevices:{integerValue:String(max)}})}};
}
const login = () => signInWithUsernamePassword('user','pw','tv','Fire TV');
test('migrates the legacy slot and registers a second device with a conditional devices-only patch', async () => {
  next(200,auth); next(200,lock('phone')); next(200,{});
  const session=await login();
  const [url, options]=transport.mock.calls[2];
  expect(url).toContain('currentDocument.updateTime=');
  const fields=JSON.parse(options.body).fields;
  expect(Object.keys(fields)).toEqual(['devices']);
  expect(fields.devices.arrayValue.values.map((d:any)=>d.mapValue.fields.deviceId.stringValue)).toEqual(['phone','tv']);
  next(200,slots(['phone','tv']));
  await expect(getDeviceUsage(session)).resolves.toEqual({activeDeviceCount:2,maxDevices:2});
  next(200,slots(['phone','tv'])); next(200,{});
  await signOut();
  const released=JSON.parse(transport.mock.calls[5][1].body).fields;
  expect(Object.keys(released)).toEqual(['devices']);
  expect(released.devices.arrayValue.values).toHaveLength(1);
  expect(released.devices.arrayValue.values[0].mapValue.fields.deviceId.stringValue).toBe('phone');
});

test.each([undefined, 1, 3])('enforces admin/default device limit %s', async max => {
  const ids=Array.from({length:max ?? 2},(_,i)=>String(i));
  next(200,auth); next(200,slots(ids,max));
  await expect(login()).rejects.toThrow(`${max ?? 2}-device limit. Sign out on another device first.`);
  expect(transport).toHaveBeenCalledTimes(2);
});
test('respects an increased limit and rechecks capacity if two devices race for the last slot', async () => {
  next(200,auth); next(200,slots(['a','b'],3)); next(200,{});
  await login();
  expect(JSON.parse(transport.mock.calls[2][1].body).fields.devices.arrayValue.values).toHaveLength(3);
  expect(transport.mock.calls[2][1].body).not.toContain('maxDevices');
  next(200,auth); next(200,slots(['a'])); next(400,{error:{status:'FAILED_PRECONDITION'}});
  next(200,slots(['a','winner']));
  await expect(login()).rejects.toThrow('2-device limit');
});
test('signed-out legacy device is not resurrected from the retained scalar field', async () => {
  next(200,auth); next(200,{...lock('old'),fields:{...lock('old').fields,devices:{arrayValue:{}}}}); next(200,{});
  await login();
  expect(transport.mock.calls[2][1].body).not.toContain('old');
});

async function signedIn() {
  next(200, auth); next(200, lock('tv')); next(200,{});
  await signInWithUsernamePassword('user', 'pw', 'tv', 'Fire TV');
  transport.mockClear(); native.mockClear();
}
test('concurrent verifications share one refresh and recheck the binding with the new token', async () => {
  await signedIn();
  next(200, renewed); next(200, lock('tv')); next(200,{});
  const [a,b] = await Promise.all([verifyAndRefreshSession('tv'), verifyAndRefreshSession('tv')]);
  expect(a).toEqual(b);
  expect(a?.refreshToken).toBe('rotated');
  expect(transport.mock.calls[0][1].body).toBe('grant_type=refresh_token&refresh_token=r%2B%26');
  expect(transport.mock.calls[1][1].headers.Authorization).toBe('Bearer second');
  expect(native.mock.calls).toEqual([['second']]);
});
test.each(['USER_DISABLED','TOKEN_EXPIRED','INVALID_REFRESH_TOKEN','DEVICE_CHANGED','LOCK_REMOVED'])('invalidates stored and native sessions on %s', async code => {
  await signedIn();
  if (code === 'DEVICE_CHANGED' || code === 'LOCK_REMOVED') {
    next(200, renewed); next(code === 'DEVICE_CHANGED' ? 200 : 404, slots(['other','second']));
  } else next(400, {error: {message: code}});
  await expect(verifyAndRefreshSession('tv')).rejects.toThrow();
  expect(native.mock.calls).toEqual([[null]]);
  expect(await verifyAndRefreshSession('tv')).toBeNull();
});
test('offline lock check retains rotated refresh credentials and keeps the previously verified session', async () => {
  await signedIn();
  next(200, renewed); transport.mockRejectedValueOnce(new Error('offline'));
  await expect(verifyAndRefreshSession('tv')).resolves.toMatchObject({idToken: 'first', retryVerification: true});
  expect(native.mock.calls).toEqual([['first']]);
  next(200, renewed); next(200, lock('tv')); next(200,{});
  await verifyAndRefreshSession('tv');
  expect(transport.mock.calls[2][1].body).toContain('refresh_token=rotated');
});
test('logout while the lock read is pending prevents late publication', async () => {
  await signedIn();
  next(200, renewed);
  let started!: () => void;
  const reading = new Promise<void>(resolve => { started = resolve; });
  let finish!: () => void;
  transport.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve(reply(200, lock('tv'))); started();
  }));
  const refresh = verifyAndRefreshSession('tv');
  await reading; next(200,slots(['tv'])); next(200,{}); await signOut(); finish();
  await expect(refresh).rejects.toThrow('Session changed');
  expect(native.mock.calls).toEqual([[null]]);
  expect(await verifyAndRefreshSession('tv')).toBeNull();
});

test('legacy login is sealed before going online and survives a failed refresh', async () => {
  const legacy = JSON.stringify({uid: 'uid', username: 'user', refreshToken: 'old', idToken: 'original', expiresAt: 1});
  await AsyncStorage.setItem(sessionKey, legacy);
  transport.mockRejectedValueOnce(new Error('offline'));
  await expect(verifyAndRefreshSession('tv')).rejects.toThrow('connection');
  expect(records.get('enc:v1:0')).toBe(legacy);
  expect(await AsyncStorage.getItem(sessionKey)).toBe('enc:v1:0');
  expect(encryptSession.mock.invocationCallOrder[0]).toBeLessThan(transport.mock.invocationCallOrder[0]);
  next(200, renewed); next(200, lock('tv')); next(200, {});
  await expect(verifyAndRefreshSession('tv')).resolves.toMatchObject({uid: 'uid', idToken: 'second'});
  expect(decryptSession).toHaveBeenCalledWith('enc:v1:0');
  expect(native).toHaveBeenLastCalledWith('second');
  expect(await AsyncStorage.getItem(sessionKey)).toBe('enc:v1:2');
  next(200, slots(['tv'])); next(200, {});
  await signOut();
  expect(decryptSession).toHaveBeenLastCalledWith('enc:v1:2');
  expect(await AsyncStorage.getItem(sessionKey)).toBeNull();
  expect(native).toHaveBeenLastCalledWith(null);
});

test.each(['enc:v1:bad-tag', 'enc:v2:unknown', 'invalid-json'])('unreadable session %s fails closed', async raw => {
  await AsyncStorage.setItem(sessionKey, raw);
  await expect(verifyAndRefreshSession('tv')).resolves.toBeNull();
  expect(await AsyncStorage.getItem(sessionKey)).toBeNull();
  expect(native).toHaveBeenLastCalledWith(null);
  expect(transport).not.toHaveBeenCalled();
});

test('encryption failure never writes a plaintext session or publishes a native login', async () => {
  encryptSession.mockRejectedValueOnce(new Error('Unavailable'));
  next(200, auth); next(200, lock('tv')); next(200, {});
  await expect(login()).rejects.toThrow('Unavailable');
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(native).not.toHaveBeenCalledWith('first');
});

test('sign-out renewal retains only encrypted rotated credentials if device release is offline', async () => {
  records.set('enc:v1:expired', JSON.stringify({uid: 'uid', username: 'user', deviceId: 'tv',
    idToken: 'first', refreshToken: 'old', expiresAt: 1}));
  await AsyncStorage.setItem(sessionKey, 'enc:v1:expired');
  next(200, renewed); transport.mockRejectedValueOnce(new Error('offline'));
  await expect(signOut()).rejects.toThrow('connection');
  expect(await AsyncStorage.getItem(sessionKey)).toBe('enc:v1:1');
  expect(records.get('enc:v1:1')).toContain('rotated');
});

test('successful explicit logout clears only this account’s persisted PIN cooldowns', async () => {
  await signedIn();
  const {checkProfilePin, pinLockedUntil} = require('../src/profiles/pinAttempts');
  for (const uid of ['uid', 'other']) {
    for (let i = 0; i < 5; i++) await checkProfilePin(uid, 'one', '1111', 'invalid');
  }
  expect(await pinLockedUntil('uid', 'one')).toBeGreaterThan(Date.now());
  next(200, slots(['tv'])); next(200, {});
  await signOut();
  expect(await pinLockedUntil('uid', 'one')).toBe(0);
  expect(await pinLockedUntil('other', 'one')).toBeGreaterThan(Date.now());
});

test('only shares the sealed verified session with the push registration bridge', async () => {
  const sync = jest.fn();
  NativeModules.SecurityVault.syncPushSession = sync;
  next(200, auth); next(200, lock('tv')); next(200, {});
  await login();
  expect(sync).toHaveBeenCalledWith(await AsyncStorage.getItem(sessionKey));
  expect(sync.mock.calls[0][0]).toMatch(/^enc:v1:/);
  next(200, lock('tv')); next(200, {});
  await signOut();
  expect(native).toHaveBeenLastCalledWith(null);
  expect(sync).toHaveBeenCalledTimes(1);
});

test.each([408, 429, 503])('HTTP %i keeps same-device access and never republishes expired tokens', async status => {
  await signedIn();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 3601000);
  const publish = NativeModules.SecurityVault.publishPlaybackSession = jest.fn();
  try {
    next(status, {});
    await expect(verifyAndRefreshSession('tv')).resolves.toMatchObject({idToken: '', retryVerification: true});
    expect(publish).toHaveBeenCalledWith(null, expect.any(Number), expect.any(Number));
    expect(native).not.toHaveBeenCalled();
    next(200, renewed); next(200, lock('tv')); next(200,{});
    await expect(verifyAndRefreshSession('tv')).resolves.toMatchObject({idToken: 'second'});
  } finally { clock.mockRestore(); }
});

test.each([401,403])('HTTP %i invalidates the saved session even without a JSON reason', async status => {
  await signedIn(); next(status, {});
  await expect(verifyAndRefreshSession('tv')).rejects.toThrow();
  expect(native).toHaveBeenCalledWith(null);
  expect(await AsyncStorage.getItem(sessionKey)).toBeNull();
});

test('an offline session cannot cross devices or outlive the grace period', async () => {
  await signedIn();
  transport.mockRejectedValueOnce(new Error('offline'));
  await expect(verifyAndRefreshSession('different')).rejects.toThrow('connection');
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 26 * 3600000);
  try {
    transport.mockRejectedValueOnce(new Error('offline'));
    await expect(verifyAndRefreshSession('tv')).rejects.toThrow('connection');
    expect(native).toHaveBeenLastCalledWith(null);
  } finally { clock.mockRestore(); }
});
