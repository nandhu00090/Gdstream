import AsyncStorage from '@react-native-async-storage/async-storage';
import {NativeModules} from 'react-native';

const cloud = 'https://plex.tv/api/v2';
const version: string = require('../../../package.json').version;
type Connection = {uri: string; relay: boolean};
export type Server = {name: string; id: string; owned: boolean; accessToken: string; connections: Connection[]};
export type Section = {key: string; title: string; type: 'movie' | 'show'};
export type Account = {username: string; authToken: string; servers: Server[]};
export type Pin = {code: string; url: string; id: number; expires: number};
export type Session = {server: Server; origin: string; sections: Section[]; relay: boolean; client: string};

export class PlexError extends Error {}

const vault = () => NativeModules.SecurityVault;
const storageKey = (scope: string) => 'onyx.plex.v1.' + scope;
export const clientIdentifier = (): Promise<string> => vault().plexClientId();

export async function loadAccount(scope: string): Promise<Account | undefined> {
  const sealed = await AsyncStorage.getItem(storageKey(scope));
  if (!sealed) return;
  if (!sealed.startsWith('enc:v1:')) throw new PlexError('Reconnect your Plex account.');
  return JSON.parse(await vault().decryptSession(sealed));
}

export async function saveAccount(scope: string, account?: Account) {
  if (!account) return AsyncStorage.removeItem(storageKey(scope));
  const sealed = await vault().encryptSession(JSON.stringify(account));
  if (!sealed?.startsWith('enc:v1:')) throw new PlexError('Secure storage unavailable.');
  await AsyncStorage.setItem(storageKey(scope), sealed);
}

export function activate(session?: Session): Promise<void> {
  return vault()?.selectPlexServer?.(session?.origin ?? null, session?.server.accessToken ?? null, session?.client ?? null);
}

export function headers(client: string, token?: string): Record<string, string> {
  return {
    Accept: 'application/json', 'X-Plex-Product': 'Onyx', 'X-Plex-Platform': 'Android',
    'X-Plex-Version': version, 'X-Plex-Device': 'Android', 'X-Plex-Client-Identifier': client,
    ...(token ? {'X-Plex-Token': token} : {}),
  };
}

type Options = {method?: 'POST' | 'GET'; timeout?: number; start?: number; size?: number; format?: 'text' | 'empty'};
export async function request(url: string, client: string, token: string | undefined, signal: AbortSignal, options: Options = {}) {
  if (signal.aborted) throw new PlexError('Cancelled');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel);
  const timer = setTimeout(cancel, options.timeout ?? 12000);
  try {
    const h = headers(client, token);
    if (options.size) {
      h['X-Plex-Container-Start'] = String(options.start || 0);
      h['X-Plex-Container-Size'] = String(options.size);
    }
    const response = await fetch(url, {method: options.method || 'GET', headers: h,
      credentials: 'omit', signal: controller.signal});
    if (!response.ok) throw new PlexError(response.status === 401 || response.status === 403
      ? 'Access denied. Refresh servers or reconnect Plex.' : 'Plex returned HTTP ' + response.status);
    if (options.format === 'empty') return;
    if (options.format === 'text') return await response.text();
    return await response.json();
  } catch (error) {
    if (error instanceof PlexError) throw error;
    throw new PlexError('Could not reach Plex. Check your connection.');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

// plex.tv/link requires a short PIN. Strong codes belong in the hosted browser flow.
export async function createPin(client: string, signal: AbortSignal, strong = false): Promise<Pin> {
  const pin = await request(cloud + '/pins?strong=' + strong, client, undefined, signal, {method: 'POST'});
  if (!Number.isSafeInteger(pin.id) || !/^[a-zA-Z0-9_-]+$/.test(pin.code || '')) throw new PlexError('Invalid Plex PIN.');
  const url = strong ? 'https://app.plex.tv/auth#?clientID=' + encodeURIComponent(client) +
    '&code=' + encodeURIComponent(pin.code) + '&context%5Bdevice%5D%5Bproduct%5D=Onyx' : 'https://plex.tv/link';
  return {id: pin.id, code: pin.code, url, expires: Date.now() + Math.min(300, Number(pin.expiresIn ?? 300)) * 1000};
}

export async function waitForPin(client: string, pin: Pin, signal: AbortSignal): Promise<string> {
  while (!signal.aborted && Date.now() < pin.expires) {
    await new Promise<void>(resolve => {
      const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve(); };
      const timer = setTimeout(finish, Math.min(2000, pin.expires - Date.now()));
      signal.addEventListener('abort', finish);
    });
    if (signal.aborted || Date.now() >= pin.expires) break;
    const result = await request(cloud + '/pins/' + pin.id, client, undefined, signal,
      {timeout: Math.min(10000, pin.expires - Date.now())});
    if (result.authToken && !signal.aborted) return result.authToken;
  }
  throw new PlexError('PIN expired or cancelled. Request a new code.');
}

function safeOrigin(uri: string) {
  return /^https:\/\/(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::\d{1,5})?$/i.test(uri);
}

export function servers(resources: any[]): Server[] {
  return resources.flatMap(r => {
    if (!String(r.provides).split(',').includes('server') || !r.accessToken || !r.clientIdentifier) return [];
    const connections = (r.connections || []).map((c: Connection) => ({
      uri: String(c.uri).replace(/\/$/, ''), relay: !!c.relay,
    })).filter((c: Connection) => safeOrigin(c.uri))
      .sort((a: Connection, b: Connection) => Number(a.relay) - Number(b.relay));
    return [{id: r.clientIdentifier, name: r.name, owned: !!r.owned, accessToken: r.accessToken, connections}];
  });
}

export async function discover(client: string, authToken: string, signal: AbortSignal): Promise<Account> {
  const [user, resources] = await Promise.all([
    request(cloud + '/user', client, authToken, signal),
    request(cloud + '/resources?includeHttps=1&includeRelay=1', client, authToken, signal),
  ]);
  return {username: user.username || user.title || 'Plex', authToken, servers: servers(resources)};
}

export async function connect(client: string, server: Server, signal: AbortSignal): Promise<Session> {
  let failure = new PlexError('This server has no secure connection.');
  for (const {uri, relay} of server.connections) {
    if (signal.aborted || !safeOrigin(uri)) continue;
    try {
      const result = await request(uri + '/library/sections', client, server.accessToken, signal, {timeout: relay ? 8000 : 4000});
      const sections: Section[] = (result.MediaContainer.Directory || [])
        .filter((s: Section) => /^\d+$/.test(s.key) && (s.type === 'movie' || s.type === 'show'))
        .map(({title, key, type}: Section) => ({title, key: String(key), type}));
      return {client, origin: uri, server, sections, relay};
    } catch (error) {
      failure = error instanceof PlexError ? error : new PlexError('Invalid Plex server response.');
    }
  }
  throw failure;
}
