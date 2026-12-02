import {currentTitle, followingEpisode, indexCatalogFolder, indexSeries, recentHero, studioLibrary, uploadTime, watchNext} from '../src/components/studioCatalog';
import {classifyFolderContents} from '../mediaClassification';

const video = (name: string, createdTime = '', modifiedTime = '') => ({name, createdTime, modifiedTime, mimeType: 'video/x-matroska'});
const folder = (name: string) => ({name, mimeType: 'application/vnd.google-apps.folder'});

test('newly uploaded classics and nested new episodes lead the seven-title carousel', async () => {
  const show = folder('Harbour');
  const season = folder('Season 2');
  const episode = video('Harbour.S02E01.mkv', '', '2026-12-12');
  const path = '/0:/Harbour/';
  const read = jest.fn(async () => [episode]);
  const indexed = await indexSeries([season], path, read, () => false);
  expect(read).toHaveBeenCalledWith(path + 'Season%202/');
  const classic = video('Osthe.2011.mkv', '2026-12-01', '2011-01-01');
  const recent = video('Orbit.2026.mkv', '2026-11-01');
  const older = Array.from({length: 8}, (_, i) => video('Archive' + i + '.mkv', '2025-03-01'));
  const titles = studioLibrary([classic, recent, show, ...older], {
    [path]: {...classifyFolderContents(show.name, [season], path), ...indexed},
  });
  const hero = recentHero(titles);
  expect(hero).toHaveLength(7);
  expect(hero.slice(0, 3).map(x => x.item.name)).toEqual([show.name, classic.name, recent.name]);
  expect(uploadTime(video('Future.2099.mkv'))).toBe(0);
  expect(currentTitle(hero[0], episode)).toBe(true);
  expect(watchNext(titles, episode, () => 0).map(x => x.item.name)).not.toContain(show.name);
  expect(watchNext(titles, recent, () => 0).map(x => x.item.name)).not.toContain(recent.name);
  expect(titles[0].item).toBe(show);
});

test('successor prefers the next episode in the season then the following season premiere', () => {
  const episodes = ['Show.S02E01.mkv', 'Show.S01E03.mkv', 'Show.S01E02.mkv'].map(n => video(n));
  expect(followingEpisode(episodes[2], episodes)).toBe(episodes[1]);
  expect(followingEpisode(episodes[1], episodes)).toBe(episodes[0]);
  expect(followingEpisode(episodes[0], episodes)).toBe(null);
});

test('a nested library collection contributes playable titles to the same ranking', async () => {
  const collection = folder('Films'), nested = folder('Classics');
  const film = video('Restored.1974.mkv', '2026-12-05');
  const path = '/0:/Films/';
  const index = await indexCatalogFolder(classifyFolderContents(collection.name, [nested], path),
    [nested], async () => [film], () => false);
  const [first] = studioLibrary([collection, video('Orbit.2026.mkv', '2026-11-01')], {[path]: index});
  expect(first.item).toMatchObject({name: film.name, _parentPath: path + 'Classics/'});
  expect(first.upload).toBe(Date.parse('2026-12-05'));
});
