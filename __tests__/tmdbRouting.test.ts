import {catalogJson} from '../catalogRequests';
import {bindTmdbSession} from '../src/auth/tmdbSession';
import {TMDB_IMAGES} from '../tmdbEndpoints';
import {artworkTarget, TitleArtworkCache} from '../src/components/tmdbArtwork';
import {CollectionMetadataCache} from '../src/components/collectionMetadata';
import {searchTmdbTitle} from '../src/components/tmdbSearch';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async () => null, getAllKeys: async () => [], setItem: async () => {}, setMany: async () => {},
}));

const proxy = 'https://onyx-tmdb-proxy.ambalartssb01.workers.dev/3';
const direct = 'https://api.themoviedb.org/3';
const originalFetch = globalThis.fetch;
const fetchMock = jest.fn();
const response = (status: number, body?: unknown) => ({status, ok: status >= 200 && status < 300, json: async () => body});
const urls = () => fetchMock.mock.calls.map(([url]) => url);

let active: {uid: string; idToken: string} | null;
let unbind: () => void;
const refresh = jest.fn(async () => { active = {uid: 'user', idToken: 'rotated'}; });
beforeEach(() => {
  globalThis.fetch = fetchMock.mockReset();
  active = {uid: 'user', idToken: 'initial'};
  unbind = bindTmdbSession(() => active, refresh.mockClear());
});
afterEach(() => { unbind(); globalThis.fetch = originalFetch; jest.useRealTimers(); });

test.each(['movie', 'tv', 'collection'] as const)('%s search uses the proxy first and preserves the query on fallback', async kind => {
  const search = () => kind === 'collection'
    ? new CollectionMetadataCache().lookup('High Tide', 'test')
    : searchTmdbTitle(kind, 'test', 'High Tide', '2026');
  const hit = {id: 17, title: 'High Tide', name: 'High Tide', release_date: '2026-01-01', first_air_date: '2026-01-01'};
  fetchMock.mockResolvedValue(response(200, {results: [hit]}));
  expect(await search()).toMatchObject({id: 17});
  expect(urls()).toHaveLength(1);
  const path = urls()[0].slice(proxy.length);
  expect(path).toContain('/search/' + kind + '?api_key=test&query=');
  expect(urls()).toEqual([proxy + path]);

  fetchMock.mockClear().mockResolvedValueOnce(response(503));
  expect(await search()).toMatchObject({id: 17});
  expect(urls()).toEqual([proxy + path, direct + path]);
});

const season = '/tv/17/season/2?api_key=test&language=ta-IN';

test.each([429, 500, 502, 504, 'network'])('concurrent readers share exactly one direct retry after %s', async failure => {
  if (failure === 'network') fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
  else fetchMock.mockResolvedValueOnce(response(Number(failure)));
  fetchMock.mockResolvedValueOnce(response(502));
  const request = catalogJson(proxy + season);
  expect(catalogJson(direct + season)).toBe(request);
  await expect(request).rejects.toThrow('HTTP 502');
  expect(urls()).toEqual([proxy + season, direct + season]);
});

test('a manual artwork refresh bypasses an in-flight cached read on the proxy and its direct retry', async () => {
  let finish!: (value: unknown) => void;
  fetchMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(response(503)).mockResolvedValueOnce(response(200, {fresh: true}));
  const path = '/movie/17/images?api_key=test';
  const ordinary = catalogJson(proxy + path);
  const forced = catalogJson(proxy + path, 'reload');
  expect(catalogJson(proxy + path, 'reload')).toBe(forced);
  await expect(forced).resolves.toEqual({fresh: true});
  expect(urls()).toEqual([proxy + path, expect.stringMatching(/\/movie\/17\/images\?api_key=test&_t=\d+$/), direct + path]);
  for (const [, options] of fetchMock.mock.calls.slice(1)) {
    expect(options).toMatchObject({cache: 'reload', headers: {'Cache-Control': 'no-cache'}});
  }
  finish(response(200, {fresh: false}));
  await expect(ordinary).resolves.toEqual({fresh: false});
});

test.each(['movie', 'tv'] as const)('forced %s artwork repair fetches Tamil landscapes through the worldwide proxy URL', async kind => {
  const now = Date.now(), id = 716;
  jest.useFakeTimers().setSystemTime(now);
  const path = '/3/' + kind + '/' + id;
  fetchMock.mockImplementation(async (uri: string) => {
    const url = new URL(uri);
    if (url.pathname === path) return response(200, {id, original_language: 'ta', poster_path: '/poster.jpg', backdrop_path: '/other.jpg'});
    const regional = url.searchParams.get('_t') === String(now) &&
      !url.searchParams.has('language') && !url.searchParams.has('include_image_language');
    return response(200, {id, backdrops: regional ? [{file_path: '/tamil.jpg', iso_639_1: 'ta', width: 1920, height: 1080}] : []});
  });
  const target = artworkTarget({tmdbId: id, mediaType: kind, originalLanguage: 'ta-IN', poster: '/poster.jpg'}, kind === 'tv');
  const art = await new TitleArtworkCache().load(target, 'test', false, {at: now, reason: 'poster-only'});
  expect(art?.heroBackdropUrl).toBe(TMDB_IMAGES + '/w1280/tamil.jpg');
  expect(art?.detailBackdrops).toEqual([art?.heroBackdropUrl]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  for (const [uri, options] of fetchMock.mock.calls) {
    const url = new URL(uri);
    expect(url.origin).toBe(new URL(proxy).origin);
    expect(url.searchParams.getAll('_t')).toEqual([String(now)]);
    expect(url.searchParams.has('language')).toBe(false);
    expect(options.headers['Cache-Control']).toBe('no-cache');
    if (url.pathname === path) expect(url.searchParams.get('include_image_language')?.split(',')).toContain('ta');
    else {
      expect(url.pathname).toBe(path + '/images');
      expect(url.searchParams.has('include_image_language')).toBe(false);
    }
  }
});

test('a timed-out proxy request aborts before the direct attempt gets a fresh signal', async () => {
  jest.useFakeTimers();
  fetchMock.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(response(200, {episodes: []}));
  const request = catalogJson(proxy + season);
  await jest.advanceTimersByTimeAsync(9999);
  expect(urls()).toEqual([proxy + season]);
  await jest.advanceTimersByTimeAsync(1);
  await expect(request).resolves.toEqual({episodes: []});
  expect(urls()).toEqual([proxy + season, direct + season]);
  const signals = fetchMock.mock.calls.map(([, options]) => options.signal);
  expect(signals.map(signal => signal.aborted)).toEqual([true, false]);
});

test.each([400, 403, 404])('terminal HTTP %i does not contact direct TMDB', async status => {
  fetchMock.mockResolvedValue(response(status));
  await expect(catalogJson(proxy + season)).rejects.toThrow('HTTP ' + status);
  expect(urls()).toEqual([proxy + season]);
});

test('non-TMDB requests keep their original host and path', async () => {
  const url = 'https://catalog.example/3/movie/17';
  fetchMock.mockResolvedValue(response(200, {}));
  await catalogJson(url);
  expect(urls()).toEqual([url]);
});

test('metadata and artwork share a single forced refresh, preserving reload headers and URLs', async () => {
  fetchMock.mockImplementation(async (_url, options) =>
    options.headers.Authorization === 'Bearer initial' ? response(401) : response(200, {id: 17}));
  const results = await Promise.all([catalogJson(proxy + season), catalogJson(proxy + '/movie/17/images', 'reload')]);
  expect(results).toEqual([{id: 17}, {id: 17}]);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(4);
  for (const uri of new Set(urls())) {
    const calls = fetchMock.mock.calls.filter(([url]) => url === uri);
    expect(calls.map(([, options]) => options.headers.Authorization)).toEqual(['Bearer initial', 'Bearer rotated']);
    expect(uri).not.toMatch(/initial|rotated/);
    if (uri.includes('/images')) {
      for (const [, options] of calls) expect(options.headers['Cache-Control']).toBe('no-cache');
    }
  }
});

test('a second 401 is terminal and never triggers a direct retry', async () => {
  fetchMock.mockResolvedValue(response(401));
  await expect(catalogJson(proxy + season)).rejects.toThrow('HTTP 401');
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(urls()).toEqual([proxy + season, proxy + season]);
});

test('missing, signed-out and replaced sessions cannot send a token or retry across accounts', async () => {
  active = null;
  await expect(catalogJson(proxy + season)).rejects.toThrow('HTTP 401');
  unbind();
  await expect(catalogJson(proxy + season)).rejects.toThrow('HTTP 401');
  expect(fetchMock).not.toHaveBeenCalled();
  active = {uid: 'user', idToken: 'initial'};
  unbind = bindTmdbSession(() => active, async () => { active = {uid: 'other', idToken: 'replacement'}; });
  fetchMock.mockResolvedValue(response(401));
  await expect(catalogJson(proxy + season)).rejects.toThrow('HTTP 401');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('direct fallback, foreign hosts, other ports and the public CDN never receive Firebase credentials', async () => {
  fetchMock.mockResolvedValueOnce(response(503)).mockResolvedValue(response(200, {}));
  await catalogJson(proxy + season);
  for (const uri of [proxy.replace('/3', '.example/3'), proxy.replace('/3', ':444/3'),
    proxy.replace('https:', 'http:'), 'https://image.tmdb.org/t/p/w500/test.jpg']) {
    await catalogJson(uri);
  }
  expect(urls()[1]).toBe(direct + season);
  expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer initial');
  for (const [, options] of fetchMock.mock.calls.slice(1)) expect(options.headers?.Authorization).toBeUndefined();
});

test('refresh failure is sanitized and cannot trigger the direct fallback', async () => {
  refresh.mockRejectedValueOnce(new Error('private failure detail'));
  fetchMock.mockResolvedValue(response(401));
  await expect(catalogJson(proxy + season)).rejects.toThrow('Metadata request returned HTTP 401');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
