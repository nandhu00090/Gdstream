import { DeviceHdrCaps, dvProfileFromTag, formatChoices, formatOptions, hdrPlaybackRoute, needsProfile5Copy, resumeFormat } from '../hdrRouting';
import { parseMediaFilename } from '../mediaClassification';

const none: DeviceHdrCaps = {dv: false, hdr10: false, hdr10Plus: false, hlg: false};
const dual = {hasDV: true, hasHDR10: true};

test.each([
  ['dvhe.05.06', 5, true],
  ['dvh1.05', 5, true],
  ['DoVi.P5', 5, true],
  ['Dolby.Vision.Profile.5', 5, true],
  ['DV-only', undefined, true],
  ['dvhe.08.06', 8, false],
  ['DoVi.P8', 8, false],
  ['DV.P7', 7, false],
  ['DV.HDR10+', undefined, false],
  ['DV.HLG', undefined, false],
  ['HLG', undefined, false],
  ['HDR10', undefined, false],
  ['SDR', undefined, false],
] as const)('selects the decoder fallback for %s', (tag, profile, copy) => {
  const flags = parseMediaFilename('Movie.' + tag + '.mkv');
  expect(flags.dvProfile).toBe(profile);
  expect(needsProfile5Copy(flags)).toBe(copy);
});

test('a channel count does not override the hybrid base layer', () => {
  expect(dvProfileFromTag('Movie.DV.5.1.HDR10')).toBeUndefined();
  expect(needsProfile5Copy({...dual, dvProfile: -1})).toBe(false);
  expect(needsProfile5Copy({hasDV: true, dvProfile: -1})).toBe(true);
});

test.each([
  [{...none, dv: true, hdr10: true}, 'choose'],
  [{...none, dv: true, hdr10Plus: true}, 'choose'],
  [{...none, hdr10: true}, 'hdr'],
  [{...none, hdr10Plus: true}, 'hdr'],
  [{...none, dv: true}, 'dv'],
] as const)('routes dual-format titles using supported outputs %j', (caps, mode) => {
  expect(hdrPlaybackRoute(dual, caps).mode).toBe(mode);
});

test('unsupported formats fall back to tone mapping and native SDR stays playable', () => {
  for (const flags of [dual, {hasDV: true}, {hasHDR10Plus: true}, {hasHLG: true}, {hasHDR10: true}]) {
    expect(hdrPlaybackRoute(flags, none).mode).toBe('force_sdr');
  }
  expect(hdrPlaybackRoute({hasDV: true}, {...none, hdr10: true}).mode).toBe('force_sdr');
  expect(hdrPlaybackRoute({hasHDR: true}, {...none, hdr10: true})).toEqual({mode: 'hdr'});
  expect(hdrPlaybackRoute({hasHDR: true, hasHLG: true}, {...none, hlg: true})).toEqual({mode: 'hdr', hdrLabel: 'HLG'});
  expect(hdrPlaybackRoute({}, none)).toEqual({mode: 'sdr'});
});

test('HDR waits for the Android probe and bracketed release tags identify the HDR10+ fallback', () => {
  const flags = parseMediaFilename('Movie.2025.[DV.HDR10+].mkv');
  expect(flags.hasHDR10Plus).toBe(true);
  expect(hdrPlaybackRoute(flags, undefined)).toEqual({mode: 'wait'});
  expect(hdrPlaybackRoute(flags, null)).toEqual({mode: 'choose', hdrLabel: 'HDR10+'});
  expect(hdrPlaybackRoute({}, undefined)).toEqual({mode: 'sdr'});
});

test('only Android offers mpv and resume respects the new display and format', () => {
  expect(formatChoices({mode: 'choose'}, true)).toEqual(['dv', 'hdr', 'force_sdr']);
  expect(formatChoices({mode: 'choose'}, false)).toEqual(['dv', 'hdr']);
  expect(formatChoices({mode: 'hdr'}, true)).toEqual(['hdr', 'force_sdr']);
  expect(resumeFormat({mode: 'choose'}, 'force_sdr')).toBe('force_sdr');
  expect(resumeFormat({mode: 'sdr'}, 'force_sdr')).toBe('sdr');
  expect(resumeFormat({mode: 'hdr'}, 'dv')).toBe('hdr');
  expect(resumeFormat({mode: 'force_sdr'}, 'hdr')).toBe('force_sdr');
});

test.each([
  ['DV.P5', ['Dolby Vision', 'SDR (Tone-Mapped)']],
  ['DoVi.P8', ['Dolby Vision', 'SDR (Tone-Mapped)']],
  ['HDR10', ['HDR10', 'SDR (Tone-Mapped)']],
  ['HDR10+', ['HDR10+', 'SDR (Tone-Mapped)']],
  ['HLG', ['HLG', 'SDR (Tone-Mapped)']],
  ['DV.HDR10+', ['Dolby Vision', 'HDR10+', 'SDR (Tone-Mapped)']],
  ['SDR', []],
] as const)('Android launch and settings offer the available formats for %s', (tag, expected) => {
  const route = hdrPlaybackRoute(parseMediaFilename('Film.2160p.' + tag + '.mkv'),
    {dv: true, hdr10: true, hdr10Plus: true, hlg: true});
  expect(formatOptions(route, true).map(item => item.label)).toEqual(expected);
});

test('HDR10+ falls back to a supported HDR10 base and a non-HDR display gets only tone mapping', () => {
  const flags = {hasHDR10Plus: true};
  expect(formatOptions(hdrPlaybackRoute(flags, {...none, hdr10: true}), true)[0].label).toBe('HDR10');
  expect(formatOptions(hdrPlaybackRoute(flags, none), true).map(item => item.mode)).toEqual(['force_sdr']);
});
