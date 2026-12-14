import {tmdbSession} from './src/auth/tmdbSession';
import {TMDB_API, TMDB_DIRECT_API} from './tmdbEndpoints';

// A slot follows the actual transport through cancellation and body parsing.
const pending = new Map<string, Promise<unknown>>();
function requestSlots(limit: number) {
  const waiters: Array<() => void> = [];
  let active = 0;
  return async function run<T>(load: () => Promise<T>): Promise<T> {
    if (active === limit) await new Promise<void>(resolve => waiters.push(resolve));
    else active++;
    try { return await load(); }
    finally {
      const next = waiters.shift();
      if (next) next();
      else active--;
    }
  };
}

export const inCatalogSlot = requestSlots(3);
const inTmdbSlot = requestSlots(8);

function attempt<T>(load: (signal: AbortSignal) => Promise<T>, slot = inCatalogSlot): Promise<T> {
  return slot(async () => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Catalog request timed out'));
      }, 10_000);
    });
    try { return await Promise.race([load(controller.signal), deadline]); }
    finally { clearTimeout(timer); }
  });
}

function singleFlight<T>(key: string, run: () => Promise<T>): Promise<T> {
  const existing = pending.get(key);
  if (existing) return existing as Promise<T>;
  const request = run().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

export function catalogRequest<T>(key: string, load: (signal: AbortSignal) => Promise<T>): Promise<T> {
  return singleFlight(key, async () => {
    for (let retry = 0; ; retry++) {
      try { return await attempt(load); } catch (error) {
        if (retry === 2) throw error;
        await new Promise<void>(resolve => setTimeout(resolve, 400 + Math.floor(Math.random() * 801)));
      }
    }
  });
}

class MetadataHttpError extends Error {
  constructor(readonly status: number) {
    super(`Metadata request returned HTTP ${status}`);
  }
}

async function fetchTmdb(url: string, options: RequestInit) {
  const session = tmdbSession();
  if (!session) throw new MetadataHttpError(401);
  const send = (token: string) => fetch(url, {
    ...options, headers: {...options.headers, Authorization: 'Bearer ' + token},
  });
  const response = await send(session.token);
  if (response.status !== 401 || options.signal?.aborted) return response;
  const fresh = await session.refresh().catch(() => null);
  if (!fresh || options.signal?.aborted) throw new MetadataHttpError(401);
  return send(fresh);
}

async function fetchJson(url: string, signal: AbortSignal, reload = false) {
  // 'reload' avoids RN's implicit '_' parameter. The proxy uses its own '_t' parameter.
  const options: RequestInit & {cache?: 'reload'} = reload
    ? {signal, cache: 'reload', headers: {'Cache-Control': 'no-cache'}} : {signal};
  const response = url.startsWith(TMDB_API + '/') ? await fetchTmdb(url, options) : await fetch(url, options);
  if (!response.ok) throw new MetadataHttpError(response.status);
  return response.json();
}

export function catalogJson(url: string, mode?: 'reload') {
  const proxy = url.startsWith(TMDB_DIRECT_API + '/') ? TMDB_API + url.slice(TMDB_DIRECT_API.length) : url;
  if (!proxy.startsWith(TMDB_API + '/')) return catalogRequest(url, signal => fetchJson(url, signal));

  const reload = mode === 'reload';
  return singleFlight(reload ? 'reload:' + proxy : proxy, async () => {
    try {
      const url = reload ? proxy + (proxy.includes('?') ? '&' : '?') + '_t=' + Date.now() : proxy;
      return await attempt(signal => fetchJson(url, signal, reload), inTmdbSlot);
    } catch (error) {
      if (error instanceof SyntaxError || (error instanceof MetadataHttpError &&
        error.status !== 429 && !(error.status >= 500 && error.status < 600))) throw error;
      const direct = TMDB_DIRECT_API + proxy.slice(TMDB_API.length);
      return attempt(signal => fetchJson(direct, signal, reload), inTmdbSlot);
    }
  });
}
