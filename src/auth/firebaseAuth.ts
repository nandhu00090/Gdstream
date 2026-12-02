import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';
import {FIREBASE_API_KEY as API_KEY, FIREBASE_PROJECT_ID as PROJECT_ID} from './firebaseConfig';

const USERS = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/users`;
const SESSION_KEY = 'gdstream.firebase.session.v1';
const DEVICE_LOCKED = 'This account is already locked to another device. Contact admin to reset.';

export interface Session {
  uid: string;
  username: string;
  idToken: string;
  refreshToken: string;
  expiresAt: number;
}

class InvalidSession extends Error {}
class FirebaseError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

async function request(url: string, options: RequestInit = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const data = await response.json();
    if (!response.ok) throw new FirebaseError(response.status, String(data?.error?.message || ''));
    return data;
  } catch (error) {
    if (error instanceof FirebaseError) throw error;
    throw new Error('Could not reach Firebase. Check your connection and retry.');
  } finally {
    clearTimeout(timeout);
  }
}

function explain(error: unknown): Error {
  if (!(error instanceof FirebaseError)) return error instanceof Error ? error : new Error('Verification failed.');
  switch (error.code.split(' : ')[0]) {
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
async function clear(version: number, forget: boolean) {
  return write(version, async () => {
    try { await nativeToken(null); }
    finally { if (forget) await AsyncStorage.removeItem(SESSION_KEY); }
  });
}
export function signOut() { return clear(++epoch, true); }

async function save(version: number, session: Session) {
  return write(version, async () => {
    await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(session));
    check(version);
    await nativeToken(session.idToken);
    check(version);
    return session;
  });
}
function sessionFrom(uid: string, username: string, idToken: string, refreshToken: string, seconds: unknown): Session {
  const ttl = Number(seconds);
  if (![uid, username, idToken, refreshToken].every(v => typeof v === 'string' && v.length) ||
      !Number.isFinite(ttl) || ttl <= 0) throw new InvalidSession('Invalid Firebase session. Sign in again.');
  return { uid, username, idToken, refreshToken, expiresAt: Date.now() + ttl * 1000 };
}

async function deviceLock(session: Session, deviceId: string, firstLogin: boolean, model: string, version: number) {
  if (!deviceId.trim()) throw new InvalidSession('Device ID unavailable.');
  const uid = encodeURIComponent(session.uid);
  const headers = { Authorization: `Bearer ${session.idToken}`, 'Content-Type': 'application/json' };
  const read = () => request(`${USERS}/${uid}`, { headers });
  let doc;
  try { doc = await read(); }
  catch (error) {
    if (!(error instanceof FirebaseError) || error.status !== 404) throw error;
    if (!firstLogin) throw new InvalidSession('Your device registration was reset. Sign in again.');
    check(version);
    const fields = {deviceId: {stringValue: deviceId}, deviceModel: {stringValue: model},
      username: {stringValue: session.username}};
    try {
      await request(`${USERS}?documentId=${uid}`, {method: 'POST', headers, body: JSON.stringify({fields})});
      return;
    } catch (race) {
      // Two first logins can observe 404. Only the winning create owns the account.
      if (!(race instanceof FirebaseError) || ![409, 403].includes(race.status)) throw race;
      doc = await read();
    }
  }
  if (doc?.fields?.deviceId?.stringValue !== deviceId) throw new InvalidSession(DEVICE_LOCKED);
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
    await deviceLock(session, deviceId, true, deviceModel, version);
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
  try {
    await writing;
    check(version);
    const value = await AsyncStorage.getItem(SESSION_KEY);
    if (!value) { await clear(version, false); return null; }
    let previous;
    try { previous = JSON.parse(value); } catch { /* handled below */ }
    if (!previous?.uid || !previous?.username || typeof previous.refreshToken !== 'string' || !previous.refreshToken)
      throw new InvalidSession('Invalid saved session. Sign in again.');
    const data = await request(`https://securetoken.googleapis.com/v1/token?key=${API_KEY}`, {
      method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(previous.refreshToken)}`,
    });
    check(version);
    if (data.user_id !== previous.uid) throw new InvalidSession('Account changed. Sign in again.');
    const session = sessionFrom(data.user_id, previous.username, data.id_token, data.refresh_token, data.expires_in);
    // Keep a rotated refresh token even when the subsequent Firestore read is temporarily offline.
    if (session.refreshToken !== previous.refreshToken)
      await write(version, () => AsyncStorage.setItem(SESSION_KEY, JSON.stringify({...previous, refreshToken: session.refreshToken})));
    await deviceLock(session, deviceId, false, '', version);
    return await save(version, session);
  } catch (error) {
    const reason = explain(error);
    if (version === epoch) await clear(version, reason instanceof InvalidSession);
    throw reason;
  }
}
