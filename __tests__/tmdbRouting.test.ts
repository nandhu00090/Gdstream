import {heroCandidates, selectHero} from '../src/components/heroReleases';
import {resolveTitleMetadata} from '../src/components/titleDiscovery';
import {catalogJson} from '../catalogRequests';
import {bindTmdbSession} from '../src/auth/tmdbSession';
import {TMDB_API, TMDB_IMAGES} from '../tmdbEndpoints';
import {artworkTarget, titleArtwork, TitleArtworkCache} from '../src/components/tmdbArtwork';
import {CollectionMetadataCache} from '../src/components/collectionMetadata';
import {parseMediaFilename, isUsableCachedMetadata} from '../mediaClassification';
import {searchTmdbTitle} from '../src/components/tmdbSearch';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async () => null, getAllKeys: async () => [], setItem: async () => {}, setMany: async () => {},
}));

const proxy = TMDB_API;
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

test.each(['movie', 'tv', 'collection'] as const)('%s search uses the authenticated proxy exclusively', async kind => {
  const search = () => kind === 'collection'
    ? new CollectionMetadataCache().lookup('High Tide', true)
    : searchTmdbTitle(kind, true, 'High Tide', '2026');
  const hit = {id: 17, title: 'High Tide', name: 'High Tide', release_date: '2026-01-01', first_air_date: '2026-01-01'};
  fetchMock.mockResolvedValue(response(200, {results: [hit]}));
  expect(await search()).toMatchObject({id: 17});
  expect(urls()).toHaveLength(1);
  const path = urls()[0].slice(proxy.length);
  expect(path).toContain('/search/' + kind + '?query=');
  expect(urls()).toEqual([proxy + path]);

  fetchMock.mockClear().mockResolvedValueOnce(response(503));
  await expect(search()).rejects.toThrow('HTTP 503');
  expect(urls()).toEqual([proxy + path]);
});

const season = '/tv/17/season/2?language=ta-IN';

test.each([429, 500, 502, 504, 'network'])('concurrent readers share a single failure after %s', async failure => {
  if (failure === 'network') fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
  else fetchMock.mockResolvedValueOnce(response(Number(failure)));
  const request = catalogJson(proxy + season);
  expect(catalogJson(direct + season)).toBe(request);
  await expect(request).rejects.toThrow();
  expect(urls()).toEqual([proxy + season]);
});

test('a manual artwork refresh bypasses an in-flight cached read on the proxy', async () => {
  let finish!: (value: unknown) => void;
  fetchMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(response(200, {fresh: true}));
  const path = '/movie/17/images';
  const ordinary = catalogJson(proxy + path);
  const forced = catalogJson(proxy + path, 'reload');
  expect(catalogJson(proxy + path, 'reload')).toBe(forced);
  await expect(forced).resolves.toEqual({fresh: true});
  expect(urls()).toEqual([proxy + path, expect.stringMatching(/\/movie\/17\/images\?_t=\d+$/)]);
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
  const art = await new TitleArtworkCache().load(target, true, false, {at: now, reason: 'poster-only'});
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

test('a timed-out proxy request aborts without direct fallback', async () => {
  jest.useFakeTimers();
  fetchMock.mockImplementationOnce(() => new Promise(() => {}));
  const rejected = expect(catalogJson(proxy + season)).rejects.toThrow('timed out');
  await jest.advanceTimersByTimeAsync(10000);
  await rejected;
  expect(urls()).toEqual([proxy + season]);
  expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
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

test('foreign hosts, other ports and the public CDN never receive Firebase credentials', async () => {
  fetchMock.mockResolvedValue(response(200, {}));
  await catalogJson(direct + '/movie/17?api_key=fixture&language=en');
  for (const uri of [proxy.replace('/3', '.example/3'), proxy.replace('/3', ':444/3'),
    proxy.replace('https:', 'http:'), 'https://image.tmdb.org/t/p/w500/test.jpg']) {
    await catalogJson(uri);
  }
  expect(urls()[0]).toBe(proxy + '/movie/17?language=en');
  expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer initial');
  for (const [, options] of fetchMock.mock.calls.slice(1)) expect(options.headers?.Authorization).toBeUndefined();
});

test('refresh failure is sanitized and cannot trigger the direct fallback', async () => {
  refresh.mockRejectedValueOnce(new Error('private failure detail'));
  fetchMock.mockResolvedValue(response(401));
  await expect(catalogJson(proxy + season)).rejects.toThrow('Metadata request returned HTTP 401');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('first search accepts a numeric subtitle match and fetches full details through the authenticated proxy', async () => {
  const hit = {id: 617126, title: 'The Fantastic 4: First Steps', release_date: '2025-07-23'};
  fetchMock.mockResolvedValueOnce(response(200, {results: [
    {...hit, id: 3, title: 'Fantastic Neighbors', popularity: 999}, hit,
  ]})).mockResolvedValueOnce(response(200, {...hit, vote_average: 7.7, overview: 'Four heroes.',
    images: {backdrops: [{file_path: '/wide.jpg', width: 1920, height: 1080, iso_639_1: 'en'}]},
    credits: {cast: [{id: 9, name: 'Actor', profile_path: '/actor.jpg'}], crew: [{name: 'Director', job: 'Director'}]}}));
  const result = await resolveTitleMetadata('movie', true, 'The Fantastic Four- First Steps', '2025', 'en',
    {tmdbId: -1, cast: 'One, Two', poster: '/poster.jpg'}, 'explicit');
  expect(result?.meta).toMatchObject({tmdbId: hit.id, rating: '7.7', director: 'Director', overview: 'Four heroes.',
    backdrop: TMDB_IMAGES + '/w1280/wide.jpg', cast: [{profileUrl: TMDB_IMAGES + '/w185/actor.jpg'}]});
  expect(urls()).toHaveLength(2);
  expect(urls()[0]).toContain('/search/movie?query=The%20Fantastic%20Four%20First%20Steps&year=2025');
  expect(urls()[1]).toContain('/movie/617126?append_to_response=credits,images,');
  expect(urls()[1]).toContain('include_image_language=null,en');
  for (const [url, init] of fetchMock.mock.calls) {
    expect(url.startsWith(proxy + '/')).toBe(true);
    expect(init.headers.Authorization).toBe('Bearer initial');
    expect(init.headers.Origin).toBeUndefined();
  }
});

test('a season-subtitled folder matches the verified Harry Potter TV series and never the movie', async () => {
  const full = "Harry Potter and the Philosopher's Stone";
  const info = parseMediaFilename(full + ' (2026)', true);
  const movie = {id: 801, media_type: 'movie', title: full, release_date: '2001-11-16'};
  const other = {id: 802, name: 'Harry Potter', first_air_date: '2026-01-01', popularity: 1000};
  const series = {id: 803, name: 'Harry Potter', first_air_date: '2026-10-01', poster_path: '/magic.jpg'};
  const stale = {mediaType: 'movie' as const, tmdbId: movie.id, year: '2001', poster: '/old.jpg'};
  expect(isUsableCachedMetadata(stale, info)).toBe(false);
  expect(JSON.parse(artworkTarget(stale, true, info.searchTitle, info.year)).slice(0, 2)).toEqual(['tv', 0]);
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes('/search/tv?')) return response(200, {results: url.includes('query=Harry%20Potter&')
      ? [movie, other, series] : []});
    if (url.includes('/tv/802')) return response(200, {...other, seasons: [{name: 'Another story'}]});
    if (url.includes('/tv/803')) return response(200, {...series, seasons: [
      {name: full.replace("'", '’'), season_number: 1, air_date: '2026-10-01'}]});
    return response(404);
  });
  const resolved = await resolveTitleMetadata('tv', true, info.searchTitle, info.year, '', stale);
  expect(resolved?.meta).toMatchObject({tmdbId: 803, mediaType: 'tv', year: '2026', title: 'Harry Potter'});
  expect(resolved?.meta.poster).toContain('/magic.jpg');
  expect(urls()[0]).toContain('query=' + encodeURIComponent(full));
  expect(urls()).toContain(proxy + '/search/tv?query=Harry%20Potter&first_air_date_year=2026');
  expect(urls()).toContain(proxy + '/tv/803');
  expect(urls().every(url => url.startsWith(proxy + '/search/tv?') || url.startsWith(proxy + '/tv/80'))).toBe(true);
  expect(urls().some(url => url.includes('/801'))).toBe(false);
});

test('a common leading prefix needs season evidence, even with a matching year', async () => {
  fetchMock.mockImplementation(async (url: string) => response(200, url.includes('/search/tv?')
    ? {results: [{id: 701, name: 'Blue Sky', first_air_date: '2026-01-01'},
        {id: 702, title: 'Blue Sky Above Us', media_type: 'movie', release_date: '2026-01-01'}]}
    : {id: 701, seasons: [{name: 'Season 1'}]}));
  expect(await searchTmdbTitle('tv', true, 'Blue Sky Above Us', '2026')).toBeNull();
  expect(urls()).toContain(proxy + '/tv/701');
  expect(urls().some(url => url.includes('/movie'))).toBe(false);
});

test('a stale TV ID can recover the parent series despite initials, season subtitle and season year', async () => {
  const hit = {id: 97204, name: 'Strike', first_air_date: '2017-08-27'};
  fetchMock.mockImplementation(async (uri: string) => {
    if (uri.includes('/tv/97203?')) return response(404);
    if (uri.includes('/search/tv?')) return response(200, {results: uri.includes('query=Strike') ? [hit] : []});
    return response(200, {...hit, vote_average: 8.3, overview: 'A detective investigates.', backdrop_path: '/strike.jpg',
      created_by: [{name: 'Creator'}], credits: {cast: [{id: 1, name: 'Detective', profile_path: '/portrait.jpg'}]}});
  });
  const result = await resolveTitleMetadata('tv', true, 'C B Strike- Troubled Blood', '2022', '', {
    mediaType: 'tv', tmdbId: 97203, poster: '/stale.jpg', detailsRefreshAfter: Date.now() + 100000,
  }, 'explicit');
  expect(result?.meta).toMatchObject({tmdbId: hit.id, rating: '8.3', director: 'Creator', overview: 'A detective investigates.',
    backdrop: TMDB_IMAGES + '/w780/strike.jpg', cast: [{profileUrl: TMDB_IMAGES + '/w185/portrait.jpg'}]});
  expect(urls().every(url => url.startsWith(proxy + '/'))).toBe(true);
});

test('manual artwork repair distinguishes unmatched search, HTTP and transport failures without logging credentials', async () => {
  const log = jest.spyOn(require('../src/utils/debugMode'), 'writeDebugLog').mockImplementation(() => {});
  const cache = new TitleArtworkCache();
  try {
    const target = artworkTarget({title: 'Missing'}, false);
    fetchMock.mockResolvedValueOnce(response(200, {results: []}));
    await cache.load(target, true, false, {at: 1, reason: 'missing'});
    expect(log).toHaveBeenCalledWith('TMDB_BACKDROP_REPAIR', expect.stringContaining('search=NO_MATCH'));
    fetchMock.mockResolvedValueOnce(response(403));
    await cache.load(target, true, false, {at: 2, reason: 'missing'});
    expect(log).toHaveBeenCalledWith('TMDB_BACKDROP_REPAIR', expect.stringContaining('search=HTTP_403'));
    fetchMock.mockResolvedValueOnce(response(503)).mockRejectedValueOnce(new TypeError('private transport message'));
    await cache.load(artworkTarget({tmdbId: 98204}, false), true, false, {at: 3, reason: 'missing'});
    const lines = JSON.stringify(log.mock.calls);
    expect(lines).toContain('details=HTTP_503');
    expect(lines).toContain('images=NETWORK_ERROR');
    expect(lines).not.toMatch(/private transport message|Bearer|https:/);
  } finally { log.mockRestore(); }
});

test('a retired ID with no detail cache is excluded even when search still lists it first', async () => {
  const stale = {id: 81500, title: 'Ramayana', release_date: '2026-10-01'};
  const current = {...stale, id: 81501, title: 'Ramayana: Part One', original_language: 'hi'};
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes('/movie/81500?')) return response(404);
    if (url.includes('/search/movie?')) return response(200, {results: [stale, current]});
    if (!url.includes('/movie/81501?')) return response(500);
    return response(200, {...current, overview: 'An epic journey.', vote_average: 8, poster_path: '/poster.jpg',
      images: {backdrops: [{file_path: '/frame.jpg', iso_639_1: null, aspect_ratio: 1.78}],
        posters: [], logos: [{file_path: '/logo.png', iso_639_1: 'en'}]},
      credits: {cast: [{id: 11, name: 'Ranbir Kapoor', profile_path: '/rk.jpg'}],
        crew: [{job: 'Director', name: 'Director'}]}});
  });
  const changed = jest.fn();
  const unsubscribe = titleArtwork.subscribe(changed);
  const result = await resolveTitleMetadata('movie', true, stale.title, '2026', 'hi',
    {tmdbId: stale.id, cast: 'Ranbir Kapoor, Yash', poster: '/old.jpg'}, 'explicit');
  unsubscribe();
  expect(result?.meta).toMatchObject({tmdbId: current.id, director: 'Director', rating: '8.0',
    overview: 'An epic journey.', cast: [{profileUrl: TMDB_IMAGES + '/w185/rk.jpg'}]});
  expect(urls()).toHaveLength(3);
  const full = new URL(urls()[2]);
  expect(full.searchParams.get('append_to_response')).toContain('credits,images');
  expect(full.searchParams.get('include_image_language')?.split(',').sort()).toEqual(['en','hi','kn','ml','null','ta','te']);
  expect(changed).toHaveBeenCalled();
  expect(titleArtwork.snapshot(artworkTarget(result!.meta, false))).toMatchObject({
    heroBackdropIsTextless: true, logoUrl: TMDB_IMAGES + '/w500/logo.png'});
  const item = {name: 'Ramayana.mkv', tmdbId: stale.id};
  const candidates = heroCandidates([{item, key: 'epic', series: false, episodes: [], upload: 0}], {[item.name]: result!.meta});
  expect(selectHero(candidates, {}, '2026-12-01', titleArtwork.getHeroBackdrops())[0]).toMatchObject({
    identity: 'movie/81501', backdrop: TMDB_IMAGES + '/w1280/frame.jpg'});
  await resolveTitleMetadata('movie', true, stale.title, '2026', 'hi', result!.meta, 'explicit');
  expect(urls()).toHaveLength(3);
});

test('a first search can itself return a retired ID and recover without a cached ID', async () => {
  const hit = {id: 81502, title: 'Avarachan and Sons', release_date: '2026-04-01'};
  const fresh = {...hit, id: 81503};
  fetchMock.mockResolvedValueOnce(response(200, {results: [hit]})).mockResolvedValueOnce(response(404))
    .mockResolvedValueOnce(response(200, {results: [hit, fresh]}))
    .mockResolvedValueOnce(response(200, {...fresh, overview: 'A family.'}));
  const result = await resolveTitleMetadata('movie', true, 'Avarachan & Sons', '2026', '', undefined);
  expect(result?.meta).toMatchObject({tmdbId: fresh.id, overview: 'A family.'});
  expect(urls().filter(url => url.includes('/movie/81502?'))).toHaveLength(1);
});

test.each([
  ['Vishwanath and Sons', 'Vishwanath & Sons', '2027-01-01'],
  ['Avarachan & Sons', 'Avarachan and Sons', ''],
  ['Vaazha II: Biopic of a Billion Bros', 'Vaazha 2', '2026-04-01'],
  ['Vaazha 3 - A Sequel', 'Vaazha III', '2026-01-01'],
])('search for %s drops the year and tries a simplified spelling', async (title, alternate, release_date) => {
  const hit = {id: 81504, title: alternate, release_date, vote_count: 0, original_language: 'unknown'};
  fetchMock.mockImplementation(async (uri: string) => response(200, {
    results: new URL(uri).searchParams.get('query') === alternate ? [hit] : [],
  }));
  expect(await searchTmdbTitle('movie', true, title, '2026', 'ml')).toEqual(hit);
  expect(urls()[0]).toContain('&year=2026');
  expect(urls()[1]).toBe(urls()[0].replace('&year=2026', ''));
  expect(new Set(urls()).size).toBe(urls().length);
});

test('cast confirms an ambiguous subtitle match despite a shifted date and low popularity', async () => {
  const hit = {id: 81505, title: 'Ramayana: The Beginning', release_date: '2026-11-01', popularity: 90};
  const other = {...hit, id: 81506, release_date: '2025-12-31', popularity: 0};
  fetchMock.mockImplementation(async (uri: string) => {
    if (uri.includes('/search/movie?')) return response(200, {results: [hit, other]});
    return response(200, {cast: [{name: uri.includes('/81506/') ? 'Yash' : 'Another Actor'}]});
  });
  expect(await searchTmdbTitle('movie', true, 'Ramayana', '2026', '', undefined, {cast: ['Yash']})).toEqual(other);
});
