import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';
import { signInWithUsernamePassword, signOut, verifyAndRefreshSession } from '../src/auth/firebaseAuth';

jest.mock('@react-native-async-storage/async-storage', () => {
  const values = new Map<string, string>();
  return {getItem: jest.fn(async (k: string) => values.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => { values.set(k, v); }),
    removeItem: jest.fn(async (k: string) => { values.delete(k); })};
});
const transport = jest.fn();
const native = jest.fn(async (_value: string | null) => {});
const auth = {localId: 'uid', idToken: 'first', refreshToken: 'r+&', expiresIn: '3600'};
const renewed = {user_id: 'uid', id_token: 'second', refresh_token: 'rotated', expires_in: '3600'};
const lock = (deviceId: string) => ({fields: {deviceId: {stringValue: deviceId}}});
const reply = (status: number, body: unknown) => ({status, ok: status >= 200 && status < 300, json: async () => body});
const next = (status: number, body: unknown) => transport.mockResolvedValueOnce(reply(status, body));
const originalFetch = globalThis.fetch;
beforeEach(async () => {
  NativeModules.SecurityVault = {setAuthToken: native};
  globalThis.fetch = transport;
  await signOut();
  jest.clearAllMocks();
  transport.mockReset();
});
afterAll(() => { globalThis.fetch = originalFetch; });

test('normalizes usernames, creates an immutable first binding, then publishes the verified session', async () => {
  next(200, auth); next(404, {}); next(200, lock('tv'));
  const session = await signInWithUsernamePassword('  Nandhu ', 'secret', 'tv', 'Fire TV');
  const [sign, read, create] = transport.mock.calls;
  expect(JSON.parse(sign[1].body)).toEqual({email: 'nandhu@gdstream.app', password: 'secret', returnSecureToken: true});
  expect(read[0]).toMatch(/documents\/users\/uid$/);
  expect(create[0]).toMatch(/documents\/users\?documentId=uid$/);
  expect(create[1].headers.Authorization).toBe('Bearer first');
  expect(JSON.parse(create[1].body).fields).toEqual({deviceId: {stringValue: 'tv'}, deviceModel: {stringValue: 'Fire TV'}, username: {stringValue: 'nandhu'}});
  expect(session.expiresAt).toBeGreaterThan(Date.now());
  expect(native).toHaveBeenLastCalledWith('first');
  expect(await AsyncStorage.getItem('gdstream.firebase.session.v1')).toBe(JSON.stringify(session));
});

test.each([200, 409, 403])('another device owns the binding, including a racing create (%i)', async code => {
  next(200, auth);
  if (code !== 200) { next(404, {}); next(code, {}); }
  next(200, lock('other'));
  await expect(signInWithUsernamePassword('Mixed@Example.com', 'pw', 'tv', 'Fire TV')).rejects.toThrow('This account is already locked to another device. Contact admin to reset.');
  expect(JSON.parse(transport.mock.calls[0][1].body).email).toBe('Mixed@Example.com');
  expect(native).not.toHaveBeenCalledWith('first');
  expect(native).toHaveBeenLastCalledWith(null);
  expect(await verifyAndRefreshSession('tv')).toBeNull();
});

async function signedIn() {
  next(200, auth); next(200, lock('tv'));
  await signInWithUsernamePassword('user', 'pw', 'tv', 'Fire TV');
  transport.mockClear(); native.mockClear();
}
test('concurrent verifications share one refresh and recheck the binding with the new token', async () => {
  await signedIn();
  next(200, renewed); next(200, lock('tv'));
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
    next(200, renewed); next(code === 'DEVICE_CHANGED' ? 200 : 404, lock('other'));
  } else next(400, {error: {message: code}});
  await expect(verifyAndRefreshSession('tv')).rejects.toThrow();
  expect(native.mock.calls).toEqual([[null]]);
  expect(await verifyAndRefreshSession('tv')).toBeNull();
});
test('offline lock check retains rotated refresh credentials for retry but withholds playback', async () => {
  await signedIn();
  next(200, renewed); transport.mockRejectedValueOnce(new Error('offline'));
  await expect(verifyAndRefreshSession('tv')).rejects.toThrow('connection');
  expect(native.mock.calls).toEqual([[null]]);
  next(200, renewed); next(200, lock('tv'));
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
  await reading; await signOut(); finish();
  await expect(refresh).rejects.toThrow('Session changed');
  expect(native.mock.calls).toEqual([[null]]);
  expect(await verifyAndRefreshSession('tv')).toBeNull();
});
