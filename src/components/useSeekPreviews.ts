import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {NativeModules} from 'react-native';

const native = NativeModules.MediaInfoModule;
const bucket = (seconds: number) => Math.max(0, Math.floor(seconds / 4) * 4);

function nearestTime(frames: Map<number, string>, seconds: number) {
  let distance = Infinity;
  let result: number | undefined;
  frames.forEach((_, at) => {
    if (Math.abs(at - seconds) < distance) { result = at; distance = Math.abs(at - seconds); }
  });
  return result;
}

export function useSeekPreviews(key: string, url: string, duration: number, stable: boolean, clock: React.RefObject<number>) {
  const frames = useMemo(() => new Map<number, string>(), [key, url]);
  // The disk index contains paths. Keep a small LRU of JPEGs as well for immediate reuse.
  const hot = useMemo(() => new Map<number, string>(), [frames]);
  const nearest = useCallback((at: number) => {
    const time = nearestTime(frames, at);
    if (time === undefined) return;
    const memory = hot.get(time);
    if (memory) { hot.delete(time); hot.set(time, memory); }
    return memory || frames.get(time);
  }, [frames, hot]);
  const [image, setImage] = useState<{key: string; uri: string}>();
  const target = useRef(-1);
  const generation = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const warming = useRef(false);
  const seekTarget = useRef<number | null>(null);
  const lastActivity = useRef(0);
  const sequence = useRef(0);

  const cancel = useCallback(() => {
    clearTimeout(debounce.current);
    generation.current++;
    warming.current = false;
    target.current = -1;
    native?.cancelSeekPreview?.();
  }, []);
  const interruptWarm = useCallback(() => {
    lastActivity.current = Date.now();
    if (warming.current) cancel();
  }, [cancel]);
  const beginSeek = useCallback((at: number) => { seekTarget.current = at; cancel(); }, [cancel]);
  const observePosition = useCallback((at: number) => {
    if (seekTarget.current !== null && Math.abs(seekTarget.current - at) < 2) {
      seekTarget.current = null;
      lastActivity.current = Date.now();
    }
  }, []);

  useEffect(() => {
    sequence.current = 0;
    seekTarget.current = null;
    setImage(undefined);
    let alive = true;
    if (key && url) native?.previewIndex?.(key)?.then((items: {sec: number; uri: string}[]) => {
      if (!alive) return;
      for (const item of items) frames.set(item.sec, item.uri);
      const uri = nearest(target.current >= 0 ? target.current : clock.current);
      if (uri) setImage({key, uri});
    }).catch(() => {});
    return () => { alive = false; cancel(); };
  }, [key, url, frames, clock, cancel, nearest]);

  const decode = useCallback(async (at: number, warm: boolean, gen: number) => {
    try {
      const frame = await native?.requestSeekPreview?.(key, url, at, warm);
      if (gen !== generation.current || !frame?.uri) return;
      frames.delete(at);
      frames.set(at, frame.uri);
      hot.delete(at);
      hot.set(at, frame.image);
      if (hot.size > 12) hot.delete(hot.keys().next().value!);
      if (frames.size > 240) frames.delete(frames.keys().next().value!);
      if (!warm || frames.size === 1) setImage({key, uri: frame.image});
    } finally { if (gen === generation.current) warming.current = false; }
  }, [key, url, frames, hot]);

  const request = useCallback((seconds: number) => {
    const at = bucket(seconds);
    if (target.current === at || !url || !key) return;
    cancel();
    lastActivity.current = Date.now();
    target.current = at;
    const uri = nearest(at);
    if (uri) setImage({key, uri});
    if (hot.has(at)) return;
    // Revalidate disk hits too: Android may reclaim cache files while a movie is open.
    const gen = generation.current;
    debounce.current = setTimeout(() => { void decode(at, false, gen).catch(() => {}); }, 50);
  }, [url, key, hot, nearest, cancel, decode]);

  useEffect(() => {
    if (!key || !url || !stable || duration <= 0 || !native?.requestSeekPreview) {
      interruptWarm();
      return;
    }
    const tick = () => {
      if (seekTarget.current !== null || warming.current || target.current >= 0 || Date.now() - lastActivity.current < 3000) return;
      const i = sequence.current++;
      // Interleave the playback head (often already in the ISO disk ring) with sparse timeline samples.
      const at = bucket(i % 2 === 0 ? clock.current : duration * (((i >> 1) * 7 + 1) % 24) / 24);
      if (frames.has(at)) return;
      warming.current = true;
      void decode(at, true, generation.current).catch(() => {});
    };
    const start = setTimeout(tick, 3300);
    const interval = setInterval(tick, 12000);
    return () => { clearTimeout(start); clearInterval(interval); interruptWarm(); };
  }, [key, url, stable, duration, clock, frames, decode, interruptWarm]);

  return {uri: image?.key === key ? image.uri : undefined, request, cancel, beginSeek, observePosition, interruptWarm};
}
