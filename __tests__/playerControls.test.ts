import {episodeDisplayTitle, episodeTrayTags, watchTrayQuality, watchTrayTags} from '../src/components/playerControls';

test.each([
  ['Show.S01E05.2160p.HS.WEB-DL.Multi.DDP5.1.mkv', 'The Arrival', 'S01E05 • The Arrival'],
  ['Show.S01E05.2160p.HS.WEB-DL.Multi.DDP5.1.mkv', '', 'S01E05 • Episode 5'],
  ['Show.2x07.The.Long.Night.1080p.WEBRip.mp4', '', 'S02E07 • The Long Night'],
  ['Episode 3 - A New Home [720p].mkv', '', 'S04E03 • A New Home'],
  ['unsorted-release.mkv', '', 'S04E02 • Episode 2'],
])('formats %s with metadata %s', (name, title, expected) => {
  expect(episodeDisplayTitle(name, title, 4, 2)).toBe(expected);
});

test('episode metadata uses calendar dates and compact durations without empty separators', () => {
  expect(episodeTrayTags(2, 2, '2023-10-12', 52).join(' • ')).toBe('S2 E02 • 12 Oct 2023 • 52m');
  expect(episodeTrayTags(1, 4, undefined, 65)).toEqual(['S1 E04', '1h 05m']);
  expect(episodeTrayTags(0, 104, '2024-02-29')).toEqual(['S0 E104', '29 Feb 2024']);
  expect(episodeTrayTags(2, 2, '2023-02-29', NaN)).toEqual(['S2 E02']);
});

test('Watch Next shows up to three distinct genres, falls back to year and resolves quality across editions and episodes', () => {
  expect(watchTrayTags([' Drama ', '', 'Drama', 'Family', 'Fantasy', 'Action'], '2026')).toEqual(['Drama', 'Family', 'Fantasy']);
  expect(watchTrayTags([], '2026')).toEqual(['2026']);
  expect(watchTrayTags()).toEqual([]);
  expect(watchTrayQuality({name: 'Show'}, [{name: 'E01.1080p.mkv'}, {name: 'E02.mkv'}], {'E02.mkv': {resolution: '2160p'}})).toBe('4K');
  expect(watchTrayQuality({name: 'Movie', _versions: [{name: 'Movie.720p.mkv'}, {name: 'UHD.mkv', mediaInfo: {resolution: '4K UHD'}}]}, [], {})).toBe('4K');
  expect(watchTrayQuality({name: 'Movie.mkv'}, [], {})).toBeUndefined();
});
