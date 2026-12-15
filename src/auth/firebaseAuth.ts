import { clearPinAttempts } from '../profiles/pinAttempts';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';
import {FIREBASE_API_KEY as API_KEY, FIREBASE_PROJECT_ID as PROJECT_ID} from './firebaseConfig';

const USERS = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/users`;
const SESSION_KEY = 'gdstream.firebase.session.v1';

export interface Session {
  uid: string;
  username: string;
  idToken: string;
  refreshToken: string;
  expiresAt: number;
  deviceId?: string;
  retryVerification?: boolean;
}

// Only previously verified device sessions get a bounded local-only grace period.
const LOCAL_GRACE_MS = 24 * 60 * 60_000;
class TemporaryFailure extends Error {}
class InvalidSession extends Error {}
class FirebaseError extends Error {
  constructor(readonly status: number, readonly code: string, readonly reason?: string) { super(code); }
}

async function request(url: string, options: RequestInit = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (response.status === 401 || response.status === 403)
      throw new FirebaseError(response.status, 'ACCESS_DENIED');
    if ([408, 429].includes(response.status) || response.status >= 500)
      throw new TemporaryFailure('Firebase is temporarily unavailable.');
    const data = await response.json();
    if (!response.ok) throw new FirebaseError(response.status, String(data?.error?.message || ''), data?.error?.status);
    return data;
  } catch (error) {
    if (error instanceof FirebaseError || error instanceof InvalidSession || error instanceof TemporaryFailure) throw error;
    throw new TemporaryFailure('Could not reach Firebase. Check your connection and retry.');
  } finally {
    clearTimeout(timeout);
  }
}

function explain(error: unknown): Error {
  if (!(error instanceof FirebaseError)) return error instanceof Error ? error : new Error('Verification failed.');
  if (error.status === 401 || error.status === 403)
    return new InvalidSession('Account access denied. Sign in again.');
  switch (error.code.split(' : ')[0].toUpperCase()) {
    case 'USER_DISABLED': return new InvalidSession('This account has been disabled. Contact admin.');
    case 'USER_NOT_FOUND': case 'INVALID_REFRESH_TOKEN': case 'TOKEN_EXPIRED': case 'INVALID_GRANT':
      return new InvalidSession('Your session has expired. Sign in again.');
    case 'EMAIL_NOT_FOUND': case 'INVALID_PASSWORD': case 'INVALID_EMAIL': case 'INVALID_LOGIN_CREDENTIALS':
      return new Error('Incorrect username or password.');
    case 'TOO_MANY_ATTEMPTS_TRY_LATER': return new Error('Too many attempts. Try again later.');
    default: return new Error(`Account verification failed (HTTP ${error.status}). Retry or contact admin.`);
  }
}

// Network requests can overlap a logout. Serialize only local writes and reject superseded results.
let epoch = 0;
let writing: Promise<unknown> = Promise.resolve();
function check(version: number) {
  if (version !== epoch) throw new Error('Session changed.');
}
function write<T>(version: number, action: () => Promise<T>) {
  const next = writing.then(() => { check(version); return action(); });
  writing = next.catch(() => {});
  return next;
}
function nativeToken(token: string | null): Promise<void> {
  return NativeModules.SecurityVault.setAuthToken(token);
}
async function publish(session: Session) {
  const vault = NativeModules.SecurityVault;
  if (vault.publishPlaybackSession) {
    await vault.publishPlaybackSession(session.idToken || null, session.expiresAt, session.expiresAt + LOCAL_GRACE_MS);
  } else await nativeToken(session.idToken || null);
}
async function clear(version: number, forget: boolean) {
  return write(version, async () => {
    try { await nativeToken(null); }
    finally { if (forget) await AsyncStorage.removeItem(SESSION_KEY); }
  });
}
// Called inside the same serialized queue as logout and token rotation.
async function persist(version: number, session: Session) {
  const sealed: string = await NativeModules.SecurityVault.encryptSession(JSON.stringify(session));
  check(version);
  if (!sealed?.startsWith('enc:v1:')) throw new Error('Could not secure the saved session.');
  await AsyncStorage.setItem(SESSION_KEY, sealed);
  return sealed;
}

function loadSession(version: number) {
  return write(version, async (): Promise<Session | null> => {
    const raw = await AsyncStorage.getItem(SESSION_KEY);
    check(version);
    if (raw === null) return null;
    const encrypted = raw.startsWith('enc:');
    let session: Session;
    try {
      const json = encrypted ? await NativeModules.SecurityVault.decryptSession(raw) : raw;
      session = JSON.parse(json);
      if (![session.uid, session.username, session.refreshToken].every(v => typeof v === 'string' && v.length))
        throw new Error('Invalid saved session.');
    } catch {
      check(version);
      await AsyncStorage.removeItem(SESSION_KEY);
      return null;
    }
    check(version);
    // Migrate before the network request. A storage failure leaves the original
    // record available for retry, without publishing an unverified native token.
    if (!encrypted) {
      // Plaintext migration alone cannot establish a verified device binding.
      delete session.deviceId;
      await persist(version, session);
    }
    check(version);
    return session;
  });
}

export async function signOut() {
  const version = ++epoch;
  const session = await loadSession(version);
  check(version);
  if (session) {
    const id = session.deviceId || await NativeModules.SecurityVault.getDeviceId();
    try {
      if (session.expiresAt <= Date.now() + 5000) {
        const fresh = await renew(session.refreshToken);
        if (fresh.user_id !== session.uid) throw new InvalidSession('Account changed.');
        session.idToken = fresh.id_token;
        session.refreshToken = fresh.refresh_token;
        session.expiresAt = Date.now() + Number(fresh.expires_in)*1000;
        await write(version, () => persist(version, session));
      }
      await deviceLock(session, id, 'release', '', version);
    } catch (error) {
      // If Firebase is offline, retain the session so explicit sign-out can be retried.
      const reason = explain(error);
      if (!(reason instanceof InvalidSession)) throw reason;
    }
  }
  await clear(version, true);
  // A failed cooldown cleanup must never leave an already signed-out user in the library.
  if (session) await clearPinAttempts(session.uid).catch(() => {});
}

async function save(version: number, session: Session) {
  return write(version, async () => {
    const sealed = await persist(version, session);
    check(version);
    await publish(session);
    check(version);
    NativeModules.SecurityVault.syncPushSession?.(sealed);
    return session;
  });
}
function sessionFrom(uid: string, username: string, idToken: string, refreshToken: string, seconds: unknown): Session {
  const ttl = Number(seconds);
  if (![uid, username, idToken, refreshToken].every(v => typeof v === 'string' && v.length) ||
      !Number.isFinite(ttl) || ttl <= 0) throw new InvalidSession('Invalid Firebase session. Sign in again.');
  return { uid, username, idToken, refreshToken, expiresAt: Date.now() + ttl * 1000 };
}

type FirestoreDevice = {mapValue: {fields: {
  deviceId: {stringValue: string}; deviceName?: {stringValue: string}; lastActiveAt?: {timestampValue: string};
}}};
function device(id: string, model: string): FirestoreDevice {
  return {mapValue: {fields: {deviceId: {stringValue: id}, deviceName: {stringValue: model},
    lastActiveAt: {timestampValue: new Date().toISOString()}}}};
}
function registration(fields: any) {
  const configured = Number(fields.maxDevices?.integerValue ?? fields.maxDevices?.doubleValue ?? 2);
  const maxDevices = Number.isSafeInteger(configured) && configured >= 0 ? configured : 2;
  const devices: FirestoreDevice[] = fields.devices ? (fields.devices.arrayValue?.values || [])
    : fields.deviceId?.stringValue ? [device(fields.deviceId.stringValue, fields.deviceModel?.stringValue || '')] : [];
  return {devices, maxDevices};
}
export async function getDeviceUsage(session: Pick<Session, 'uid' | 'idToken'>) {
  const doc = await request(`${USERS}/${encodeURIComponent(session.uid)}`, {
    headers: {Authorization: `Bearer ${session.idToken}`},
  });
  const {devices, maxDevices} = registration(doc.fields);
  return {activeDeviceCount: devices.length, maxDevices};
}

// Every read/modify/write is conditional on the exact user document read. A losing
// registration rechecks the admin limit and the winner's devices before trying again.
async function deviceLock(session: Session, id: string, mode: 'login' | 'verify' | 'release', model: string, version: number) {
  if (!id?.trim()) throw new InvalidSession('Device ID unavailable.');
  const uid = encodeURIComponent(session.uid);
  const headers = {Authorization: `Bearer ${session.idToken}`, 'Content-Type': 'application/json'};
  for (let attempt = 0; attempt < 5; attempt++) {
    check(version);
    let doc;
    try { doc = await request(`${USERS}/${uid}`, {headers}); }
    catch (error) {
      if (!(error instanceof FirebaseError) || error.status !== 404) throw error;
      if (mode === 'release') return;
      if (mode !== 'login') throw new InvalidSession('Your device registration was reset. Sign in again.');
    }
    check(version);
    const {devices, maxDevices} = registration(doc?.fields || {});
    const index = devices.findIndex(d => d.mapValue.fields.deviceId.stringValue === id);
    const next = devices.slice();
    if (mode === 'release') {
      if (index < 0) return;
      next.splice(index, 1);
      if (next.length > maxDevices) throw new Error('The account device limit changed. Ask the administrator to review the registered devices.');
    } else {
      if (index < 0 && devices.length >= maxDevices)
        throw new InvalidSession(`This account has reached its ${maxDevices}-device limit. Sign out on another device first.`);
      if (index < 0) next.push(device(id, model));
      else {
        if (devices.length > maxDevices) return; // An admin reduced the limit after registration.
        next[index] = device(id, model || devices[index].mapValue.fields.deviceName?.stringValue || '');
      }
    }
    const fields = {devices: {arrayValue: {values: next}}};
    try {
      if (doc) {
        if (!doc.updateTime) throw new Error('Missing device registration version.');
        await request(`${USERS}/${uid}?updateMask.fieldPaths=devices&currentDocument.updateTime=${encodeURIComponent(doc.updateTime)}`,
          {method: 'PATCH', headers, body: JSON.stringify({fields})});
      } else {
        await request(`${USERS}?documentId=${uid}`, {method: 'POST', headers,
          body: JSON.stringify({fields: {...fields, username: {stringValue: session.username}}})});
      }
      return;
    } catch (error) {
      if (!(error instanceof FirebaseError) || !([409, 412].includes(error.status) ||
        error.reason === 'FAILED_PRECONDITION' || (!doc && error.status === 403))) throw error;
    }
  }
  throw new Error('Device registrations changed. Please try again.');
}

function renew(refreshToken: string) {
  return request(`https://securetoken.googleapis.com/v1/token?key=${API_KEY}`, {
    method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`,
  });
}

export async function signInWithUsernamePassword(username: string, password: string, deviceId: string, deviceModel: string) {
  const version = ++epoch;
  await clear(version, true);
  const name = username.includes('@') ? username : username.trim().toLowerCase();
  if (!name || !password) throw new Error('Enter your username and password.');
  try {
    const data = await request(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: name.includes('@') ? name : `${name}@gdstream.app`, password, returnSecureToken: true}),
    });
    check(version);
    const session = sessionFrom(data.localId, name, data.idToken, data.refreshToken, data.expiresIn);
    session.deviceId = deviceId;
    await deviceLock(session, deviceId, 'login', deviceModel, version);
    return await save(version, session);
  } catch (error) {
    if (version === epoch) await clear(version, true);
    throw explain(error);
  }
}

let pending: {version: number; deviceId: string; result: Promise<Session | null>} | undefined;
export function verifyAndRefreshSession(deviceId: string): Promise<Session | null> {
  const version = epoch;
  if (pending?.version === version && pending.deviceId === deviceId) return pending.result;
  const result = refresh(version, deviceId).finally(() => { if (pending?.result === result) pending = undefined; });
  pending = {version, deviceId, result};
  return result;
}

async function refresh(version: number, deviceId: string) {
  let previous: Session | null = null;
  try {
    previous = await loadSession(version);
    check(version);
    if (!previous) { await clear(version, false); return null; }
    const data = await renew(previous.refreshToken);
    check(version);
    if (data.user_id !== previous.uid) throw new InvalidSession('Account changed. Sign in again.');
    const session = sessionFrom(data.user_id, previous.username, data.id_token, data.refresh_token, data.expires_in);
    // Keep a rotated refresh token even when the subsequent Firestore read is temporarily offline.
    if (session.refreshToken !== previous.refreshToken) {
      const rotated = {...previous, refreshToken: session.refreshToken};
      await write(version, () => persist(version, rotated));
    }
    session.deviceId = deviceId;
    await deviceLock(session, deviceId, 'verify', '', version);
    return await save(version, session);
  } catch (error) {
    const reason = explain(error);
    if (reason instanceof TemporaryFailure && previous && deviceId && previous.deviceId === deviceId &&
        Number.isFinite(previous.expiresAt) && Date.now() < previous.expiresAt + LOCAL_GRACE_MS) {
      const cached = {...previous, retryVerification: true,
        idToken: Date.now() < previous.expiresAt ? previous.idToken : ''};
      await write(version, () => publish(cached));
      check(version);
      return cached;
    }
    if (version === epoch) await clear(version, reason instanceof InvalidSession);
    throw reason;
  }
}
