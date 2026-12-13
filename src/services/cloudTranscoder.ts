import AsyncStorage from '@react-native-async-storage/async-storage';

export type CloudQuality = '1080p' | '720p' | '480p';
export type TranscoderSettings = {enabled: boolean; baseUrl: string; apiKey: string};
export type TranscodeSession = {
  sessionId: string; playlistUrl: string; quality: CloudQuality; startTime: number;
  encoder: 'libx264' | 'h264_nvenc';
};
type Start = Omit<TranscoderSettings, 'enabled'> & {
  sourceUrl: string; headers?: Record<string, string>; quality: CloudQuality;
  startTime: number; audioIndex?: number;
};
type Health = {status: 'ok'; mode: 'cpu' | 'gpu'; nvenc: boolean; activeSessions: number};

export const defaultTranscoder: TranscoderSettings = {
  enabled: false, apiKey: '',
  baseUrl: 'https://ambalartssb01--onyx-transcoder-transcoder-serve.us-east.modal.run',
};
const storageKey = 'onyx.device.cloudTranscoder.v1';
let pendingWrite = Promise.resolve();

export async function loadTranscoderSettings(): Promise<TranscoderSettings> {
  await pendingWrite;
  const stored = JSON.parse(await AsyncStorage.getItem(storageKey) || 'null');
  return stored && typeof stored.baseUrl === 'string' && typeof stored.apiKey === 'string'
    ? {enabled: stored.enabled === true, baseUrl: stored.baseUrl, apiKey: stored.apiKey}
    : defaultTranscoder;
}

export function saveTranscoderSettings(settings: TranscoderSettings) {
  const write = pendingWrite.then(() => AsyncStorage.setItem(storageKey, JSON.stringify(settings)));
  pendingWrite = write.catch(() => {});
  return write;
}

function endpoint(url: string) {
  const base = url.trim().replace(/\/+$/, '');
  return /^https:\/\/[\w.-]+(?::\d+)?(?:\/[\w.-]+)*$/i.test(base) ? base : '';
}

export function configured(settings: TranscoderSettings) {
  return !!endpoint(settings.baseUrl) && !!settings.apiKey.trim();
}

async function request(baseUrl: string, key: string, path: string, method: 'GET' | 'POST' | 'DELETE', body?: object) {
  const base = endpoint(baseUrl);
  if (!base || !key.trim()) throw new Error('Enter an HTTPS base URL and API key.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), method === 'POST' ? 45000 : method === 'GET' ? 20000 : 5000);
  try {
    // Query authentication on start asks Modal for scoped, signed playlist AND segment URLs.
    // Never put the deployment key in the shared Android media data source factory.
    const start = method === 'POST';
    const url = base + path + (start ? '?key=' + encodeURIComponent(key.trim()) : '');
    const response = await fetch(url, {
      method, signal: controller.signal, credentials: 'omit',
      headers: start ? {'Content-Type': 'application/json'} : {'X-Onyx-Key': key.trim()},
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => null);
    if (!response) throw new Error(controller.signal.aborted ? 'Transcoder timed out.' : 'Cannot reach the transcoder.');
    if (response.status === 401) throw new Error('Invalid transcoder API key (401).');
    if (!response.ok) throw new Error('Transcoder error (' + response.status + ').');
    if (method !== 'DELETE') return await response.json().catch(() => null);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkTranscoderHealth(baseUrl: string, apiKey: string): Promise<Health> {
  const data = await request(baseUrl, apiKey, '/health', 'GET');
  if (data?.status !== 'ok' || !['cpu', 'gpu'].includes(data.mode) || typeof data.nvenc !== 'boolean' ||
      !Number.isInteger(data.activeSessions)) throw new Error('Invalid transcoder response.');
  return data;
}

export async function stopTranscodeSession(baseUrl: string, apiKey: string, id: string) {
  if (!/^[\w-]+$/.test(id)) return;
  try { await request(baseUrl, apiKey, '/sessions/' + id, 'DELETE'); }
  catch { /* The server also reaps idle sessions. */ }
}

export async function startTranscodeSession({baseUrl, apiKey, ...source}: Start): Promise<TranscodeSession> {
  const data = await request(baseUrl, apiKey, '/sessions', 'POST', source);
  const id = data?.sessionId;
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw new Error('Invalid transcoder session.');
  const base = endpoint(baseUrl);
  const path = '/hls/' + id + '/index.m3u8';
  const playlist = String(data.playlistUrl);
  const absolute = /^https:\/\//i.test(playlist) ? playlist : base + '/' + playlist.replace(/^\//, '');
  const prefix = base + path + '?key=';
  if (!absolute.startsWith(prefix) || !/^[\w-]+$/.test(absolute.slice(prefix.length)) ||
      data.quality !== source.quality || !Number.isFinite(data.startTime) || data.startTime < 0 ||
      !['libx264', 'h264_nvenc'].includes(data.encoder)) {
    void stopTranscodeSession(baseUrl, apiKey, id);
    throw new Error('Invalid transcoder playlist.');
  }
  return {sessionId: id, playlistUrl: absolute, quality: data.quality, startTime: data.startTime, encoder: data.encoder};
}
