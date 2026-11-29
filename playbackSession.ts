import { useRef } from 'react';

export const PLAYBACK_BUFFER_CONFIG = Object.freeze({
  minBufferMs: 15000,
  maxBufferMs: 45000,
  bufferForPlaybackMs: 2000,
  bufferForPlaybackAfterRebufferMs: 4000,
});

const ARCHIVE_BUFFER_CONFIG = Object.freeze({
  minBufferMs: 25000,
  maxBufferMs: 60000,
  bufferForPlaybackMs: 2500,
  bufferForPlaybackAfterRebufferMs: 5000,
});

export function isArchiveProxyUrl(uri: string) {
  return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/(?:zip|hls)\//i.test(uri);
}

/** Metadata, UI updates and completed-download notifications cannot change a playing source. */
export function usePlaybackSource(uri: string, identity: string | null, archiveEntry = false) {
  const bufferConfig = archiveEntry || isArchiveProxyUrl(uri) ? ARCHIVE_BUFFER_CONFIG : PLAYBACK_BUFFER_CONFIG;
  const active = useRef({
    identity, source: { uri, bufferConfig },
  });
  if (active.current.identity !== identity) {
    active.current = { identity, source: { uri, bufferConfig } };
  }
  return active.current.source;
}
