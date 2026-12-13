import {useLayoutEffect, useMemo, useSyncExternalStore} from 'react';
import {NativeModules, ToastAndroid} from 'react-native';
import {
  configured, loadTranscoderSettings, startTranscodeSession, stopTranscodeSession,
  type CloudQuality, type TranscodeSession, type TranscoderSettings,
} from '../services/cloudTranscoder';
import {PlayerValue} from './playerValue';
import type {PlayerTrack} from './trackFingerprint';

export const qualityLabels = {
  Original: 'Original', '1080p': '1080p  •  ~4 Mbps',
  '720p': '720p  •  ~2 Mbps  •  Data Saver', '480p': '480p  •  ~1 Mbps  •  Low Data',
};
export type PlaybackQuality = keyof typeof qualityLabels;
type Media = {name?: string; localPath?: string; _localDownload?: boolean; isZipEntry?: boolean;
  archiveFormat?: string; archiveEntryPath?: string; headers?: Record<string, string>};
type Source = {uri: string; headers?: Record<string, string>};
type LibraryAuth = () => {baseUrl: string; idToken?: string};
type State = {
  available: boolean; revision: number; session?: TranscodeSession;
  pending?: CloudQuality; restoreAt?: number;
};

export function eligibleStream(uri: string, file?: Media) {
  const host = /^https?:\/\/([\w.-]+)(?::\d+)?(?:[/?#]|$)/i.exec(uri)?.[1];
  return !!host && !/(?:^|\.)localhost\.?$/i.test(host) &&
    !/^(?:127\.|0\.0\.0\.0$|(?:0x[\da-f]+|\d+)\.?$)/i.test(host) &&
    !file?.localPath && !file?._localDownload && !file?.isZipEntry && !file?.archiveEntryPath &&
    !/^(zip|rar|iso)$/i.test(file?.archiveFormat || '') &&
    !/\.(zip|rar|iso)(?:[?#]|$)/i.test(uri) && !/\.(zip|rar|iso)$/i.test(file?.name || '');
}

// Match the vault's HTTPS authority exactly, including non-default ports.
// React Native's URL implementation doesn't consistently support .origin.
function libraryOrigin(url: string) {
  return /^https:\/\/([\w.-]+(?::\d+)?)(?:[/?#]|$)/i.exec(url)?.[1].toLowerCase().replace(/:443$/, '');
}

async function resolveSource(source: Source, library?: LibraryAuth) {
  const {uri} = source;
  // Prefer a signed CDN redirect. The Android probe also rejects valid 200/206
  // responses served directly by the library because they have no redirect.
  const resolve = NativeModules.VideoPlayerManager?.resolveCloudPlaybackUrl;
  const redirect = resolve && await resolve(uri).catch(() => null);
  if (redirect && redirect !== uri) {
    if (!eligibleStream(redirect)) throw new Error('Unsupported cloud source.');
    return {sourceUrl: redirect};
  }

  // LoginGate refreshes this token while playing. Read it after the probe on
  // every new session (including seeks), only for the trusted library origin.
  const auth = library?.();
  const origin = auth && libraryOrigin(auth.baseUrl);
  const token = origin && origin === libraryOrigin(uri) ? auth?.idToken : undefined;
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(source.headers ?? {})) {
    // FFmpeg controls the byte range and connection framing for each input seek.
    if (/^(host|connection|transfer-encoding|content-length|range)$/i.test(name)) continue;
    if (token && name.toLowerCase() === 'authorization') continue;
    headers[name] = value;
  }
  if (!Object.keys(headers).some(name => name.toLowerCase() === 'user-agent')) headers['User-Agent'] = 'GDStream';

  if (token) headers.Authorization = 'Bearer ' + token;
  return {sourceUrl: uri, headers};
}

// FFmpeg counts audio streams, while the native track IDs need not be contiguous.
export function audioOrdinal(tracks: PlayerTrack[], selection?: {type: string; value?: string | number}) {
  const index = tracks.findIndex((track, i) => selection?.type === 'index'
    ? String(track.index ?? i) === String(selection.value) : track.selected);
  return Math.max(0, index);
}

// One controller per direct playback identity. Changing quality remounts only Video,
// preserving the movie clock, duration, original tracks and resume/history owner.
export class CloudPlayback {
  readonly state = new PlayerValue<State>({available: false, revision: 0});
  private settings?: TranscoderSettings;
  private generation = 0;
  private disposed = false;
  private buffered = 0;
  private audio = 0;
  private queue = Promise.resolve();
  private retiring?: TranscodeSession;

  constructor(private source: Source, private clock: PlayerValue<number>, private library?: LibraryAuth) {}

  async mount(eligible = true) {
    this.disposed = false;
    if (!eligible || !eligibleStream(this.source.uri)) return;
    const generation = ++this.generation;
    const settings = await loadTranscoderSettings().catch(() => null);
    if (settings?.enabled && configured(settings) && generation === this.generation) {
      this.settings = settings;
      this.state.set({...this.state.current, available: true});
    }
  }

  private stop(session?: TranscodeSession) {
    if (session && session !== this.retiring && this.settings) {
      this.retiring = session;
      return stopTranscodeSession(this.settings.baseUrl, this.settings.apiKey, session.sessionId);
    }
  }

  dispose() {
    this.disposed = true;
    this.generation++;
    void this.stop(this.state.current.session);
  }

  accepts(revision: number) {
    return !this.disposed && revision === this.state.current.revision && !this.state.current.pending;
  }

  progress(seconds: number, playable: number) {
    const {session} = this.state.current;
    if (!session) return seconds;
    this.buffered = Math.max(this.buffered, seconds, Number.isFinite(playable) ? playable : 0);
    return session.startTime + Math.max(0, seconds);
  }

  seek(target: number, localSeek: (seconds: number) => void) {
    const {session, pending} = this.state.current;
    if (pending) this.select(pending, this.audio, target);
    else if (!session) localSeek(target);
    else {
      const relative = target - session.startTime;
      if (relative < 0 || relative > this.buffered) this.select(session.quality, this.audio, target);
      else localSeek(relative);
    }
  }

  restore(message?: string) {
    const {session, revision, pending} = this.state.current;
    if (this.disposed || (!session && !pending)) return;
    this.generation++;
    void this.stop(session);
    this.state.set({available: true, revision: revision + 1, restoreAt: this.clock.current});
    if (message) ToastAndroid.show(message + ' Using Original.', ToastAndroid.SHORT);
  }

  select(quality: PlaybackQuality, audioIndex: number, startTime = this.clock.current) {
    const settings = this.settings;
    if (this.disposed || !settings) return;
    if (quality === 'Original') return this.restore();
    const old = this.state.current;
    const id = ++this.generation;
    this.audio = audioIndex;
    this.clock.set(startTime);
    this.state.set({...old, pending: quality});
    // Serialize starts on this single-session server. A late response must be
    // retired even if the screen or title that requested it has gone away.
    this.queue = this.queue.then(async () => {
      if (id !== this.generation) return;
      await this.stop(old.session);
      if (id !== this.generation) return;
      const source = await resolveSource(this.source, this.library);
      if (id !== this.generation) return;
      const session = await startTranscodeSession({
        baseUrl: settings.baseUrl, apiKey: settings.apiKey, ...source,
        quality, audioIndex, startTime,
      });
      if (id !== this.generation) {
        await this.stop(session);
        return;
      }
      this.buffered = 0;
      this.clock.set(session.startTime);
      this.state.set({available: true, session, revision: old.revision + 1});
    }).catch(error => {
      if (id === this.generation) this.restore(error instanceof Error ? error.message : 'Cloud playback failed.');
    });
  }
}

export function useCloudPlayback(identity: string | null, direct: Source, file: Media, clock: PlayerValue<number>, library: LibraryAuth) {
  const eligible = !!identity && eligibleStream(direct.uri, file);
  const headers = direct.headers ?? file?.headers;
  const controller = useMemo(() => new CloudPlayback({uri: direct.uri, headers}, clock, library),
    [identity, direct, headers, clock, eligible, library]);
  useLayoutEffect(() => {
    void controller.mount(eligible);
    return () => controller.dispose();
  }, [controller, eligible]);
  const state = useSyncExternalStore(controller.state.subscribe, controller.state.snapshot);
  const source = useMemo(() => {
    // RNV treats zero as "default live edge". Start explicitly at the first millisecond.
    if (state.session) return {uri: state.session.playlistUrl, type: 'm3u8', startPosition: 1};
    if (state.restoreAt != null) return {...direct, startPosition: Math.round(state.restoreAt * 1000)};
    return direct;
  }, [direct, state.session, state.restoreAt]);
  return {controller, source, ...state};
}
