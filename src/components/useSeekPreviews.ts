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

export function useSeekPreviews(key: string, url: string, enabled: boolean, clock: React.RefObject<number>) {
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
  const buffering = useRef(false);
  const cancel = useCallback(() => {
    clearTimeout(debounce.current);
    generation.current++;
    target.current = -1;
    native?.cancelSeekPreview?.();
  }, []);
  const bufferingChanged = useCallback((value: boolean) => {
    buffering.current = value;
    if (value) cancel();
  }, [cancel]);
  useEffect(() => { if (!enabled) cancel(); }, [cancel, enabled]);
  useEffect(() => {
    buffering.current = false;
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

  const decode = useCallback(async (at: number, gen: number) => {
    const frame = await native?.requestSeekPreview?.(key, url, at);
    if (gen !== generation.current || !frame?.uri) return;
    frames.delete(at);
    frames.set(at, frame.uri);
    hot.delete(at);
    hot.set(at, frame.image);
    if (hot.size > 12) hot.delete(hot.keys().next().value!);
    if (frames.size > 240) frames.delete(frames.keys().next().value!);
    setImage({key, uri: frame.image});
  }, [key, url, frames, hot]);

  const request = useCallback((seconds: number) => {
    const at = bucket(seconds);
    if (!enabled || buffering.current || target.current === at || !url || !key) return;
    cancel();
    target.current = at;
    const uri = nearest(at);
    if (uri) setImage({key, uri});
    if (hot.has(at)) return;
    // Revalidate disk hits too: Android may reclaim cache files while a movie is open.
    const gen = generation.current;
    debounce.current = setTimeout(() => { void decode(at, gen).catch(() => {}); }, 50);
  }, [enabled, url, key, hot, nearest, cancel, decode]);

  return {uri: image?.key === key ? image.uri : undefined, request, cancel, bufferingChanged};
}
