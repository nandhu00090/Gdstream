import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Pressable, Image, Text} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {catalogJson} from '../catalogRequests';
import {DetailDiscovery} from '../src/components/DetailDiscovery';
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
  const render = (library: StudioEntry[]) => <DetailDiscovery file={film.item} meta={film.item.metadata} apiKey="test"
    library={library} metadata={{}} Button={Button} open={open} />;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render([film, unrelated, genreMatch, unplayable, recommended])); });
    const labels = () => tree.root.findAllByType(Text).map(t => t.props.children);
    expect(labels()).toEqual(expect.arrayContaining(['CAST & CREW', 'Directed by  Director A', 'MD', 'Anu', 'ABOUT', 'Thriller', 'MORE LIKE THIS']));
    expect(labels()).not.toContain('Released');
    expect(tree.root.findAllByType(Image).map(n => n.props.source.uri)).toEqual(['https://image.tmdb.org/t/p/w185/bell.jpg']);
    const cards = tree.root.findAllByType(Button).filter(n => n.props.accessibilityRole === 'button');
    expect(cards.map(n => n.props.accessibilityLabel)).toEqual(['Details • Also Here', 'Details • In Library']);
    cards[0].props.onPress!({} as any);
    expect(open).toHaveBeenCalledWith(recommended);
    await act(async () => tree.update(render([film, genreMatch, unrelated, unplayable])));
    expect(labels()).not.toContain('MORE LIKE THIS');
    await loadTitleDetails('movie', 93, 'test');
    expect(api).toHaveBeenCalledTimes(1);
  } finally { await act(async () => tree?.unmount()); }
});

test('a previously saved series survives offline, including its creator; concurrent lookups share one request', async () => {
  const api = jest.mocked(catalogJson);
  api.mockClear().mockRejectedValueOnce(new Error('offline'));
  const cached = {cast: [], creators: ['Creator B'], directors: [], genres: [], recommendations: [], videos: []};
  jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce(JSON.stringify({at: 0, data: cached}));
  const a = loadTitleDetails('tv', 93, 'test');
  expect(loadTitleDetails('tv', 93, 'test')).toBe(a);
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
    expect(await searchTmdbTitle('movie', 'test', 'Mookuthi Amman2', '2026', 'ta')).toMatchObject({id: 21});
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
  const result = await resolveTitleMetadata('movie', 'test', 'The Original 2', '2026', '', previous);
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
  const details = await loadTitleDetails('tv', id, 'test');
  expect(details).toMatchObject({runtimeMinutes: 42, cast: [{photo: 'https://image.tmdb.org/t/p/w185/actor.jpg'}]});
  expect(api.mock.calls[0][0]).toContain('credits,images,content_ratings,videos');
  await loadTitleDetails('tv', id, 'test');
  expect(api).toHaveBeenCalledTimes(1);
});

test('tries an alternate numeral spelling when TMDB indexes only the Roman sequel title', async () => {
  const api = jest.mocked(catalogJson).mockReset().mockImplementation(async url => ({
    results: url.includes('query=Mookuthi%20Amman%20II') ? [{id: 711, title: 'Mookuthi Amman II', release_date: '2026-11-06'}] : [],
  }));
  expect(await searchTmdbTitle('movie', 'test', 'Mookuthi Amman ௨', '2026')).toMatchObject({id: 711});
  expect(api.mock.calls.map(([url]) => url)).toContainEqual(expect.stringContaining('query=Mookuthi%20Amman%202'));
});
