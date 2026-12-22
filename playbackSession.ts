import { useRef } from 'react';
import { NativeModules } from 'react-native';

export const PLAYBACK_BUFFER_CONFIG = Object.freeze({
  minBufferMs: 10000,
  maxBufferMs: 45000,
  bufferForPlaybackMs: 2000,
  bufferForPlaybackAfterRebufferMs: 4000,
});

const ARCHIVE_BUFFER_CONFIG = Object.freeze({
  minBufferMs: 9000,
  maxBufferMs: 18000,
  bufferForPlaybackMs: 2500,
  bufferForPlaybackAfterRebufferMs: 5000,
});

// Bound queued media by time on small ART heaps, including high-bitrate direct remuxes.
const SHORT_BUFFER_CONFIG = Object.freeze({
  minBufferMs: 5000,
  maxBufferMs: 6000,
  bufferForPlaybackMs: 1800,
  bufferForPlaybackAfterRebufferMs: 3000,
});

export function isArchiveProxyUrl(uri: string) {
  return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/(?:zip|hls)\//i.test(uri);
}

// Some sources round to the preceding frame. Never accept the pre-seek zero
// sample. Engines without a load timestamp still have the native start offset.
export function resumePositionReached(target: number, seconds: number | undefined) {
  return target <= 0 || seconds === undefined || (seconds > 0 && seconds >= target - 0.5);
}

/** Metadata, UI updates and completed-download notifications cannot change a playing source. */
export function usePlaybackSource(uri: string, identity: string | null, archiveEntry = false, startPositionMs = 0) {
  const bufferConfig = NativeModules.VideoPlayerManager?.useShortPlaybackBuffer
    ? SHORT_BUFFER_CONFIG
    : archiveEntry || isArchiveProxyUrl(uri) ? ARCHIVE_BUFFER_CONFIG : PLAYBACK_BUFFER_CONFIG;
  const source = {uri, bufferConfig, startPosition: startPositionMs > 0 ? startPositionMs : undefined};
  const active = useRef({identity, source});
  if (active.current.identity !== identity) {
    active.current = {identity, source};
  }
  return active.current.source;
}
