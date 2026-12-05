import AsyncStorage from '@react-native-async-storage/async-storage';
import {catalogJson} from '../catalogRequests';
import {extractHeroRelease, heroCandidates, heroEnrichmentPlan, HeroReleaseCache, selectHero} from '../src/components/heroReleases';
import {type StudioEntry} from '../src/components/studioCatalog';

jest.mock('../catalogRequests', () => ({catalogJson: jest.fn()}));
jest.mock('@react-native-async-storage/async-storage', () => {
  const disk = new Map<string, string>();
  return {getItem: async (key: string) => disk.get(key) ?? null,
    setItem: async (key: string, value: string) => { disk.set(key, value); }, clear: async () => disk.clear()};
});
const request = jest.mocked(catalogJson);
const today = '2026-12-05';
const neverCancel = () => false;
const at = Date.parse(today);
function entry(title: string, id: number, year: string, upload: string, series = false): StudioEntry {
  return {key: title, upload: Date.parse(upload), series, episodes: [],
    item: {name: title, metadata: {year, tmdbId: id, rating: '8.0', backdrop: '/landscape.jpg', mediaType: series ? 'tv' : 'movie'}}};
}
beforeEach(async () => {
  await AsyncStorage.clear();
  request.mockReset();
});

test('TMDB movie dates prefer the first Indian digital release, then the first worldwide digital release, then the standard release', () => {
  const digital = (date: string) => ({type: 4, release_date: date + 'T00:00:00.000Z'});
  const global = {iso_3166_1: 'US', release_dates: [digital('2026-11-22')]};
  const india = {iso_3166_1: 'IN', release_dates: [
    {type: 3, release_date: '2026-09-08'}, digital('2026-12-09'), digital('2026-12-02'), digital('2026-11-31'),
  ]};
  const movie = (results: typeof india[]) => extractHeroRelease('movie', {release_dates: {results}, release_date: '2026-09-08'});
  expect(movie([global, india])).toMatchObject({ottReleaseDate: '2026-12-02', effectiveReleaseDate: '2026-12-02'});
  expect(movie([global]).ottReleaseDate).toBe('2026-11-22');
  expect(movie([])).toMatchObject({ottReleaseDate: undefined, effectiveReleaseDate: '2026-09-08'});
  expect(extractHeroRelease('tv', {first_air_date: '2019-04-03', last_air_date: today}).ottReleaseDate).toBe(today);
  expect(extractHeroRelease('tv', {first_air_date: '2019-04-03'}).effectiveReleaseDate).toBe('2019-04-03');
});

test('seven slots go to actual drops ahead of freshly uploaded classics, without changing catalog order', () => {
  const classics = [entry('Mumbai Express', 1, '2005', today), entry('2012', 2, '2009', today)];
  const films = Array.from({length: 6}, (_, i) => entry('Film ' + i, 10 + i, '2026', '2026-09-01'));
  const show = entry('Returning show', 10, '2019', '2025-01-01', true);
  const library = [...classics, ...films, show];
  const records: Parameters<typeof selectHero>[1] = {};
  films.forEach((_, i) => {
    const date = i === 0 ? '2026-12-04' : '2026-11-' + (10 + i);
    records['movie/' + (10 + i)] = {at, ottReleaseDate: date, effectiveReleaseDate: date};
  });
  records['tv/10'] = {at, ottReleaseDate: today, effectiveReleaseDate: today};
  records['movie/1'] = {at, effectiveReleaseDate: '2005-04-15'};
  records['movie/2'] = {at, effectiveReleaseDate: '2009-11-13'};
  const candidates = heroCandidates(library, {});
  const selection = selectHero(candidates, records, today);
  expect(selection.map(c => c.entry.key)).toEqual(['Returning show', 'Film 0', 'Film 5', 'Film 4', 'Film 3', 'Film 2', 'Film 1']);
  expect(selection.slice(0, 2).map(c => c.badge)).toEqual(['NEW', 'NEW ON OTT']);
  expect(selectHero([...candidates].reverse(), records, today)).toEqual(selection);
  expect(library.slice(0, 2)).toEqual(classics);
});

test('fills seven unique slots with recent dates then catalog favorites, excludes future dates from fresh badges', () => {
  const titles = Array.from({length: 10}, (_, i) => entry('Film ' + i, i + 1, '2026', today));
  const records: Parameters<typeof selectHero>[1] = {};
  const dates = ['2026-10-06', '2026-10-05', '2026-12-01', '2025-07-01', '2009-07-01', '2005-07-01', '2027-03-01'];
  dates.forEach((date, i) => {
    records['movie/' + (i + 1)] = {at, effectiveReleaseDate: date, ottReleaseDate: i === 2 ? undefined : date, rating: 10 - i};
  });
  titles[8].item.metadata.backdrop = '';
  titles[9].item.metadata.rating = '6.5';
  const picks = selectHero(heroCandidates([...titles, {...titles[0], key: 'other edition'}], {}), records, today);
  expect(picks.map(c => c.entry.key)).toEqual(['Film 0', 'Film 2', 'Film 1', 'Film 3', 'Film 7', 'Film 9', 'Film 4']);
  expect(picks.map(c => c.tier)).toEqual([1, 2, 2, 2, 3, 3, 3]);
  expect(picks.every(c => !c.badge)).toBe(true);
  expect(selectHero(heroCandidates([titles[6]], {}), records, today)[0]).toMatchObject({tier: 3, badge: undefined});
});

test('prioritizes current-year titles and recent additions, bounds requests, and reuses disk dates after restart', async () => {
  const titles = [entry('Archive', 1, '2005', '2024-08-01'), entry('New film', 2, '2026', '2024-03-01'),
    entry('Just added show', 1, '2019', today, true), entry('Other classic', 3, '2009', '2023-02-01')];
  const keys = heroEnrichmentPlan(heroCandidates(titles, {}), today);
  expect(keys).toEqual(['tv/1', 'movie/2', 'movie/1', 'movie/3']);
  let active = 0, peak = 0;
  request.mockImplementation(async url => {
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    if (url.includes('/tv/')) return {id: 1, last_air_date: '2026-12-03'};
    expect(url).toContain('append_to_response=release_dates');
    return {id: Number(url.match(/movie\/(\d+)/)![1]), release_date: '2026-01-02'};
  });
  const cache = new HeroReleaseCache();
  await cache.enrich(keys, 'test', neverCancel);
  expect(peak).toBe(2);
  expect(request).toHaveBeenCalledTimes(4);
  const restarted = new HeroReleaseCache();
  await restarted.hydrate();
  expect(restarted.snapshot()).toEqual(cache.snapshot());
  expect(restarted.snapshot()['tv/1']).toMatchObject({ottReleaseDate: '2026-12-03'});
  await restarted.enrich(keys, 'test', neverCancel);
  expect(request).toHaveBeenCalledTimes(4);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 15 * 86400000);
  try {
    request.mockRejectedValue(new Error('offline'));
    await restarted.enrich(keys, 'test', neverCancel);
    expect(request).toHaveBeenCalledTimes(8);
    expect(restarted.snapshot()).toEqual(cache.snapshot());
  } finally { clock.mockRestore(); }
});
