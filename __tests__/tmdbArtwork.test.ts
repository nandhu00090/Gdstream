import {TMDB_IMAGES} from '../tmdbEndpoints';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {EpisodeMetadataCache} from '../src/components/episodeMetadata';
import {catalogJson} from '../catalogRequests';
import {artworkTarget, selectArtwork, TitleArtworkCache} from '../src/components/tmdbArtwork';

jest.mock('../catalogRequests', () => ({catalogJson: jest.fn()}));
jest.mock('@react-native-async-storage/async-storage', () => {
  const disk = new Map<string, string>();
  return {getAllKeys: async () => [...disk.keys()],
    getMany: async (keys: string[]) => Object.fromEntries(keys.map(key => [key, disk.get(key)])),
    setMany: async (rows: Record<string, string>) => Object.entries(rows).forEach(([k, v]) => disk.set(k, v)),
    setItem: async (key: string, value: string) => { disk.set(key, value); }, clear: async () => disk.clear()};
});

function asset(path: string, lang: string | null, width = 1920, height = 1080, vote = 7) {
  return {file_path: '/' + path, iso_639_1: lang, width, height, vote_average: vote, vote_count: 20};
}
const en = asset('english.jpg', 'en');
const ta = asset('tamil.jpg', 'ta');
const frame = asset('frame.jpg', null);
const poster = asset('poster.jpg', 'ta', 1000, 1500);
const logo = asset('title.png', 'ta', 900, 300);
const artwork = {backdrops: [en, ta, frame], posters: [poster], logos: [logo]};
const cdn = TMDB_IMAGES + '/';
const request = jest.mocked(catalogJson);

beforeEach(async () => { await AsyncStorage.clear(); request.mockReset(); });

test('language, landscape geometry, resolution, votes and unique paths select repeatable Hero and Details stills', () => {
  const best = asset('large.jpg', null, 3840, 2160);
  const scenes = [en, ta, frame, best, {...best}, asset('vertical.jpg', null, 1000, 1500),
    ...Array.from({length: 6}, (_, n) => asset('scene' + n + '.jpg', null, 1280, 720, n))];
  const pick = (backdrops: typeof scenes) => selectArtwork({...artwork, backdrops}, 'ta');
  expect(pick(scenes)).toEqual(pick([...scenes].reverse()));
  expect(pick(scenes).heroBackdropIsTextless).toBe(true);
  expect(pick(scenes).heroBackdropUrl).toBe(cdn + 'w1280/large.jpg');
  expect(pick([frame, best]).heroBackdropIsTextless).toBe(true);
  expect(pick([frame, best]).heroBackdropUrl).toBe(cdn + 'w1280/large.jpg');
  expect(pick(scenes).detailBackdrops.map(url => url.split('/').pop())).toEqual([
    'frame.jpg', 'scene5.jpg', 'scene4.jpg', 'scene3.jpg', 'scene2.jpg', 'scene1.jpg']);
  expect(pick([en, ta]).heroBackdropIsTextless).toBe(false);
  expect(pick([asset('haiku.jpg', 'ta-IN')]).heroBackdropIsTextless).toBe(false);
  expect(pick([en, ta]).heroBackdropUrl).toBe(cdn + 'w1280/english.jpg');
  const regional = pick([asset('french.jpg', 'fr'), asset('square.jpg', null, 1400, 1000), ta]);
  expect(regional).toMatchObject({heroBackdropUrl: cdn + 'w1280/tamil.jpg', detailBackdrops: [cdn + 'w1280/french.jpg']});
  expect(pick([ta]).detailBackdrops).toEqual([cdn + 'w1280/tamil.jpg']);
  expect(pick([en, asset('other.jpg', 'fr')]).heroBackdropUrl).toBe(cdn + 'w1280/english.jpg');
  expect(pick([frame, frame]).detailBackdrops).toEqual([cdn + 'w1280/frame.jpg']);
  expect(pick([])).toMatchObject({heroBackdropIsTextless: false, heroBackdropUrl: cdn + 'w500/poster.jpg', detailBackdrops: []});
});

test('playback keeps a neutral scene even when a higher-rated titled Hero wins', () => {
  const picked = selectArtwork({...artwork, logos: [], backdrops: [en, {...frame, vote_average: 2}]});
  expect(picked.heroBackdropUrl).toBe(cdn + 'w1280/english.jpg');
  expect(picked.neutralBackdropUrl).toBe(cdn + 'w780/frame.jpg');
});

test('Watch Next retains the original-language title independently of the textless Hero and records a missing alternative', () => {
  expect(selectArtwork(artwork, 'ta')).toMatchObject({heroBackdropUrl: cdn + 'w1280/frame.jpg', watchBackdropUrl: cdn + 'w780/tamil.jpg'});
  expect(selectArtwork({...artwork, backdrops: [frame, en]}, 'ta').watchBackdropUrl).toBe(cdn + 'w780/english.jpg');
  expect(selectArtwork({...artwork, backdrops: [frame, asset('promo.jpg', 'xx-XX')]}, 'ta').watchBackdropUrl).toBeNull();
});

test('Watch Next backfills the titled landscape on demand and reuses the result after restart', async () => {
  const target = artworkTarget({tmdbId: 45, originalLanguage: 'ta'}, false);
  const legacy = {...selectArtwork(artwork, 'ta'), watchBackdropUrl: undefined};
  await AsyncStorage.setItem('onyx.tmdb.artwork.v1.movie/45', JSON.stringify({at: Date.now(), art: legacy}));
  request.mockResolvedValue({id: 45, ...artwork});
  const cache = new TitleArtworkCache();
  expect((await cache.load(target, true))?.heroBackdropUrl).toBe(legacy.heroBackdropUrl);
  expect(request).not.toHaveBeenCalled();
  expect((await cache.load(target, true, true))?.watchBackdropUrl).toBe(cdn + 'w780/tamil.jpg');
  request.mockClear();
  expect((await new TitleArtworkCache().load(target, true, true))?.watchBackdropUrl).toBe(cdn + 'w780/tamil.jpg');
  expect(request).not.toHaveBeenCalled();
});

test('an open Watch Next card can discover titled art outside the filtered languages', async () => {
  const target = artworkTarget({tmdbId: 101, originalLanguage: 'ta'}, false);
  const frames = Array.from({length: 7}, (_, n) => asset(n + '.jpg', null));
  const french = asset('french.jpg', 'fr');
  request.mockImplementation(async uri => ({id: 101, ...artwork,
    backdrops: uri.includes('include_image_language') ? frames : [...frames, french]}));
  const cache = new TitleArtworkCache();
  const [home, watch] = await Promise.all([cache.load(target, true), cache.load(target, true, true)]);
  expect(home?.watchBackdropUrl).toBeUndefined();
  expect(watch?.watchBackdropUrl).toBe(cdn + 'w780/french.jpg');
});

test('only one distinct zero-vote No Language backdrop triggers the regional title guard', () => {
  const promo = {...frame, vote_count: 0};
  const guard = (...backdrops: typeof artwork.backdrops) => selectArtwork({...artwork, backdrops}).unverifiedTextlessBackdrop;
  expect(guard(promo, {...promo}, ta)).toBe(true);
  expect(guard(promo, {...frame, file_path: '/alternative.jpg'})).toBe(false);
  expect(guard({...promo, vote_count: 1})).toBe(false);
  expect(guard({...ta, vote_count: 0})).toBe(false);
});

test('selects original, English, other titled, then textless posters and English/original/other PNG logos', () => {
  const posters = ['ta', 'en', 'hi', null].map(lang => asset('p-' + lang + '.jpg', lang, 800, 1200));
  const logos = ['en', 'fr', 'ta'].map(lang => asset('l-' + lang + '.png', lang, 1000, 250));
  const svg = asset('official.svg', 'fr');
  for (let i = 0; i < posters.length; i++) {
    const art = selectArtwork({backdrops: [], posters: [en, ...posters.slice(i).reverse()], logos: [svg]}, 'ta');
    expect(art.posterUrl).toBe(cdn + 'w500' + posters[i].file_path);
    expect(art.logoUrl).toBeNull();
  }
  for (let i = 0; i < logos.length; i++) {
    const art = selectArtwork({...artwork, logos: [svg, ...logos.slice(i).reverse()]}, 'fr');
    expect(art.logoUrl).toBe(cdn + 'w500' + logos[i].file_path);
    expect(art.logoAspectRatio).toBe(4);
  }
});

test.each(['movie', 'tv'] as const)('repairs legacy %s artwork once, shares the fetch and reads artwork on restart', async kind => {
  const oldPoster = cdn + 'w342/old.jpg';
  const target = artworkTarget({tmdbId: 42, title: 'Example', poster: oldPoster, backdrop: oldPoster,
    originalLanguage: 'ko', mediaType: kind}, kind === 'tv');
  request.mockImplementation(async url => {
    expect(url).toContain('/' + kind + '/42/images');
    if (url.includes('include_image_language')) {
      expect(url).toContain('include_image_language=null,en,ta,hi,te,ml,kn,ko');
      return {id: 42, backdrops: [], posters: [poster], logos: []};
    }
    return {id: 42, ...artwork};
  });
  const cache = new TitleArtworkCache();
  const [first, second] = await Promise.all([cache.load(target, true), cache.load(target, true)]);
  expect(first).toEqual(second);
  expect(first).toMatchObject({heroBackdropUrl: cdn + 'w1280/frame.jpg', logoUrl: cdn + 'w500/title.png',
    detailBackdrops: [cdn + 'w1280/english.jpg', cdn + 'w1280/tamil.jpg']});
  const boot = new TitleArtworkCache();
  await boot.hydrate();
  expect(boot.snapshot(target)).toEqual(first);
  expect(cache.getHeroBackdrops().get(kind + '/42')).toBe(first?.heroBackdropUrl);
  expect(boot.getHeroBackdrops()).toEqual(cache.getHeroBackdrops());
  await boot.load(target, true);
  expect(request).toHaveBeenCalledTimes(2);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 15 * 86400000);
  try {
    request.mockRejectedValue(new Error('offline'));
    await boot.load(target, true);
    expect(boot.snapshot(target)).toEqual(first);
    expect(request).toHaveBeenCalledTimes(3);
  } finally { clock.mockRestore(); }
});

test('old name-only records find the canonical TMDB identity and cache a confirmed poster-only result', async () => {
  const target = artworkTarget({title: 'Mookuthi Amman 2', year: '2026', poster: 'old'}, false);
  request.mockImplementation(async url => {
    if (url.includes('/search/movie?')) return {results: [{id: 42, title: 'Mookuthi Amman 2', poster_path: '/poster.jpg', release_date: '2026-03-04'}]};
    const images = {backdrops: [], posters: [poster], logos: []};
    return url.includes('append_to_response') ? {id: 42, original_language: 'ta', images} : {id: 42, ...images};
  });
  const cache = new TitleArtworkCache();
  await cache.load(target, true);
  const canonical = artworkTarget({tmdbId: 42}, false);
  expect(cache.snapshot(target)).toEqual(cache.snapshot(canonical));
  expect(cache.getHeroBackdrops().size).toBe(0);
  expect(cache.snapshot(target)).toMatchObject({heroBackdropUrl: cdn + 'w500/poster.jpg', logoUrl: null});
  await cache.load(target, true);
  await cache.load(canonical, true);
  expect(request).toHaveBeenCalledTimes(3);
});

test.each([null, 'ta'])('upgrades a fresh pre-1.9.24 artwork entry and keeps its image available while offline (%s)', async lang => {
  const target = artworkTarget({tmdbId: 45, originalLanguage: 'ta'}, false);
  const oldArt = {heroBackdropUrl: cdn + 'w1280/scene.jpg', detailBackdrops: [], logoUrl: cdn + 'w500/title.png', posterUrl: null};
  await AsyncStorage.setItem('onyx.tmdb.artwork.v1.movie/45', JSON.stringify({at: Date.now(), art: oldArt}));
  const cache = new TitleArtworkCache();
  await cache.hydrate();
  expect(cache.snapshot(target)).toEqual({...oldArt, heroBackdropIsTextless: false, logoAspectRatio: null});
  request.mockRejectedValueOnce(new Error('offline'));
  await cache.load(target, true);
  expect(cache.snapshot(target)?.heroBackdropUrl).toBe(oldArt.heroBackdropUrl);
  const boot = new TitleArtworkCache();
  request.mockResolvedValue({id: 45, ...artwork, backdrops: [asset('scene.jpg', lang)], logos: [{...logo, aspect_ratio: 11.4}]});
  const [a, b] = await Promise.all([boot.load(target, true), boot.load(target, true)]);
  expect(a).toEqual(b);
  expect(a).toMatchObject({heroBackdropIsTextless: lang === null, logoAspectRatio: 11.4});
  const restarted = new TitleArtworkCache();
  await restarted.hydrate();
  expect(restarted.snapshot(target)).toEqual(a);
  await restarted.load(target, true);
  expect(request).toHaveBeenCalledTimes(3);
});

test('a verified name-to-ID artwork match survives restart for the details and credits lookup', async () => {
  const title = 'Regional Sequel', year = '2026', id = 714;
  const target = artworkTarget({title, year}, false);
  request.mockImplementation(async url => url.includes('/search/movie') ?
    {results: [{id, title, release_date: '2026-11-06', original_language: 'ta'}]} :
    {id, backdrops: [], posters: [poster], logos: []});
  await new TitleArtworkCache().load(target, true);
  const restored = new TitleArtworkCache();
  await restored.hydrate();
  expect(restored.resolvedId('movie', title, year)).toBe(id);
  expect(restored.resolvedId('tv', title, year)).toBeUndefined();
});

test('a fresh legacy artwork cache serves proxied Hero, logo, poster and stills without refreshing TMDB', async () => {
  const art = selectArtwork(artwork, 'ta');
  const legacyJson = JSON.stringify({at: Date.now(), art}).split(TMDB_IMAGES).join('https://image.tmdb.org/t/p');
  await AsyncStorage.setItem('onyx.tmdb.artwork.v1.movie/45', legacyJson);
  const cache = new TitleArtworkCache();
  expect(await cache.load(artworkTarget({tmdbId: 45}, false), true, true)).toEqual(art);
  expect(cache.getHeroBackdrops().get('movie/45')).toBe(art.heroBackdropUrl);
  expect(request).not.toHaveBeenCalled();
});

test('manual repair recognizes a legacy portrait across cache sizes, query strings and proxy hosts', async () => {
  const id = 5455, target = artworkTarget({tmdbId: id, title: 'Singgaramm'}, false);
  const meta = {poster: '/w500/same.jpg', backdrop: '/w780/same.jpg'};
  const cache = new TitleArtworkCache();
  expect(cache.backdropRepairReason(target, meta)).toBe('poster-only');
  expect(cache.backdropRepairReason(target, {})).toBe('missing');
  const art = {...selectArtwork(artwork), heroBackdropUrl: 'https://old.example/images/original/same.jpg?size=large#top',
    posterUrl: meta.poster, detailBackdrops: [meta.backdrop]};
  const key = 'onyx.tmdb.artwork.v1.movie/' + id;
  await AsyncStorage.setItem(key, JSON.stringify({at: Date.now(), art}));
  await cache.hydrate();
  expect(cache.backdropRepairReason(target, {})).toBe('poster-only');
  // Neither the filename cache nor the title details response knows the original language.
  request.mockImplementation(async uri => uri.includes('/images') ?
    {id, backdrops: [asset('regional.jpg', 'ta-IN')]} :
    {id, images: {backdrops: [], posters: [], logos: []}});
  const repaired = await cache.load(target, true, false, {at: 10, reason: 'poster-only'});
  expect(repaired?.heroBackdropUrl).toBe(cdn + 'w1280/regional.jpg');
  expect(repaired?.detailBackdrops).toEqual([repaired?.heroBackdropUrl]);
  expect(cache.backdropRepairReason(target, {poster: meta.poster, backdrop: repaired!.heroBackdropUrl!})).toBeUndefined();
});

test('manual TV repair replaces a fresh poster-only alias and the separate empty Series landscape cache', async () => {
  const id = 728014, alias = artworkTarget({title: 'Regional Series', year: '2026'}, true);
  const target = artworkTarget({tmdbId: id, title: 'Regional Series', mediaType: 'tv', originalLanguage: 'ml'}, true);
  const oldArt = selectArtwork({...artwork, backdrops: []});
  const old = JSON.stringify({at: Date.now(), resolvedId: id, art: oldArt});
  await AsyncStorage.setItem('onyx.tmdb.artwork.v1.tv/' + id, old);
  await AsyncStorage.setItem('onyx.tmdb.artwork.v1.' + JSON.stringify(['tv', 'regional series', '2026']), old);
  await AsyncStorage.setItem('onyx.tmdb.episodes.v1.landscape.' + id, JSON.stringify({at: Date.now(), english: null, neutral: null}));
  const cache = new TitleArtworkCache();
  await cache.hydrate();
  expect(cache.backdropRepairReason(target, {})).toBe('poster-only');
  const ml = asset('regional-series.jpg', 'ml');
  request.mockImplementation(async uri => uri.includes('append_to_response=images') ?
    {id, original_language: 'ml', images: {...artwork, backdrops: []}} : {id, ...artwork, backdrops: [ta, ml]});
  const repair = {at: 123, reason: 'poster-only'} as const;
  await Promise.all([cache.load(alias, true, false, repair), cache.load(target, true, false, repair)]);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.every(([, mode]) => mode === 'reload')).toBe(true);
  const reboot = new TitleArtworkCache();
  const series = new EpisodeMetadataCache();
  await Promise.all([reboot.hydrate(), series.hydrate()]);
  const aliasKey = 'onyx.tmdb.artwork.v1.' + JSON.stringify(['tv', 'regional series', '2026']);
  const stored = await AsyncStorage.getMany([aliasKey]);
  expect(JSON.parse(stored[aliasKey]!).art.heroBackdropUrl).toBe(cdn + 'w1280/regional-series.jpg');
  expect(reboot.snapshot(alias)?.heroBackdropUrl).toBe(cdn + 'w1280/regional-series.jpg');
  expect(reboot.backdropRepairReason(target, {})).toBeUndefined();
  expect(series.backdrop(id)).toMatchObject({english: null, neutral: null, regional: '/regional-series.jpg'});
});

test.each([
  {path: '/wide.jpg', returned: [], expected: '/wide.jpg'},
  {path: '/wide.jpg', returned: [poster], expected: '/wide.jpg'},
  {path: '/w780/poster.jpg', returned: [], expected: null},
  {path: null, returned: [], expected: null},
])('repairs an empty landscape selection with a distinct fresh details path ($path, $expected)', async ({path, returned, expected}) => {
  const id = 715, cache = new TitleArtworkCache();
  const target = artworkTarget({tmdbId: id, poster: '/w500/poster.jpg', backdrop: '/original/poster.jpg'}, false);
  request.mockImplementation(async uri => uri.includes('/images') ? {id, backdrops: returned}
    : {id, poster_path: '/poster.jpg', backdrop_path: path});
  const art = await cache.load(target, true, false, {at: Date.now(), reason: 'poster-only'});
  expect(art?.heroBackdropUrl).toBe(expected ? cdn + 'w1280' + expected : cdn + 'w500/poster.jpg');
  expect(art?.detailBackdrops).toEqual(expected ? [cdn + 'w1280' + expected] : []);
  expect(cache.repairedBackdrop('movie', id)?.backdrop).toBe(expected ? cdn + 'w1280' + expected : undefined);
});

test('uses the title backdrop path before a poster only after the worldwide image search is empty', () => {
  const none = {...artwork, backdrops: []};
  expect(selectArtwork(none, 'ta', '/poster.jpg', '/fallback.jpg').detailBackdrops).toEqual([cdn + 'w1280/fallback.jpg']);
  expect(selectArtwork(none, 'ta', '/poster.jpg', cdn + 'w1280/poster.jpg').detailBackdrops).toEqual([]);
});

test('a fresh legacy portrait-only cache heals automatically and retains the primary landscape if image lists are empty', async () => {
  const id = 719, target = artworkTarget({tmdbId: id, poster: '/poster.jpg', backdrop: '/wide.jpg', originalLanguage: 'en'}, false);
  const empty = {backdrops: [], posters: [poster], logos: []};
  await AsyncStorage.setItem('onyx.tmdb.artwork.v1.movie/' + id, JSON.stringify({at: Date.now(), art: selectArtwork(empty)}));
  request.mockResolvedValue({id, ...empty});
  const cache = new TitleArtworkCache();
  expect((await cache.load(target, true))?.heroBackdropUrl).toBe(cdn + 'w1280/wide.jpg');
  expect(request).toHaveBeenCalled();
});

test('Hero uses a tagged landscape without a usable logo and a clean frame with the best available PNG', () => {
  const svg = asset('vector.svg', 'en');
  expect(selectArtwork({...artwork, logos: [svg]})).toMatchObject({
    heroBackdropUrl: cdn + 'w1280/english.jpg', heroBackdropIsTextless: false, logoUrl: null});
  const logos = [asset('weak.png', 'es'), asset('strong.png', 'de', 800, 250, 9)];
  expect(selectArtwork({...artwork, logos}, 'fr')).toMatchObject({
    heroBackdropUrl: cdn + 'w1280/frame.jpg', heroBackdropIsTextless: true, logoUrl: cdn + 'w500/strong.png'});
});

test.each([null, undefined, 'old.png'])('repairs a fresh titled Hero with legacy logo %s once, including after restart', async logoUrl => {
  const target = artworkTarget({tmdbId: 46, originalLanguage: 'ta'}, false);
  const art = {...selectArtwork({...artwork, backdrops: [en]}), logoUrl};
  await AsyncStorage.setItem('onyx.tmdb.artwork.v1.movie/46', JSON.stringify({at: Date.now(), landscapeChecked: true, art}));
  const cache = new TitleArtworkCache();
  await cache.hydrate();
  expect(cache.snapshot(target)?.heroBackdropUrl).toContain('/english.jpg');
  request.mockResolvedValue({id: 46, ...artwork, logos: [logo, asset('english.png', 'en')]});
  const updated = await cache.load(target, true);
  expect(updated).toMatchObject({heroBackdropUrl: cdn + 'w1280/frame.jpg', logoUrl: cdn + 'w500/english.png'});
  request.mockClear();
  expect(await new TitleArtworkCache().load(target, true)).toEqual(updated);
  expect(request).not.toHaveBeenCalled();
});

test('a higher-rated neutral landscape wins over weaker localized art without a logo', () => {
  const neutral = asset('neutral.jpg', null, 1920, 1080, 9);
  const choice = selectArtwork({backdrops: [en, ta, neutral], posters: [poster], logos: []}, 'ta');
  expect(choice).toMatchObject({heroBackdropIsTextless: true, heroBackdropUrl: cdn + 'w1280/neutral.jpg'});
});

test('only a retired details endpoint invalidates a poster-only ID during artwork refresh', async () => {
  const cache = new TitleArtworkCache();
  const target = artworkTarget({tmdbId: 85612, title: 'Orchid'}, false);
  const onRetiredId = jest.fn();
  request.mockImplementation(async uri => {
    if (uri.includes('/images')) throw {status: 404};
    throw {status: 503};
  });
  await cache.load(target, true, false, {at: 1, reason: 'missing', onRetiredId});
  expect(onRetiredId).not.toHaveBeenCalled();
  request.mockRejectedValue({status: 404});
  await cache.load(target, true, false, {at: 2, reason: 'missing', onRetiredId});
  expect(onRetiredId).toHaveBeenCalledTimes(1);
  expect(onRetiredId).toHaveBeenCalledWith(85612);
});

test('appended artwork survives restart while the worldwide image lookup stays eligible', async () => {
  const first = new TitleArtworkCache();
  await first.rememberDetails('movie', 85613, selectArtwork(artwork));
  const restored = new TitleArtworkCache();
  await restored.hydrate();
  const target = artworkTarget({tmdbId: 85613, originalLanguage: 'ta'}, false);
  expect(restored.snapshot(target)).toMatchObject({heroBackdropUrl: cdn + 'w1280/frame.jpg',
    logoUrl: cdn + 'w500/title.png'});
  request.mockRejectedValue(new Error('offline'));
  expect(await restored.load(target, true)).toEqual(restored.snapshot(target));
  expect(request).toHaveBeenCalledWith(expect.stringContaining('/movie/85613/images'));
});

test('Hero refreshes a checked but logo-less poster once, publishes the pair and persists it across restart', async () => {
  const id = 10231;
  const target = artworkTarget({tmdbId: id, originalLanguage: 'ta', title: 'Melcow Pondicherry'}, false);
  const art = selectArtwork({...artwork, logos: [], posters: [asset('old.jpg', 'ta', 500, 750)]});
  await AsyncStorage.setItem('onyx.tmdb.artwork.v1.movie/' + id, JSON.stringify({
    at: Date.now(), heroPairChecked: true, landscapeChecked: true, art,
  }));
  const cache = new TitleArtworkCache();
  await cache.hydrate();
  const changed = jest.fn();
  cache.subscribe(changed);
  expect((await cache.load(target, true))?.posterUrl).toContain('/old.jpg');
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValue({id, ...artwork});
  const refresh = () => cache.load(target, true, false, undefined, true);
  const [a, b] = await Promise.all([refresh(), refresh()]);
  expect(a).toBe(b);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(cache.snapshot(target)).toMatchObject({logoUrl: cdn + 'w500/title.png', posterUrl: cdn + 'w500/poster.jpg'});
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.every(([, mode]) => mode === 'reload')).toBe(true);
  request.mockClear();
  expect(await new TitleArtworkCache().load(target, true, false, undefined, true)).toEqual(a);
  expect(request).not.toHaveBeenCalled();
});

test('a worldwide result with no logo is throttled across restarts and an offline retry keeps the poster', async () => {
  const id = 10232;
  const target = artworkTarget({tmdbId: id, originalLanguage: 'ta'}, false);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(1800000000000);
  try {
    request.mockResolvedValue({id, ...artwork, logos: []});
    const first = await new TitleArtworkCache().load(target, true, false, undefined, true);
    request.mockClear();
    const cache = new TitleArtworkCache();
    const refresh = () => cache.load(target, true, false, undefined, true);
    expect(await refresh()).toEqual(first);
    expect(request).not.toHaveBeenCalled();
    clock.mockReturnValue(1800000000000 + 7 * 3600000);
    request.mockRejectedValue(new Error('offline'));
    expect(await refresh()).toEqual(first);
    expect(await refresh()).toEqual(first);
    expect(request).toHaveBeenCalledTimes(1);
  } finally { clock.mockRestore(); }
});

test('cached original-size logo URLs are normalized to w500 before Hero prefetch', async () => {
  const art = {...selectArtwork(artwork), logoUrl: cdn + 'original/title.png'};
  await AsyncStorage.setItem('onyx.tmdb.artwork.v1.movie/10233', JSON.stringify({
    at: Date.now(), heroPairChecked: true, landscapeChecked: true, art,
  }));
  const cache = new TitleArtworkCache();
  await cache.hydrate();
  expect(cache.snapshot(artworkTarget({tmdbId: 10233}, false))?.logoUrl).toBe(cdn + 'w500/title.png');
});
