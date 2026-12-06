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

test('fills seven unique slots with recent dates then catalog favorites, excludes future dates from recent releases', () => {
  const titles = Array.from({length: 10}, (_, i) => entry('Film ' + i, i + 1, '2026', today));
  const records: Parameters<typeof selectHero>[1] = {};
  const dates = ['2026-10-06', '2026-10-05', '2026-12-01', '2025-07-01', '2009-07-01', '2005-07-01', '2027-03-01'];
  dates.forEach((date, i) => {
    records['movie/' + (i + 1)] = {at, effectiveReleaseDate: date, ottReleaseDate: i === 2 ? undefined : date, rating: 10 - i};
  });
  titles[8].item.metadata.backdrop = '';
  titles[9].item.metadata.rating = '6.5';
  const picks = selectHero(heroCandidates([...titles, {...titles[0], key: 'other edition'}], {}), records, today);
  expect(picks.map(c => c.entry.key)).toEqual(['Film 2', 'Film 0', 'Film 1', 'Film 3', 'Film 7', 'Film 9', 'Film 4']);
  expect(picks.map(c => c.tier)).toEqual([1, 1, 2, 2, 3, 3, 3]);
  expect(selectHero(heroCandidates([titles[6]], {}), records, today)[0]).toMatchObject({tier: 3});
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
    if (url.includes('/tv/')) {
      expect(url).toContain('append_to_response=content_ratings');
      return {id: 1, last_air_date: '2026-12-03'};
    }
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
  const enrich = () => cache.enrich(keys, 'test', neverCancel, keys.slice(0, 2));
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
  await boot.enrich(keys, 'test', neverCancel, keys.slice(0, 2));
  expect(request).toHaveBeenCalledTimes(2);
});

test('a new regional WEB-DL earns one of seven slots by date even with a full slate of confirmed premieres', () => {
  const web = entry('Mookuthi.Amman.2.2026.4K.HEVC.WEB-DL.mkv', 501, '2026', '2026-11-06');
  web.item.modifiedTime = today + 'T18:30:00Z';
  Object.assign(web.item.metadata, {detailsFetchedAt: at, effectiveReleaseDate: '2026-11-06', ottReleaseDate: null, rating: '3.0'});
  const scene = entry('Scene.2026.NF.WEBRip.mkv', 502, '2026', today);
  const classic = entry('2012.2009.WEB-DL.mkv', 503, '2009', today);
  const tv = entry('Returning show', 504, '2018', today, true);
  const disc = entry('New theatrical BluRay', 505, '2026', today);
  const worldwide = entry('Global.2025.AMZN.mkv', 506, '2025', today);
  const other = Array.from({length: 7}, (_, i) => entry('Other ' + i, 520 + i, '2026', today));
  const releases: Parameters<typeof selectHero>[1] = {
    'movie/501': {at, effectiveReleaseDate: '2026-05-01'},
    'movie/502': {at, ottReleaseDate: '2026-12-02'},
    'tv/504': {at, ottReleaseDate: '2026-12-01'},
    'movie/505': {at, effectiveReleaseDate: '2026-05-01'},
    'movie/506': {at, ottReleaseDate: '2025-10-01'},
  };
  other.forEach((_, i) => { releases['movie/' + (520 + i)] = {at, ottReleaseDate: '2026-11-' + (10 + i)}; });
  const candidates = heroCandidates([disc, classic, tv, scene, worldwide, web, ...other], {});
  const ranked = selectHero(candidates, releases, today);
  expect(ranked.map(row => row.entry.key)).toEqual([web.key, worldwide.key, scene.key, tv.key, 'Other 6', 'Other 5', 'Other 4']);
  expect(selectHero([...candidates].reverse(), releases, today)).toEqual(ranked);
});

test('a confirmed premiere wins a same-day tie with a WEBRip using its later TMDB release day', () => {
  const web = entry('A.2025.WEBRip.mkv', 601, '2025', '2026-12-01');
  const confirmed = entry('Z', 602, '2026', '2026-10-01');
  const candidates = heroCandidates([web, confirmed], {});
  const releases = {'movie/601': {at, effectiveReleaseDate: today}, 'movie/602': {at, ottReleaseDate: today}};
  expect(selectHero(candidates, releases, today).map(row => [row.entry.key, row.date])).toEqual([
    [confirmed.key, at], [web.key, at],
  ]);
});

test('a scheduled theatrical date cannot keep advancing the premiere day of an uploaded WEB-DL', () => {
  const web = entry('Film.2026.WEB-DL.mkv', 603, '2026', '2026-12-02');
  const candidates = heroCandidates([web], {});
  const releases = {'movie/603': {at, effectiveReleaseDate: '2026-12-24'}};
  for (const day of [today, '2026-12-08']) {
    expect(selectHero(candidates, releases, day)[0]).toMatchObject({date: Date.parse('2026-12-02'), tier: 1});
  }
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
  expect(card).toMatchObject({rating: 3, tier: 1, certification: 'U', genres: ['Fantasy', 'Drama']});
});

test.each([0, undefined])('Summer Holidays with one backdrop and score %s competes against rated OTT releases', score => {
  const summer = entry('Summer.Holidays.2026.4K.ETVWIN.mkv', 701, '2026', today);
  const mookuthi = entry('Mookuthi.Amman.2.2026.WEB-DL.mkv', 702, '2026', today);
  const scene = entry('Scene.2026.mkv', 703, '2026', '2026-11-01');
  const old = ['2009', '2012', '2023'].map((year, i) => entry('Classic.' + year + '.4K.PRIME.mkv', 710 + i, year, today));
  const others = Array.from({length: 7}, (_, i) => entry('Other ' + i, 720 + i, '2026', today));
  Object.assign(summer.item.metadata, {title: 'Summer Holidays', rating: score, voteAverage: score, detailsFetchedAt: at,
    sparseDetails: true, detailBackdrops: [summer.item.metadata.backdrop], certification: 'U/A 7+', runtimeMinutes: 144,
    genres: ['Comedy', 'Drama', 'Family'], effectiveReleaseDate: '2026-11-06', ottReleaseDate: null});
  Object.assign(mookuthi.item.metadata, {rating: '3.0', effectiveReleaseDate: '2026-11-06'});
  const records: Parameters<typeof selectHero>[1] = {'movie/703': {at, ottReleaseDate: '2026-12-04'}};
  others.forEach((_, i) => { records['movie/' + (720 + i)] = {at, rating: 9, ottReleaseDate: '2026-11-' + (15 + i)}; });
  const candidates = heroCandidates([scene, summer, mookuthi, ...old, ...others], {});
  const picks = selectHero(candidates, records, today);
  expect(picks.slice(0, 3).map(p => p.entry.key)).toEqual([mookuthi.key, summer.key, scene.key]);
  expect(picks[1]).toMatchObject({tier: 1, date: at, rating: 0, hasBackdrop: true, certification: 'U/A 7+', genres: ['Comedy', 'Drama']});
  expect(picks).toHaveLength(7);
  expect(picks.some(p => old.includes(p.entry))).toBe(false);
  summer.item.metadata.rating = '9.9';
  expect(selectHero(heroCandidates([scene, summer, mookuthi, ...old, ...others], {}), records, today).map(p => p.entry.key))
    .toEqual(picks.map(p => p.entry.key));
});

test.each('WEB-DL WEBDL WEB.DL WEBRip WEB AMZN NF DSNP HS JHS ZEE5 SUNNXT AHA ETVWIN ETV SONYLIV MANORAMAMAX PRIME JC'.split(' '))(
  '%s identifies an OTT edition in a filename or an explicit source field', tag => {
    const film = entry('Film.2025.4K.' + tag + '.mkv', 801, '2025', today);
    expect(selectHero(heroCandidates([film], {}), {}, today)[0]).toMatchObject({tier: 1, date: at});
    film.item.name = 'Film.2025.4K.mkv';
    film.item.source = tag;
    expect(selectHero(heroCandidates([film], {}), {}, today)[0]).toMatchObject({tier: 1, date: at});
  });

test('title words, partial provider names and resolution alone never turn an upload into a premiere', () => {
  const releases = {'movie/801': {at, effectiveReleaseDate: '2026-11-06'}};
  for (const name of ['Madame.Web.2026.4K.mkv', 'The-Prime-Minister.2026.4K.mkv', 'Film.2026.WEBSTER.mkv', 'Film.2026.4K.mkv']) {
    const film = entry(name, 801, '2026', today);
    film.item.metadata.title = 'Localized TMDB Title';
    film.item.metadata.rating = undefined;
    film.item.metadata.detailBackdrops = ['/one.jpg'];
    film.item.metadata.backdrop = '';
    const candidates = heroCandidates([film], {});
    expect(candidates[0].web).toBeUndefined();
    expect(selectHero(candidates, releases, today)[0]).toMatchObject({tier: 1, date: Date.parse('2026-11-06'), hasBackdrop: true});
    expect(selectHero(candidates, {}, today)[0].tier).toBe(3);
  }
});

test('a newer TMDB zero score supersedes a stale positive Hero or catalog score', () => {
  const film = entry('Example.2026.WEB.mkv', 801, '2026', today);
  Object.assign(film.item.metadata, {detailsFetchedAt: at, rating: undefined, voteAverage: 0});
  const candidates = heroCandidates([film], {});
  expect(selectHero(candidates, {'movie/801': {at: at - 1, rating: 7}}, today)[0].rating).toBe(0);
  film.item.metadata.rating = '7.0';
  expect(selectHero(candidates, {'movie/801': {at: at + 1, rating: 0}}, today)[0].rating).toBe(0);
});

test('a filename without a release year can still supply a provider code for a TMDB-dated movie', () => {
  const film = entry('Summer.Holidays.NF.2160p.mkv', 801, '2026', today);
  expect(selectHero(heroCandidates([film], {}), {'movie/801': {at, effectiveReleaseDate: '2026-11-06'}}, today)[0])
    .toMatchObject({tier: 1, date: at});
});

test('grouped WEB editions inherit a listing timestamp without borrowing the date of an unrelated disc', () => {
  const film = entry('Summer.Holidays.2026.2160p.AMZN.WEB-DL.mkv', 67010, '2026', today);
  film.item._versions = [film.item.name, 'Summer.Holidays.2026.1080p.WEBRip.mkv'].map(name => ({name}));
  film.item._uploadParent = {createdTime: today};
  const records = {'movie/67010': {at, effectiveReleaseDate: '2026-11-06', ottReleaseDate: '2026-11-06'}};
  const pick = () => selectHero(heroCandidates([film], {}), records, today)[0];
  expect(pick().date).toBe(at);
  film.item._versions = [{name: film.item.name, modifiedTime: '2026-11-10'},
    {name: 'Summer.Holidays.2026.REMUX.mkv', modifiedTime: today}];
  expect(pick().date).toBe(Date.parse('2026-11-10'));
});

test('a recent confirmed digital reissue of an old WEB movie keeps its real date after a new upload', () => {
  const movie = entry('Classic.2009.WEB-DL.mkv', 67011, '2009', today);
  const date = '2026-11-06';
  const [pick] = selectHero(heroCandidates([movie], {}), {'movie/67011': {at, ottReleaseDate: date, effectiveReleaseDate: date}}, today);
  expect(pick.date).toBe(Date.parse(date));
});

test('a newly hydrated landscape promotes a dated candidate previously outside the seven cards', () => {
  const film = entry('Summer.Holidays.2026.2160p.mkv', 67012, '2026', today);
  Object.assign(film.item.metadata, {backdrop: undefined, effectiveReleaseDate: today, rating: 0});
  const rivals = Array.from({length: 7}, (_, i) => entry('Rival ' + i, 67100 + i, '2026', '2026-11-01'));
  const records = Object.fromEntries(rivals.map((r, i) => ['movie/' + r.item.metadata.tmdbId, {at, ottReleaseDate: '2026-11-' + (10 + i)}]));
  const candidates = heroCandidates([film, ...rivals], {});
  expect(selectHero(candidates, records, today).some(row => row.entry === film)).toBe(false);
  const [first] = selectHero(candidates, records, today, new Map([['movie/67012', '/summer.jpg']]));
  expect(first).toMatchObject({entry: film, backdrop: '/summer.jpg', rating: 0});
});
