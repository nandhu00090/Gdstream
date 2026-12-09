import {TMDB_API, TMDB_IMAGES} from '../tmdbEndpoints';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {Image} from 'react-native';
import {catalogJson} from '../catalogRequests';
import {EpisodeMetadataCache, EPISODE_TTL, episodeIdentity, selectSeriesBackdrops} from '../src/components/episodeMetadata';

jest.mock('../catalogRequests', () => ({catalogJson: jest.fn()}));
jest.mock('@react-native-async-storage/async-storage', () => {
  const rows = new Map<string, string>();
  return {getAllKeys: async () => [...rows.keys()], getMany: async (keys: string[]) => Object.fromEntries(keys.map(k => [k, rows.get(k)])),
    setItem: async (k: string, value: string) => { rows.set(k, value); }, clear: async () => rows.clear()};
});
const json = jest.mocked(catalogJson);
const show = {title: 'North Coast', year: '2022'};
const found = {id: 19, name: show.title, first_air_date: '2022-01-01', poster_path: '/show.jpg'};
const season = (n: number) => ({season_number: n, episodes: [{episode_number: 1, name: 'Tide', still_path: '/tide.jpg',
  overview: 'A storm arrives.', runtime: 51, vote_average: 8.3, air_date: '2023-02-03'}]});
const live = () => false;

test('season snapshots survive restart, prefetch stills and coalesce concurrent reads; stale data stays visible offline', async () => {
  await AsyncStorage.clear();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(100);
  const prefetch = jest.spyOn(Image, 'prefetch').mockResolvedValue(true);
  try {
    json.mockImplementation(async url => url.includes('search/tv') ? {results: [found]} : season(Number(url.match(/season\/(\d+)/)?.[1])));
    const initial = new EpisodeMetadataCache();
    await Promise.all([initial.load(show, [2, 1], 'test', live), initial.load(show, [2, 1], 'test', live)]);
    expect(json).toHaveBeenCalledTimes(3);
    expect(json.mock.calls.map(([url]) => url.match(/season\/(\d+)/)?.[1]).filter(Boolean)).toEqual(['2', '1']);
    // Simulate a season persisted before artwork moved behind the proxy.
    const legacySeason = initial.season(show, 2)!;
    await AsyncStorage.setItem('onyx.tmdb.episodes.v1.season.19.2',
      JSON.stringify(legacySeason).split(TMDB_IMAGES).join('https://image.tmdb.org/t/p'));
    const restarted = new EpisodeMetadataCache();
    await restarted.hydrate();
    const id = {title: 'A local alias', tmdbId: 19};
    const ep = restarted.season(id, 2)?.episodes[1];
    expect(ep).toEqual({seasonNumber: 2, episodeNumber: 1, episodeTitle: 'Tide', stillUrl: TMDB_IMAGES + '/w500/tide.jpg',
      overview: 'A storm arrives.', runtime: 51, rating: 8.3, airDate: '2023-02-03'});
    expect(restarted.series(show)?.poster_path).toBe('/show.jpg');
    await restarted.load({...show, title: 'NORTH.COAST'}, [2, 1], 'test', live);
    expect(json).toHaveBeenCalledTimes(3);
    expect(prefetch).toHaveBeenCalledTimes(2); // once per process, even across multiple season requests
    clock.mockReturnValue(101 + EPISODE_TTL);
    json.mockRejectedValue(new Error('offline'));
    const refreshing = restarted.load(show, [2], 'test', live);
    expect(restarted.season(show, 2)?.episodes[1]).toBe(ep);
    await refreshing;
    expect(restarted.season(show, 2)?.episodes[1]).toBe(ep);
    json.mockImplementation(async url => url.includes('search/tv') ? {results: [found]} : {episodes: [{episode_number: 1, name: 'New tide'}]});
    await restarted.load(show, [2], 'test', live);
    expect(restarted.season(show, 2)?.episodes[1]).toMatchObject({episodeTitle: 'New tide', stillUrl: ep!.stillUrl, rating: 8.3});
    expect(restarted.season(show, 1)?.episodes[1].episodeTitle).toBe('Tide');
    expect(restarted.season({...show, tmdbId: 73}, 2)).toBeUndefined();
  } finally { clock.mockRestore(); prefetch.mockRestore(); json.mockReset(); }
});

test('archive entry paths and standalone filenames resolve to the same season and episode', () => {
  const direct = episodeIdentity({name: 'North.Coast.S02E01.Tide.mp4'});
  const zip = episodeIdentity({name: 'E01.mkv', outerName: 'North.Coast.S01-S04.zip', archiveEntryPath: 'Season 2/E01.mkv'});
  expect(zip?.show.title).toBe(direct?.show.title);
  expect(zip?.code).toBe('S02E01');
  expect(episodeIdentity({name: 'Episode 1.mkv', _parentPath: '/0:/North%20Coast/Season%202/'})?.code).toBe('S02E01');
  expect(episodeIdentity({name: 'E01.mkv', _parentPath: '/0:/Harbor/Season%202/'})?.show.title).toBe('Harbor');
  expect(episodeIdentity({name: 'E01.mkv', _parentPath: '/0:/Downloads/Season%202/', _historyKey: 'saved', metadata: {title: 'Harbor'}})?.show.title).toBe('Harbor');
  expect(episodeIdentity({name: 'North.Coast.S02E01.en.srt'})).toBeUndefined();
  expect(episodeIdentity({name: 'Film.2022.mkv'})).toBeUndefined();
});

test('Series Detail caches its highest-voted English landscape and neutral fallback across launches', async () => {
  const art = (file_path: string, iso_639_1: string | null, aspect_ratio: number, vote_average: number, vote_count: number) =>
    ({file_path, iso_639_1, aspect_ratio, vote_average, vote_count});
  const images = [
    art('/portrait.jpg', 'en', 0.67, 10, 300), art('/neutral.jpg', null, 1.78, 9.5, 100),
    art('/other.jpg', 'fr', 2, 10, 299), art('/popular.jpg', 'en', 1.78, 5, 90),
    art('/tied.jpg', 'en', 1.78, 8, 2), art('/english.jpg', 'en', 1.5, 8, 16),
  ];
  await AsyncStorage.clear();
  json.mockReset().mockResolvedValue({id: 314, backdrops: images});
  try {
    const cache = new EpisodeMetadataCache();
    await Promise.all([cache.loadBackdrop(314, 'test'), cache.loadBackdrop(314, 'test')]);
    expect(json).toHaveBeenCalledWith(TMDB_API + '/tv/314/images?include_image_language=en,null&api_key=test');
    const restarted = new EpisodeMetadataCache();
    await restarted.loadBackdrop(314, 'test');
    expect(restarted.backdrop(314)).toMatchObject({english: '/english.jpg', neutral: '/neutral.jpg'});
    expect(json).toHaveBeenCalledTimes(1);
    expect(selectSeriesBackdrops(images.slice(0, 3))).toEqual({english: null, neutral: '/neutral.jpg'});
    expect(selectSeriesBackdrops([])).toEqual({english: null, neutral: null});
  } finally { json.mockReset(); }
});

test('a regional series uses its original language, then any worldwide landscape, and retains the result on restart', async () => {
  await AsyncStorage.clear();
  const rows = (iso_639_1: string) => ({iso_639_1, file_path: '/' + iso_639_1 + '.jpg', aspect_ratio: 1.78});
  expect(selectSeriesBackdrops([rows('fr'), rows('te')], 'te').regional).toBe('/te.jpg');
  json.mockReset().mockImplementation(async url => ({id: 458,
    backdrops: url.includes('include_image_language') ? [] : [rows('fr')]}));
  const cache = new EpisodeMetadataCache();
  await cache.loadBackdrop(458, 'test', 'te');
  expect(json.mock.calls.map(([url]) => url)).toEqual([
    TMDB_API + '/tv/458/images?include_image_language=en,null,te&api_key=test', TMDB_API + '/tv/458/images?api_key=test']);
  const restarted = new EpisodeMetadataCache();
  await restarted.loadBackdrop(458, 'test', 'te');
  expect(restarted.backdrop(458)).toMatchObject({english: null, neutral: null, regional: '/fr.jpg'});
  expect(json).toHaveBeenCalledTimes(2);
});
