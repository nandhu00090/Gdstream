import {catalogDiff, titleKeys, titleNotice} from '../src/libraryNotifications';
import type {StudioEntry} from '../src/components/studioCatalog';

jest.mock('@react-native-async-storage/async-storage', () => ({}));
const movie = (name: string, upload = 1): StudioEntry => ({
  key: name, upload, series: false, episodes: [], item: {name, id: 'drive-' + name, _parentPath: '/0:/'},
});

it('seeds silently, ignores reordering, metadata and temporary omissions, and bundles one newest card', () => {
  const original = movie('First.mkv');
  const baseline = catalogDiff(null, [original]);
  expect(baseline.added).toEqual([]);
  expect(catalogDiff('invalid', [original]).added).toEqual([]);
  const newest = movie('Third.mkv', 3);
  const sync = catalogDiff(baseline.snapshot, [movie('Second.mkv', 2), {...original, key: 'renamed'}, newest]);
  expect(sync.added.map(entry => entry.key)).toEqual(['Third.mkv', 'Second.mkv']);
  const notice = titleNotice(sync.added, {title: 'Third', year: '2026', quality: '4K • DV',
    image: 'https://image.tmdb.org/t/p/original/poster.jpg?token=fixture'});
  expect(notice).toEqual([titleKeys(newest)[0], '2 new titles added', 'Third • 2026 • 4K • DV', '/poster.jpg']);
  const partial = catalogDiff(sync.snapshot, [original]);
  expect(catalogDiff(partial.snapshot, [newest, original]).added).toEqual([]);
  expect(sync.snapshot).not.toContain('First.mkv');
});

it('uses paths if no ID exists and deduplicates episodes and editions', () => {
  const file = {name: 'Pilot.mkv', _parentPath: '/0:/A/'};
  const series = {...movie('Show'), item: file, series: true, episodes: [file]};
  const seeded = catalogDiff(null, [series]);
  const another = {...series, item: {...file, _parentPath: '/0:/B/'}, episodes: []};
  const diff = catalogDiff(seeded.snapshot, [another, {...series, episodes: [...series.episodes, movie('Second.mkv').item]}]);
  expect(diff.added).toEqual([another]);
  expect(titleNotice(diff.added, {title: 'Show', image: 'https://example.invalid/file'})[3]).toBe('');
});

it('resolves a push for a promoted movie folder using the original Drive folder selector', () => {
  const folder = movie('Film');
  const film = movie('Film.1080p.mkv');
  film.item._folderId = folder.item.id;
  expect(titleKeys(film)[0]).toBe(titleKeys(folder)[0]);
});
