import {useEffect, useMemo, useRef, useState} from 'react';
import {episodeMetadata, type SeriesIdentity} from './episodeMetadata';

type Request = {show: SeriesIdentity; seasons: number[]};
type Episode = {show: SeriesIdentity; season: number};

// Only show/season identity crosses the effect boundary. Equivalent file rows
// and progress checkpoints keep the same key. Play the current season first.
export function episodePlan(episodes: (Episode | undefined)[]) {
  const requests = new Map<string, Request>();
  for (const ep of episodes) {
    if (!ep) continue;
    const key = JSON.stringify([ep.show.tmdbId, ep.show.title, ep.show.year]);
    const request: Request = requests.get(key) ?? {show: ep.show, seasons: []};
    if (!request.seasons.includes(ep.season)) request.seasons.push(ep.season);
    requests.set(key, request);
  }
  return requests.size ? JSON.stringify(Array.from(requests.values(), ({show, seasons: [first, ...others]}) =>
    ({show, seasons: [first, ...others.sort((a, b) => a - b)]}))) : '';
}

// The player and the browsed folder have independent lifetimes. The cache
// coalesces shared requests. A slow lookup may still populate a visible row
// after its placeholder has given way to the filename.
export function useEpisodePlan(key: string, enabled: boolean, placeholderMs = 0, defer = false) {
  const [settled, setSettled] = useState('');
  const completed = useRef(new Set<string>()).current;
  const requests = useMemo<Request[]>(() => key ? JSON.parse(key) : [], [key]);
  // Cold plans can still fetch in the background after a revisit. A cached
  // season or a previously resolved filename fallback is ready on frame zero.
  const pending = !!placeholderMs && enabled && !!key && settled !== key && !completed.has(key) &&
    requests.some(({show, seasons}) => seasons.some(n => !episodeMetadata.season(show, n)));
  useEffect(() => {
    if (!key || !enabled) {
      setSettled('');
      return;
    }
    let cancelled = false;
    const finish = () => {
      if (!cancelled && placeholderMs && !completed.has(key)) {
        if (completed.size >= 32) completed.delete(completed.values().next().value!);
        completed.add(key);
        setSettled(key);
      }
    };
    const timer = placeholderMs ? setTimeout(finish, placeholderMs) : undefined;
    const load = async () => {
      for (const {show, seasons} of requests) {
        if (cancelled) return;
        await episodeMetadata.load(show, seasons, enabled, () => cancelled);
      }
    };
    const start = () => { void load().then(finish, finish).finally(() => clearTimeout(timer)); };
    const frame = defer ? requestAnimationFrame(start) : undefined;
    if (!defer) start();
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, requests, completed, enabled, placeholderMs, defer]);
  return pending;
}
