import {episodeDisplayTitle, lockHintTimer} from '../src/components/playerControls';

describe('Tap to Unlock', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('appears immediately and starts hiding after exactly 2.5 seconds', () => {
    const visible = jest.fn();
    const timer = lockHintTimer(visible);
    timer.reveal();
    expect(visible.mock.calls).toEqual([[true]]);
    jest.advanceTimersByTime(2499);
    expect(visible).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    expect(visible).toHaveBeenLastCalledWith(false);
  });

  test('a tap restarts the interval, a hidden hint can wake, and unlock cancels pending work', () => {
    const visible = jest.fn();
    const timer = lockHintTimer(visible);
    timer.reveal();
    jest.advanceTimersByTime(2000);
    timer.reveal();
    jest.advanceTimersByTime(2499);
    expect(visible.mock.calls).toEqual([[true], [true]]);
    jest.advanceTimersByTime(1);
    timer.reveal();
    timer.cancel();
    jest.advanceTimersByTime(5000);
    expect(visible.mock.calls).toEqual([[true], [true], [false], [true]]);
  });
});

test.each([
  ['Show.S01E05.2160p.HS.WEB-DL.Multi.DDP5.1.mkv', 'The Arrival', 'S01E05 • The Arrival'],
  ['Show.S01E05.2160p.HS.WEB-DL.Multi.DDP5.1.mkv', '', 'S01E05 • Episode 5'],
  ['Show.2x07.The.Long.Night.1080p.WEBRip.mp4', '', 'S02E07 • The Long Night'],
  ['Episode 3 - A New Home [720p].mkv', '', 'S04E03 • A New Home'],
  ['unsorted-release.mkv', '', 'S04E02 • Episode 2'],
])('formats %s with metadata %s', (name, title, expected) => {
  expect(episodeDisplayTitle(name, title, 4, 2)).toBe(expected);
});
