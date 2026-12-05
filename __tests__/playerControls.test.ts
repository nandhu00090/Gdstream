import {episodeDisplayTitle} from '../src/components/playerControls';

test.each([
  ['Show.S01E05.2160p.HS.WEB-DL.Multi.DDP5.1.mkv', 'The Arrival', 'S01E05 • The Arrival'],
  ['Show.S01E05.2160p.HS.WEB-DL.Multi.DDP5.1.mkv', '', 'S01E05 • Episode 5'],
  ['Show.2x07.The.Long.Night.1080p.WEBRip.mp4', '', 'S02E07 • The Long Night'],
  ['Episode 3 - A New Home [720p].mkv', '', 'S04E03 • A New Home'],
  ['unsorted-release.mkv', '', 'S04E02 • Episode 2'],
])('formats %s with metadata %s', (name, title, expected) => {
  expect(episodeDisplayTitle(name, title, 4, 2)).toBe(expected);
});
