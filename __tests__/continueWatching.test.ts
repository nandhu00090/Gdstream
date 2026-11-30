import {archiveRows, resolveContinueWatching, watchRecord} from '../continueWatching';
jest.mock('@react-native-async-storage/async-storage', () => ({}));

const base = 'https://worker.example';
const parent = '/0:/Tamil%20movies/';
const old = 'http://127.0.0.1:1111/zip/old/';
const fresh = 'http://127.0.0.1:2222/zip/new/';
test.each([
  ['Osthe.iso', 'DVD Main.vob', {selectedTitleId: '2', vobGroup: '01'}, 'dvd_iso'],
  ['Vaanam.iso', 'Main Movie.m2ts', {playlistId: '00800.MPLS'}, 'bluray_iso'],
  ['Series.zip', 'episode.mkv', {archiveEntryPath: 'S02/episode.mkv'}, 'zip'],
  ['Series.rar', 'episode.mkv', {archiveEntryPath: 'S02/episode.mkv'}, 'rar'],
] as const)('%s re-registers the saved title/member using the durable outer path', async (name, inner, selector, type) => {
  const outer = {name, size: 4_000_000_000};
  const raw = {name: inner, ...selector, isZipEntry: true, link: old + inner};
  const [file] = archiveRows([raw], outer, parent, 'https://old-origin/download.aspx?token=secret');
  const row = watchRecord(file, parent, base, {poster: 'art'}, 29.123, 60, 1)!;
  expect(row).toMatchObject({mediaType: type, sourceSize: outer.size, positionMs: 29123, posterUrl: 'art'});
  expect(JSON.stringify(row)).not.toMatch(/127\.0\.0\.1|secret/);
  const target = {...raw, link: fresh + inner};
  const entries = type === 'zip' || type === 'rar' ? [{...target, archiveEntryPath: 'S01/episode.mkv', link: 'wrong'}, target] : [target];
  const scan = jest.fn(async () => JSON.stringify(entries));
  const resolved = await resolveContinueWatching(row, base, scan);
  expect(scan).toHaveBeenCalledWith(base + parent + name + '#name=' + name, outer.size);
  expect(resolved.link).toBe(target.link);
});
test('direct resume restores a nested file without an index or an expired redirect', async () => {
  const row = watchRecord({name: 'Show.S02E01.mp4', link: 'https://cdn/download?sig=old'}, parent, base, {}, 45, 64, 2)!;
  const scan = jest.fn();
  expect(await resolveContinueWatching(row, base, scan)).toMatchObject({link: base + parent + 'Show.S02E01.mp4'});
  expect(scan).not.toHaveBeenCalled();
  expect(row.isSeries).toBe(true);
});
test('a missing saved path cannot resolve to another episode with the same basename', async () => {
  const [file] = archiveRows([{name: 'e.mkv', isZipEntry: true, archiveEntryPath: 'S02/e.mkv'}],
    {name: 'Series.zip'}, parent, base);
  const row = watchRecord(file, parent, base, {}, 5, 10, 2)!;
  await expect(resolveContinueWatching(row, base, async () => JSON.stringify([
    {name: 'e.mkv', archiveEntryPath: 'S01/e.mkv', link: fresh},
  ]))).rejects.toThrow('could not be identified');
});

test('an archive watched from a downloaded copy keeps its catalog path for reinstall', () => {
  const [episode] = archiveRows([{name: 'Ep.mkv', isZipEntry: true, archiveEntryPath: 'S1/Ep.mkv'}],
    {name: 'Series.zip'}, parent, 'file:///private/downloads/Series.zip');
  expect(watchRecord(episode, parent, base, {}, 10, 60, 3)?.filePath).toBe(parent + 'Series.zip');
});
