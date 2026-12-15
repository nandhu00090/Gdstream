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

test('digital dates remain available as metadata but never supersede the TMDB movie release date', () => {
  const digital = (date: string) => ({type: 4, release_date: date + 'T00:00:00.000Z'});
  const global = {iso_3166_1: 'US', release_dates: [digital('2026-11-22')]};
  const india = {iso_3166_1: 'IN', release_dates: [
    {type: 3, release_date: '2026-09-08'}, digital('2026-12-09'), digital('2026-12-02'), digital('2026-11-31'),
  ]};
  const movie = (results: typeof india[]) => extractHeroRelease('movie', {release_dates: {results}, release_date: '2026-09-08'});
  expect(movie([global, india])).toMatchObject({ottReleaseDate: '2026-12-02', effectiveReleaseDate: '2026-09-08'});
  expect(movie([global]).ottReleaseDate).toBe('2026-11-22');
  expect(movie([])).toMatchObject({ottReleaseDate: undefined, effectiveReleaseDate: '2026-09-08'});
  expect(extractHeroRelease('tv', {first_air_date: '2019-04-03', last_air_date: today}, today).ottReleaseDate).toBe(today);
  expect(extractHeroRelease('tv', {first_air_date: '2019-04-03'}).effectiveReleaseDate).toBe('2019-04-03');
});

test.each(['movie', 'tv'] as const)('%s certification uses the first nonblank Indian rating, then the US', kind => {
  const read = (ratings: [string, string][]) => extractHeroRelease(kind, kind === 'movie'
    ? {release_dates: {results: ratings.map(([iso_3166_1, certification]) =>
        ({iso_3166_1, release_dates: [{certification: ''}, {certification}]}))}}
    : {content_ratings: {results: ratings.map(([iso_3166_1, rating]) => ({iso_3166_1, rating}))}}).certification;
  const us = kind === 'movie' ? 'PG-13' : 'TV-14';
  expect(read([['US', us], ['IN', ' '], ['IN', '  U/A  13+  ']])).toBe('U/A 13+');
  expect(read([['GB', '15'], ['US', us], ['IN', '  ']])).toBe(us);
  expect(read([['GB', '15'], ['US', ' ']])).toBeNull();
  expect(read([])).toBeNull();
});

test('preserves the first two distinct primary genres, trims blanks and compacts Science Fiction', () => {
  const genres = [' ', 'Science Fiction', 'Sci-Fi', '  Action  ', 'Fantasy'].map(name => ({name}));
  expect(extractHeroRelease('movie', {genres}).genres).toEqual(['Sci-Fi', 'Action']);
  expect(extractHeroRelease('tv', {genres: [{}, {name: 'Drama'}]}).genres).toEqual(['Drama']);
  expect(extractHeroRelease('tv', {}).genres).toEqual([]);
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
  expect(selectHero([...candidates].reverse(), records, today)).toEqual(selection);
  expect(library.slice(0, 2)).toEqual(classics);
});

test('ranks exact library dates before year-only rows within each year, with no future or duplicate titles', () => {
  const dates = ['2026-10-06', '2026-10-05', '2026-12-01', '2025-07-01', '2009-07-01', '2005-07-01',
    '2027-03-01', '2026-12-06', '', '2026-01-01'];
  const titles = dates.map((date, i) => entry('Film ' + i, i + 1, date.slice(0, 4) || '2026', today));
  const records = Object.fromEntries(dates.map((date, i) =>
    ['movie/' + (i + 1), {at, effectiveReleaseDate: date, rating: i}]));
  const picks = selectHero(heroCandidates([...titles, {...titles[0], key: 'other edition'}], {}), records, today);
  expect(picks.map(c => c.entry.key)).toEqual(['Film 2', 'Film 0', 'Film 1', 'Film 9', 'Film 8', 'Film 3', 'Film 4']);
  expect(selectHero(heroCandidates([titles[6], titles[7]], {}), records, today)).toEqual([]);
});

test('TV uses the last aired day, then the newest released episode or season, then the premiere', () => {
  const show = {first_air_date: '2019-01-01', last_air_date: '2026-12-12',
    last_episode_to_air: {air_date: '2026-12-03'}, seasons: [{air_date: '2026-11-13'}, {air_date: '2026-12-10'}]};
  expect(extractHeroRelease('tv', {...show, last_air_date: today}, today).effectiveReleaseDate).toBe(today);
  expect(extractHeroRelease('tv', show, today).effectiveReleaseDate).toBe('2026-12-03');
  expect(extractHeroRelease('tv', {...show, last_episode_to_air: undefined}, today).effectiveReleaseDate).toBe('2026-11-13');
  expect(extractHeroRelease('tv', {...show, last_episode_to_air: undefined, seasons: []}, today).effectiveReleaseDate).toBe('2019-01-01');
});

test('prioritizes release years independent of upload order, bounds requests, and reuses disk dates after restart', async () => {
  const titles = [entry('Archive', 1, '2005', '2024-08-01'), entry('New film', 2, '2026', '2024-03-01'),
    entry('Just added show', 1, '2019', today, true), entry('Other classic', 3, '2009', '2023-02-01')];
  const keys = heroEnrichmentPlan(heroCandidates(titles, {}), today);
  expect(keys).toEqual(['movie/2', 'tv/1', 'movie/3', 'movie/1']);
  let active = 0, peak = 0;
  request.mockImplementation(async url => {
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    if (url.includes('/tv/')) {
      expect(url).toContain('append_to_response=content_ratings');
      return {id: 1, last_air_date: '2020-12-03'};
    }
    expect(url).toContain('append_to_response=release_dates');
    return {id: Number(url.match(/movie\/(\d+)/)![1]), release_date: '2026-01-02'};
  });
  const cache = new HeroReleaseCache();
  await cache.enrich(keys, true, neverCancel);
  expect(peak).toBe(2);
  expect(request).toHaveBeenCalledTimes(4);
  const restarted = new HeroReleaseCache();
  await restarted.hydrate();
  expect(restarted.snapshot()).toEqual(cache.snapshot());
  expect(restarted.snapshot()['tv/1']).toMatchObject({ottReleaseDate: '2020-12-03'});
  await restarted.enrich(keys, true, neverCancel);
  expect(request).toHaveBeenCalledTimes(4);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 15 * 86400000);
  try {
    request.mockRejectedValue(new Error('offline'));
    await restarted.enrich(keys, true, neverCancel);
    expect(request).toHaveBeenCalledTimes(8);
    expect(restarted.snapshot()).toEqual(cache.snapshot());
  } finally { clock.mockRestore(); }
});

test('legacy featured records stay visible during backfill and confirmed missing fields persist across restarts', async () => {
  const now = Date.now(), key = 'onyx_hero_releases_v1';
  const keys = ['movie/1', 'tv/2', 'movie/3'];
  const saved = {
    'movie/1': {at: now, genres: ['Drama'], effectiveReleaseDate: '2026-12-01'},
    'tv/2': {at: now, certification: 'TV-14', ottReleaseDate: '2026-12-02'},
    'movie/3': {at: now, effectiveReleaseDate: '2005-04-15'},
  };
  await AsyncStorage.setItem(key, JSON.stringify(saved));
  const cache = new HeroReleaseCache();
  await cache.hydrate();
  let finish!: () => void, started!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const fetching = new Promise<void>(resolve => { started = resolve; });
  request.mockImplementation(async url => {
    started();
    await wait;
    return url.includes('movie/1?') ? {id: 1, release_date: '2026-12-01', genres: [{name: 'Science Fiction'}],
      release_dates: {results: [{iso_3166_1: 'IN', release_dates: [{certification: 'U'}]}]}}
      : {id: 2, last_air_date: '2026-12-02', content_ratings: {results: []}, genres: []};
  });
  const enrich = () => cache.enrich(keys, true, neverCancel, keys.slice(0, 2));
  const pending = Promise.all([enrich(), enrich()]);
  await fetching;
  expect(cache.snapshot()).toEqual(saved);
  finish();
  await pending;
  expect(request).toHaveBeenCalledTimes(2);
  const boot = new HeroReleaseCache();
  await boot.hydrate();
  expect(boot.snapshot()).toMatchObject({
    'movie/1': {certification: 'U', genres: ['Sci-Fi']},
    'tv/2': {certification: null, genres: []}, 'movie/3': saved['movie/3'],
  });
  await boot.enrich(keys, true, neverCancel, keys.slice(0, 2));
  expect(request).toHaveBeenCalledTimes(2);
});

test('newly uploaded July 2025 WEB-DL cannot displace 2026 movies or a returning series', () => {
  const film = entry('The.Fantastic.Four.First.Steps.2025.WEB-DL.mkv', 501, '2025', today);
  film.item.modifiedTime = today;
  film.item._versions = [{name: film.item.name, modifiedTime: today, createdTime: today}];
  film.item._uploadParent = {modifiedTime: today};
  const tv = entry('Returning show', 502, '2018', '2020-11-01', true);
  const rivals = Array.from({length: 7}, (_, i) => entry('Other ' + i, 520 + i, '2026', '2026-05-01'));
  const records: Parameters<typeof selectHero>[1] = {
    'movie/501': {at, effectiveReleaseDate: '2025-07-25', ottReleaseDate: today},
    'tv/502': {at, effectiveReleaseDate: '2018-02-01', ottReleaseDate: '2026-12-04'},
  };
  rivals.forEach((_, i) => { records['movie/' + (520 + i)] = {at, effectiveReleaseDate: '2026-11-' + (10 + i)}; });
  const candidates = heroCandidates([film, tv, ...rivals], {});
  const picks = selectHero(candidates, records, today);
  expect(picks.map(row => row.entry.key)).toEqual([tv.key, 'Other 6', 'Other 5', 'Other 4', 'Other 3', 'Other 2', 'Other 1']);
  expect(selectHero([...candidates].reverse(), records, today)).toEqual(picks);
  expect(selectHero(candidates.slice(0, 3), records, today).map(row => row.entry.key)).toEqual([tv.key, 'Other 0', film.key]);
});

test('the legacy digital date is ignored until the release date is backfilled once', async () => {
  const film = entry('Classic', 21, '2005', today);
  const candidates = heroCandidates([film], {});
  await AsyncStorage.setItem('onyx_hero_releases_v1', JSON.stringify({
    'movie/21': {at: Date.now(), ottReleaseDate: today, effectiveReleaseDate: today, genres: [], certification: null},
  }));
  const cache = new HeroReleaseCache();
  await cache.hydrate();
  expect(selectHero(candidates, cache.snapshot(), today)[0].day).toBe('2005');
  request.mockResolvedValue({id: 21, release_date: '2005-04-15',
    release_dates: {results: [{release_dates: [{type: 4, release_date: today}]}]}});
  await cache.enrich(['movie/21'], true, neverCancel);
  const restored = new HeroReleaseCache();
  await restored.enrich(['movie/21'], true, neverCancel);
  expect(request).toHaveBeenCalledTimes(1);
  expect(selectHero(candidates, restored.snapshot(), today)[0].day).toBe('2005-04-15');
});

test('upload time alone cannot push a classic into seven equally rated library fallback slots', () => {
  const classics = Array.from({length: 8}, (_, i) => entry('Film ' + i + '.2009.WEB-DL.mkv', 700 + i, '2009', '2020-01-01'));
  const keys = () => selectHero(heroCandidates(classics, {}), {}, today).map(row => row.entry.key);
  const original = keys();
  expect(original).not.toContain(classics[7].key);
  classics[7].upload = at;
  expect(keys()).toEqual(original);
});

test('a healed detail record replaces an older Hero release date, rating and empty certification for the same ID', () => {
  const film = entry('Mookuthi.Amman.2.2026.WEB-DL.mkv', 910, '2026', '');
  const meta = {...film.item.metadata, title: 'Mookuthi Amman 2', rating: '3.0', effectiveReleaseDate: '2026-11-06',
    detailsFetchedAt: at, ottReleaseDate: null, certification: 'U', genres: ['Fantasy', 'Drama', 'Comedy']};
  const old = {'movie/910': {at: at - 86400000, effectiveReleaseDate: '2010-01-01', rating: 8.5, certification: null, genres: []}};
  const [card] = selectHero(heroCandidates([film], {[film.item.name]: meta}), old, today);
  expect(card).toMatchObject({rating: 3, day: '2026-11-06', certification: 'U', genres: ['Fantasy', 'Drama']});
});

test.each('WEB-DL WEBDL WEB.DL WEBRip WEB AMZN NF DSNP HS JHS ZEE5 SUNNXT AHA ETVWIN ETV SONYLIV MANORAMAMAX PRIME JC'.split(' '))(
  '%s never promotes an upload or breaks a release-date tie', tag => {
    const a = entry('A.2026.mkv', 800, '2026', '2025-12-01');
    const b = entry('B.2026.4K.' + tag + '.mkv', 801, '2026', today);
    b.item.source = tag;
    const candidates = heroCandidates([b, a], {});
    expect(selectHero(candidates, {}, today).map(row => row.entry.key)).toEqual([a.key, b.key]);
    const sameDay = {at, effectiveReleaseDate: '2026-11-06'};
    const ranks = selectHero(candidates, {'movie/800': sameDay, 'movie/801': sameDay}, today);
    expect(ranks.map(row => row.entry.key)).toEqual([a.key, b.key]);
  });

test('a newer TMDB zero score supersedes a stale positive Hero or catalog score', () => {
  const film = entry('Example.2026.WEB.mkv', 801, '2026', today);
  Object.assign(film.item.metadata, {detailsFetchedAt: at, rating: undefined, voteAverage: 0});
  const candidates = heroCandidates([film], {});
  expect(selectHero(candidates, {'movie/801': {at: at - 1, rating: 7}}, today)[0].rating).toBe(0);
  film.item.metadata.rating = '7.0';
  expect(selectHero(candidates, {'movie/801': {at: at + 1, rating: 0}}, today)[0].rating).toBe(0);
});

test('landscape hydration and popularity do not change release order or hide an unrated title', () => {
  const film = entry('Summer.Holidays.2026.2160p.mkv', 67012, '2026', '2025-01-01');
  Object.assign(film.item.metadata, {backdrop: undefined, effectiveReleaseDate: today, rating: 0,
    certification: 'U/A 7+', genres: ['Comedy', 'Drama', 'Family']});
  const rivals = Array.from({length: 7}, (_, i) => entry('Rival ' + i, 67100 + i, '2026', today));
  const records = Object.fromEntries(rivals.map((r, i) => ['movie/' + r.item.metadata.tmdbId,
    {at, effectiveReleaseDate: '2026-11-' + (10 + i), popularity: 100}]));
  const candidates = heroCandidates([film, ...rivals], {});
  expect(selectHero(candidates, records, today)[0]).toMatchObject({entry: film, rating: 0, certification: 'U/A 7+', genres: ['Comedy', 'Drama']});
  const [first] = selectHero(candidates, records, today, new Map([['movie/67012', '/summer.jpg']]));
  expect(first).toMatchObject({entry: film, backdrop: '/summer.jpg', rating: 0});
});
