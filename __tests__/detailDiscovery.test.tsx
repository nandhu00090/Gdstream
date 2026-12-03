import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Pressable, Image, Text} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {catalogJson} from '../catalogRequests';
import {DetailDiscovery} from '../src/components/DetailDiscovery';
import {detailsTarget, loadTitleDetails} from '../src/components/titleDiscovery';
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
