import {TMDB_IMAGES} from '../tmdbEndpoints';
import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {FlatList, Pressable, Image, Text, StyleSheet} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {catalogJson} from '../catalogRequests';
import {DetailAbout, DetailDiscovery} from '../src/components/DetailDiscovery';
import {editionCacheKeys, mergeCatalogMetadata, titleMeta} from '../src/components/titleMetadata';
import {searchTmdbTitle} from '../src/components/tmdbSearch';
import {detailsTarget, loadTitleDetails, resolveTitleMetadata} from '../src/components/titleDiscovery';
import type {StudioEntry} from '../src/components/studioCatalog';

jest.mock('../catalogRequests', () => ({catalogJson: jest.fn()}));
jest.mock('@react-native-async-storage/async-storage', () => ({getItem: jest.fn(), setItem: jest.fn(async () => {})}));
jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');

const libraryEntry = (name: string, id: number, genres: number[] = []): StudioEntry => ({
  key: 'movie-' + id, series: false, upload: 0, episodes: [], item: {name, metadata: {title: name.split('.')[0],
    tmdbId: id, mediaType: 'movie', genreIds: genres}},
});
const film = libraryEntry('Current.mkv', 93);
const genreMatch = libraryEntry('In Library.iso', 37, [53]);
const recommended = libraryEntry('Also Here.mp4', 28);
const unplayable = libraryEntry('No Feature.txt', 16, [53]);
const unrelated = libraryEntry('Unrelated.mkv', 15);

test('cast portraits, monograms, credits and About render; recommendations open only playable library titles', async () => {
  const api = jest.mocked(catalogJson);
  api.mockResolvedValue({id: 93, credits: {cast: [{id: 1, name: 'Meena Devi', profile_path: null, character: 'Anu'},
    {id: 2, name: 'Tom Bell', profile_path: '/bell.jpg'}], crew: [{job: 'Director', name: 'Director A'}]},
    genres: [{id: 53, name: 'Thriller'}], recommendations: {results: [{id: 28}, {id: 999, title: 'Not Owned'}]}});
  const open = jest.fn();
  const Button = (props: React.ComponentProps<typeof Pressable>) => <Pressable {...props} />;
  const data = await loadTitleDetails('movie', 93, true);
  const render = (library: StudioEntry[]) => <>
    <DetailAbout meta={film.item.metadata} data={data} />
    <DetailDiscovery file={film.item} meta={{...film.item.metadata, cast: 'Old A, Old B'}} data={data}
      library={library} metadata={{}} Button={Button} open={open} />
  </>;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render([film, unrelated, genreMatch, unplayable, recommended])); });
    const labels = () => tree.root.findAllByType(Text).map(t => t.props.children);
    expect(labels()).toEqual(expect.arrayContaining(['CAST & CREW', 'Directed by  Director A', 'MD', 'Anu', 'ABOUT', 'Thriller', 'MORE LIKE THIS']));
    expect(labels()).not.toContain('Released');
    expect(tree.root.findAllByType(Image).map(n => n.props.source.uri)).toEqual([TMDB_IMAGES + '/w185/bell.jpg']);
    const portrait = tree.root.findByProps({testID: 'cast-avatar'});
    expect(portrait.props.pointerEvents).toBe('none');
    expect(portrait.props.source.cache).toBe('force-cache');
    // Reserve the same circle and keep initials underneath the native bitmap.
    expect(labels()).toContain('TB');
    const initials = tree.root.findByProps({children: 'TB'});
    const bitmap = () => tree.root.findByType(Image);
    expect(StyleSheet.flatten(bitmap().props.style).opacity).toBe(0);
    await act(async () => { portrait.props.onLoad(); portrait.props.onLoadEnd(); });
    expect(tree.root.findAllByProps({testID: 'obsidian-shimmer'})).toHaveLength(0);
    expect(StyleSheet.flatten(bitmap().props.style).opacity).toBe(1);
    expect(tree.root.findByProps({children: 'TB'})).toBe(initials);
    await act(async () => portrait.props.onError());
    expect(labels()).toContain('TB');
    const cards = tree.root.findAllByType(Button).filter(n => n.props.accessibilityRole === 'button');
    expect(cards.map(n => n.props.accessibilityLabel)).toEqual(['Details • Also Here', 'Details • In Library']);
    cards[0].props.onPress!({} as any);
    expect(open).toHaveBeenCalledWith(recommended);
    await act(async () => tree.update(render([film, genreMatch, unrelated, unplayable])));
    expect(labels()).not.toContain('MORE LIKE THIS');
    await loadTitleDetails('movie', 93, true);
    expect(api).toHaveBeenCalledTimes(1);
  } finally { await act(async () => tree?.unmount()); }
});

test('large casts and related libraries mount a window of focusable cards at thumbnail resolution', async () => {
  const cast = Array.from({length: 24}, (_, i) => ({id: i, name: 'Actor ' + i, character: 'Role ' + i,
    profileUrl: 'https://image.tmdb.org/t/p/original/actor' + i + '.jpg'}));
  const series = Array.from({length: 12}, (_, i) => libraryEntry('Match' + i + '.mkv', 100 + i, [53]));
  const metadata = Object.fromEntries(series.map(entry => [entry.item.name, {...entry.item.metadata,
    poster: 'https://image.tmdb.org/t/p/w780/' + entry.key + '.jpg'}]));
  const open = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<DetailDiscovery file={film.item} meta={{cast, genreIds: [53]}}
      library={series} metadata={metadata} Button={Pressable} open={open} />); });
    const [people, posters] = tree.root.findAllByType(FlatList);
    expect(people.props.data).toHaveLength(24);
    expect(posters.props.data).toHaveLength(12);
    expect(people.findAllByType(Image).length).toBeLessThan(24);
    expect(posters.findAllByType(Image).length).toBeLessThan(12);
    expect((people.findAllByType(Image)[0].props.source as any).uri).toContain('/w185/actor0.jpg');
    expect((posters.findAllByType(Image)[0].props.source as any).uri).toContain('/w342/movie-100.jpg');
    posters.findByProps({focusId: 'detail_related_0'}).props.onPress();
    expect(open).toHaveBeenCalledWith(series[0]);
  } finally { await act(async () => tree?.unmount()); }
});

test('a previously saved series survives offline, including its creator; concurrent lookups share one request', async () => {
  const api = jest.mocked(catalogJson);
  api.mockClear().mockRejectedValueOnce(new Error('offline'));
  const cached = {cast: [], creators: ['Creator B'], directors: [], genres: [], recommendations: [], videos: []};
  jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce(JSON.stringify({at: 0, data: cached}));
  const a = loadTitleDetails('tv', 93, true);
  expect(loadTitleDetails('tv', 93, true)).toBe(a);
  await expect(a).resolves.toEqual(cached);
  expect(api).toHaveBeenCalledTimes(1);
  expect(AsyncStorage.getItem).toHaveBeenCalledWith('onyx_title_detail_v1_tv_93');
});

test('a related show opens an indexed playable episode, even when the first indexed row is from a later season', () => {
  const e1 = {name: 'West.S01E01.mp4'};
  const series = {...recommended, series: true, episodes: [{name: 'West.S02E01.mkv'}, e1]};
  expect(detailsTarget(series)).toBe(e1);
  expect(detailsTarget({...series, episodes: []})).toBeUndefined();
});

test.each([{hits: []}, {hits: [{id: 2, title: 'Mookuthi Amman', release_date: '2026-01-01', original_language: 'ta'}]}])(
  'a strict-year miss or weak first-installment match retries without year and picks the closest exact sequel', async ({hits}) => {
    const api = jest.mocked(catalogJson).mockReset();
    api.mockResolvedValueOnce({results: hits}).mockResolvedValueOnce({results: [
      {id: 20, title: 'Mookuthi Amman 2', release_date: '2019-01-01', popularity: 900},
      {id: 21, title: 'Mookuthi Amman II', release_date: '2025-12-20', original_language: 'ta'},
      {id: 22, title: 'Mookuthi Amman 3', release_date: '2026-02-01'},
    ]});
    expect(await searchTmdbTitle('movie', true, 'Mookuthi Amman2', '2026', 'ta')).toMatchObject({id: 21});
    expect(api.mock.calls[0][0]).toContain('&year=2026');
    expect(api.mock.calls[1][0]).toBe(api.mock.calls[0][0].replace('&year=2026', ''));
  });

test('repairs a legacy movie ID only when the filename positively identifies a different movie', async () => {
  const previous = {title: 'The Original', tmdbId: 3009, poster: '/wrong.jpg', cast: 'Unrelated Cast'};
  const api = jest.mocked(catalogJson).mockReset().mockImplementation(async url => {
    if (url.includes('/search/movie?')) return {results: [{id: 3010, title: 'The Original II', release_date: '2026-07-01'}]};
    const id = url.includes('/movie/3010?') ? 3010 : 3009;
    return {id, title: id === 3010 ? 'The Original II' : 'The Original', overview: 'Full synopsis', release_date: '2026-07-01'};
  });
  const result = await resolveTitleMetadata('movie', true, 'The Original 2', '2026', '', previous);
  expect(result?.meta).toMatchObject({title: 'The Original II', tmdbId: 3010, overview: 'Full synopsis'});
  expect(result?.meta.poster).toBeUndefined();
  expect(result?.meta.cast).toBeUndefined();
  expect(api).toHaveBeenCalledTimes(3);
});

test('an unexpired details row that lost its cast photos is repaired on open', async () => {
  const id = 7311;
  const summary = {tmdbId: id, title: 'Harbor', overview: 'A real overview.', rating: '6.0', detailsRefreshAfter: Date.now() + 86400000};
  jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce(JSON.stringify({at: Date.now(), data: {summary, creators: ['Creator'],
    directors: [], cast: [{id: 4, name: 'Actor', character: ''}], genres: [], recommendations: [], videos: []}}));
  const api = jest.mocked(catalogJson).mockReset().mockResolvedValue({id, name: 'Harbor', overview: summary.overview,
    vote_average: 6, episode_run_time: [42], created_by: [{name: 'Creator'}], credits: {cast: [{id: 4, name: 'Actor', profile_path: '/actor.jpg'}]}});
  const details = await loadTitleDetails('tv', id, true);
  expect(details).toMatchObject({runtimeMinutes: 42, cast: [{profileUrl: TMDB_IMAGES + '/w185/actor.jpg'}]});
  expect(api.mock.calls[0][0]).toContain('credits,images,content_ratings,videos');
  await loadTitleDetails('tv', id, true);
  expect(api).toHaveBeenCalledTimes(1);
});

test('tries an alternate numeral spelling when TMDB indexes only the Roman sequel title', async () => {
  const api = jest.mocked(catalogJson).mockReset().mockImplementation(async url => ({
    results: url.includes('query=Mookuthi%20Amman%20II') ? [{id: 711, title: 'Mookuthi Amman II', release_date: '2026-11-06'}] : [],
  }));
  expect(await searchTmdbTitle('movie', true, 'Mookuthi Amman ௨', '2026')).toMatchObject({id: 711});
  expect(api.mock.calls.map(([url]) => url)).toContainEqual(expect.stringContaining('query=Mookuthi%20Amman%202'));
});

test('a concurrent background sparse cache hit cannot consume an explicit credits request', async () => {
  const id = 8031;
  const sparse = {tmdbId: id, detailsFetchedAt: Date.now(), sparseDetails: true, detailsRefreshAfter: Date.now() + 86400000};
  jest.mocked(AsyncStorage.getItem).mockResolvedValue(JSON.stringify({at: Date.now(), data: {summary: sparse,
    directors: [], creators: [], cast: [], genres: [], videos: [], recommendations: []}}));
  const api = jest.mocked(catalogJson).mockReset().mockResolvedValue({id, vote_average: 3, runtime: 144});
  const [warm, repaired] = await Promise.all([loadTitleDetails('movie', id, true), loadTitleDetails('movie', id, true, 'explicit')]);
  expect(warm?.summary?.rating).toBeUndefined();
  expect(repaired?.summary?.rating).toBe('3.0');
  expect(api).toHaveBeenCalledTimes(1);
  jest.mocked(AsyncStorage.getItem).mockReset();
});

test('folder and edition aliases retain healed fields after an older catalog snapshot arrives', () => {
  const folder = 'Mookuthi Amman 2 (2026)';
  const generic = {name: '2160p.DV.HDR.mkv', _folderName: folder};
  const named = {name: 'Mookuthi.Amman.2.2026.WEB-DL.mkv', _folderName: folder};
  const repaired = {tmdbId: 15, detailsFetchedAt: 100, overview: 'A real synopsis.', rating: '3.0', director: 'Sundar C',
    cast: [{id: 1, name: 'Nayanthara', profileUrl: '/portrait.jpg'}]};
  const late = {tmdbId: 15, overview: 'FEATURE • Starring: Nayanthara, Duniya Vijay', cast: ['Nayanthara', 'Duniya Vijay'], rating: '0'};
  const aliases = editionCacheKeys([generic, named]);
  expect([...aliases.keys()].sort()).toEqual([folder, named.name].sort());
  const map = mergeCatalogMetadata({[folder]: repaired, [generic.name]: {tmdbId: 44, detailsFetchedAt: 200}},
    {[folder]: late, [named.name]: late});
  for (const item of [named, generic]) expect(titleMeta({...item, metadata: late}, map)).toMatchObject(repaired);
});

test('offline Details recovers canonical legacy portraits ahead of an embedded initials-only fallback', async () => {
  const id = 8913;
  jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce(JSON.stringify({at: 0, data: {
    directors: ['Sundar C'], creators: [], genres: [{id: 14, name: 'Fantasy'}], recommendations: [], videos: [],
    runtimeMinutes: 144, cast: [{id: 33, name: 'Nayanthara', character: '', photo: '/canonical.jpg'}],
    summary: {tmdbId: id, mediaType: 'movie', overview: 'Full synopsis', rating: '3.0'},
  }}));
  const result = await resolveTitleMetadata('movie', false, 'Mookuthi Amman 2', '2026', 'ta', {
    tmdbId: id, cast: ['Nayanthara', 'Duniya Vijay'], overview: 'FEATURE • Starring: Nayanthara, Duniya Vijay',
  }, 'explicit');
  expect(result?.meta).toMatchObject({rating: '3.0', overview: 'Full synopsis', director: 'Sundar C',
    cast: [{name: 'Nayanthara', profileUrl: '/canonical.jpg'}], runtimeMinutes: 144});
});

test('movie search sends normalized words and year first, retaining the official TMDB title', async () => {
  const result = {id: 9339, title: 'The Fantastic Four: First Steps', release_date: '2025-07-25'};
  const api = jest.mocked(catalogJson).mockReset().mockResolvedValue({results: [result]});
  expect(await searchTmdbTitle('movie', true, 'The.Fantastic_Four- First Steps', '2025')).toEqual(result);
  expect(api).toHaveBeenCalledTimes(1);
  expect(api.mock.calls[0][0]).toContain('query=The%20Fantastic%20Four%20First%20Steps&year=2025');
});

test('background hydration repairs a fresh sparse portrait and preserves rich fields after a partial response', async () => {
  const id = 9653;
  const summary = {tmdbId: id, title: 'Star', mediaType: 'movie', poster: '/w342/portrait.jpg', backdrop: '/w780/portrait.jpg',
    cast: 'Actor A, Actor B', sparseDetails: true, detailsFetchedAt: Date.now(), detailsRefreshAfter: Date.now() + 86400000};
  jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce(JSON.stringify({data: {summary, cast: []}}));
  const cast = Array.from({length: 14}, (_, i) => ({id: i + 1, name: 'Actor ' + i, profile_path: '/face' + i + '.jpg', order: i})).reverse();
  const api = jest.mocked(catalogJson).mockReset().mockResolvedValueOnce({id, title: 'Star', overview: 'A voyage.',
    runtime: 112, vote_average: 7.5, genres: [{id: 37, name: 'Western'}], backdrop_path: '/wide.jpg',
    credits: {cast, crew: [{job: 'Director', name: 'Director'}]}, images: {backdrops: []}});
  const full = await loadTitleDetails('movie', id, true);
  expect(full?.summary).toMatchObject({overview: 'A voyage.', genres: ['Western'], runtimeMinutes: 112, voteAverage: 7.5,
    backdrop: TMDB_IMAGES + '/w1280/wide.jpg'});
  expect(full?.cast).toHaveLength(12);
  expect(full?.cast[0].profileUrl).toBe(TMDB_IMAGES + '/w185/face0.jpg');
  expect(api.mock.calls[0][0]).toContain('append_to_response=credits,images');
  const partial = mergeCatalogMetadata({film: full!.summary!}, {film: {tmdbId: id, cast: [full!.cast[0]],
    poster: '/portrait.jpg', backdrop: '/original/portrait.jpg', detailsFetchedAt: Date.now() + 1}});
  expect(partial.film).toMatchObject({cast: full!.cast, overview: 'A voyage.', backdrop: full!.summary!.backdrop});
});
