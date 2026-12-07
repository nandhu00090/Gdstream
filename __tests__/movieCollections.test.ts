import {TMDB_IMAGES} from '../tmdbEndpoints';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {catalogJson} from '../catalogRequests';
import {classifyFolderContents} from '../mediaClassification';
import {historyKey} from '../continueWatching';
import {CollectionMetadataCache} from '../src/components/collectionMetadata';
import {collectionAction, collectionMovies, collectionPosters, collectionProgressLookup} from '../src/components/collectionMovies';
import {indexCatalogFolder, ownedCollectionFiles} from '../src/components/studioCatalog';
import {displayArtwork} from '../src/components/imageSizing';

jest.mock('../catalogRequests', () => ({catalogJson: jest.fn()}));
jest.mock('@react-native-async-storage/async-storage', () => {
  const values = new Map();
  return {setMany: async (rows: Record<string, string>) => Object.entries(rows).forEach(([k, v]) => values.set(k, v)), getItem: async (key: string) => values.get(key) ?? null, setItem: async (key: string, value: string) => values.set(key, value), clear: async () => values.clear()};
});
const name = 'Pirates of the Caribbean';
const path = '/0:/Pirates%20of%20the%20Caribbean/';
const releases = [2007, 2017, 2003, 2011, 2006];
const files = releases.map(year => ({name: 'Pirates.' + year + '.2160p.mkv', _parentPath: path, metadata: {poster: '/' + year + '.jpg'}}));
const folder = (name: string) => ({name, mimeType: 'folder'});

test('Drive evidence separates owned movies, alternate editions, ordinary folders and TV series', async () => {
  const classify = (children: any[], knownTv = false) => classifyFolderContents(name, children, path, knownTv);
  expect(classify(files).kind).toBe('collection');
  expect(classify([{name: 'Dune.mkv'}, {name: 'Dune Messiah.mkv'}]).kind).toBe('collection');
  expect(classify([{name: 'Dune.4K.mkv'}, {name: 'Dune.1080p.mkv'}]).kind).toBe('movie');
  expect(classify([folder('Documents')]).kind).toBe('folder');
  for (const series of [[folder('Season 1')], [{name: 'Sea.S01E01.mkv'}], [{name: 'Sea.E01.mkv'}], [{name: '01 - Pilot.mkv'}, {name: '02 - Harbour.mkv'}]]) {
    expect(classify(series).kind).toBe('series');
  }
  expect(classify(files, true).kind).toBe('series');
  const knownShow = {mediaType: 'tv', tmdbId: 115};
  expect(classify([{name: 'Harbour.mkv', metadata: knownShow}, {name: 'Tide.mkv', metadata: knownShow}]).kind).toBe('series');
  expect(classify([{name: '01 - Pilot.2020.mkv'}, {name: '02 - Harbour.2020.mkv'}]).kind).toBe('series');
  const nested = [folder('First'), folder('Second')];
  const index = await indexCatalogFolder(classify(nested), nested, async p => [{name: p.includes('First') ? 'One.2000.mkv' : 'Two.2005.mkv'}], () => false);
  expect(index.kind).toBe('collection');
  expect(index.catalogItems!.map(f => f._parentPath).sort()).toEqual([path + 'First/', path + 'Second/']);
});

test('collection lookup persists the exact name match, loads details on demand and reuses both across restart', async () => {
  await AsyncStorage.clear();
  const api = jest.mocked(catalogJson);
  api.mockReset();
  const match = {id: 295, name: name + ' Collection', poster_path: '/poster.jpg', backdrop_path: '/sea.jpg'};
  api.mockResolvedValueOnce({results: [{...match, id: 1, name: 'Pirates of Mars Collection'}, match]})
    .mockResolvedValueOnce({...match, overview: 'Five voyages.'});
  const cache = new CollectionMetadataCache();
  const [a, b] = await Promise.all([cache.lookup(name, 'test'), cache.lookup(name, 'test')]);
  expect(a).toEqual(b);
  expect(api).toHaveBeenCalledTimes(1);
  expect(api.mock.calls[0][0]).toContain('/search/collection?');
  const detail = await cache.lookup(name, 'test', true);
  expect(api.mock.calls[1][0]).toContain('/collection/295?');
  expect(detail?.overview).toBe('Five voyages.');
  expect(displayArtwork(detail?.poster, 'poster')).toContain('/w342/poster.jpg');
  expect(displayArtwork(detail?.backdrop, 'hero')).toContain('/w780/sea.jpg');
  expect(displayArtwork(detail?.backdrop, 'hero', true)).toContain('/w1280/sea.jpg');
  expect(await new CollectionMetadataCache().lookup(name, 'test', true)).toEqual(detail);
  api.mockResolvedValueOnce({results: []});
  expect(await cache.lookup('Vijay Hits', 'test')).toBeNull();
  expect(await new CollectionMetadataCache().lookup('Vijay Hits', 'test')).toBeNull();
  expect(api).toHaveBeenCalledTimes(3);
  expect(collectionPosters(files, {})).toEqual(releases.slice(0, 4).map(year => TMDB_IMAGES + '/w342/' + year + '.jpg'));
});

test('collection actions use chronological part numbers, completed history, and exact source paths across editions', () => {
  const noProgress = () => ({progress: 0, updatedAt: 0});
  const movies = collectionMovies(files, {}, {}, noProgress);
  expect(movies.map(m => m.year)).toEqual(['2003', '2006', '2007', '2011', '2017']);
  expect(collectionAction(movies)?.label).toBe('Start Collection • Part 1');
  const first = movies[0].file, second = movies[1].file;
  const edition = {...second, name: 'Pirates.2006.1080p.mkv'};
  const row = (file: any, progressPct: number, deleted = false) => ({mediaKey: historyKey(file, path), progressPct,
    deleted, updatedAt: 1, positionMs: progressPct * 1000, durationMs: 100000} as any);
  const history = [row(first, 100), row({...second, _parentPath: '/0:/Elsewhere/'}, 32)];
  const grouped = files.map(f => f === second ? {...f, _versions: [f, edition]} : f);
  const action = () => collectionAction(collectionMovies(grouped, {}, {}, collectionProgressLookup(history, {}, {})));
  expect(action()?.label).toBe('Play Next • Part 2');
  history.push(row(edition, 40));
  expect(action()?.label).toBe('Continue • Pirates');
  expect(action()?.movie.year).toBe('2006');
  expect(action()?.movie.resumeEdition.name).toBe(edition.name);
  history.push(row(edition, 0, true));
  expect(action()?.label).toBe('Play Next • Part 2');
});


test('nested and loose editions count as one part and retain their physical directories', async () => {
  const parent = '/0:/Saga/';
  const nested = parent + 'Restorations/';
  const loose = {name: 'East.2001.2160p.mkv'};
  const rows = [loose, folder('Restorations')];
  const index = await indexCatalogFolder(classifyFolderContents('Saga', rows, parent), rows,
    async () => [{name: 'East.2001.1080p.mkv'}, {name: 'West.2004.mkv'}], () => false);
  expect(index.kind).toBe('collection');
  expect(index.catalogItems).toHaveLength(2);
  const east = index.catalogItems!.find(file => file.name === loose.name);
  expect(east._versions.map((file: any) => file._parentPath)).toEqual([parent, nested]);
  const cached = ownedCollectionFiles([{...loose, _versions: [loose]}], parent);
  expect(cached[0]._versions[0]._parentPath).toBe(parent);
});

test('collection cache bounds persisted entries and rechecks an expired miss', async () => {
  await AsyncStorage.clear();
  const api = jest.mocked(catalogJson);
  api.mockReset().mockResolvedValue({results: []});
  const cache = new CollectionMetadataCache();
  const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
  try {
    for (let i = 0; i < 100; i++) await cache.lookup('Folder ' + i, 'test');
    await cache.lookup('Folder 0', 'test');
    await cache.lookup('Folder 100', 'test');
    const fresh = new CollectionMetadataCache();
    await fresh.hydrate();
    expect(fresh.peek('Folder 0')).toBeNull();
    expect(fresh.peek('Folder 1')).toBeUndefined();
    now.mockReturnValue(1_000_000 + 15 * 86400000);
    api.mockResolvedValueOnce({results: [{id: 8, name: 'Folder 0 Collection'}]});
    expect((await fresh.lookup('Folder 0', 'test'))?.id).toBe(8);
  } finally { now.mockRestore(); }
});
