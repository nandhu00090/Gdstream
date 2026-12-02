import {playerTrackLabel} from '../src/components/playerTrackLabel';

test('audio combines full language, decoded format, channel layout and bitrate', () => {
  expect(playerTrackLabel({language: 'ta-IN', type: 'audio/eac3', channelCount: 6, bitrate: 192000,
    title: 'TA • Default'}, 0, true)).toBe('Tamil • DD+ 5.1 ch • 192k');
  expect(playerTrackLabel({language: 'eng', type: 'audio/eac3-joc', bitrate: 768000}, 1, true))
    .toBe('English • DD+ Atmos • 768k');
});

test('subtitles use the original cue codec, flags and language; unknown tracks retain a useful label', () => {
  expect(playerTrackLabel({language: 'may', type: 'application/x-media3-cues', codecs: 'application/pgs'}, 0, false))
    .toBe('Malay • PGS');
  expect(playerTrackLabel({language: 'en', type: 'application/x-subrip', forced: true}, 0, false))
    .toBe('English • Forced • SRT');
  expect(playerTrackLabel({language: 'und', title: 'Commentary'}, 2, true)).toBe('Audio 3 • Commentary');
});

test('only unambiguous MediaInfo language matches supply missing details', () => {
  expect(playerTrackLabel({title: 'MS • Default', type: 'application/pgs'}, 1, false)).toBe('Malay • PGS');
  const subs = [{language: 'Thai', format: 'ASS'}];
  expect(playerTrackLabel({language: 'th'}, 3, false, subs)).toBe('Thai • ASS');
  expect(playerTrackLabel({language: 'th'}, 3, false, [...subs, {language: 'Thai', format: 'PGS'}])).toBe('Thai');
});
