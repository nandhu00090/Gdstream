import {groupEpisodeVersions, seasonProfiles} from '../src/components/episodeVersions';

jest.mock('@react-native-async-storage/async-storage', () => ({}));

const group = (files: any[], preferences = {}) =>
  groupEpisodeVersions(files, 'Hunt', 1, '/0:/Hunt/', preferences, {});
const release = (episode: number, quality: string, size: number, season = 1) => ({
  name: 'Hunt.S0' + season + 'E0' + episode + '.' + quality + '.mkv', size,
});

test('release signatures follow different sizes across episodes and fall back without losing the preferred tier', () => {
  const files = [1, 2, 3].flatMap(n => [
    release(n, '2160p.WEB-DL.HEVC', 500),
    release(n, '1080p.WEB-DL.x264-A', 100 * n),
    ...(n === 2 ? [] : [release(n, '1080p.WEB-DL.x264-B', 210)]),
  ]);
  const groups = group([...files, files[0]]);
  expect(groups.map(row => row.versions.length)).toEqual([3, 2, 3]);
  const profiles = seasonProfiles(groups, {});
  expect(profiles.get(1)).toHaveLength(3);
  const preferred = profiles.get(1)!.find(file => file.name.endsWith('-B.mkv'));
  const selected = group(files, {[preferred._episodeScope]: preferred._episodeProfile});
  expect(selected.map(row => row.file.name)).toEqual([files[2].name, files[3].name, files[7].name]);
  expect(files[0]).not.toHaveProperty('_editionGroup');
});

test('orders encodes by resolution then bitrate and size, retaining duplicate resolution options', () => {
  const files = [
    {...release(1, '1080p.WEB-DL.HEVC.1', 100), videoBitrateMbps: 6},
    {...release(1, '1080p.WEB-DL.HEVC.2', 90), videoBitrateMbps: 9},
    {...release(1, '1080p.WEB-DL.HEVC.3', 110), videoBitrateMbps: 6},
    release(1, '2160p.WEB-DL.HEVC', 50),
  ];
  const groups = group(files);
  expect(groups[0].versions.map(file => file.size)).toEqual([50, 90, 110, 100]);
  expect(seasonProfiles(groups, {}).get(1)).toHaveLength(4);
});

test('different single releases across episodes need no picker and season choices stay independent', () => {
  const files = [release(1, '1080p', 2), release(2, '720p', 1), release(1, '1080p', 2, 2), release(1, '2160p', 6, 2)];
  const groups = group(files);
  expect(groups.map(g => [g.season, g.episode])).toEqual([[1, 1], [1, 2], [2, 1]]);
  expect(seasonProfiles(groups, {}).has(1)).toBe(false);
  const first = groups[0].file;
  const selected = group(files, {[first._episodeScope]: first._episodeProfile});
  expect(selected[2].file.name).toBe(files[3].name);
});
