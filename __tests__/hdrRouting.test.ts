import { DeviceHdrCaps, hdrPlaybackRoute } from '../hdrRouting';
import { parseMediaFilename } from '../mediaClassification';

const none: DeviceHdrCaps = {dv: false, hdr10: false, hdr10Plus: false, hlg: false};
const dual = {hasDV: true, hasHDR10: true};

test.each([
  [{...none, dv: true, hdr10: true}, 'choose'],
  [{...none, dv: true, hdr10Plus: true}, 'choose'],
  [{...none, hdr10: true}, 'hdr'],
  [{...none, hdr10Plus: true}, 'hdr'],
  [{...none, dv: true}, 'dv'],
] as const)('routes dual-format titles using supported outputs %j', (caps, mode) => {
  expect(hdrPlaybackRoute(dual, caps)).toEqual({mode});
});

test('each unsupported format gets its own notice and SDR stays playable', () => {
  expect(hdrPlaybackRoute(dual, none)).toEqual({mode: 'blocked', notice: 'DV and HDR are not supported on your device'});
  expect(hdrPlaybackRoute({hasDV: true}, {...none, hdr10: true})).toEqual({mode: 'blocked', notice: 'Dolby Vision is not supported on your device'});
  expect(hdrPlaybackRoute({hasHDR10Plus: true}, {...none, hlg: true})).toEqual({mode: 'blocked', notice: 'HDR10 / HDR10+ is not supported on your device'});
  expect(hdrPlaybackRoute({hasHDR: true}, {...none, hdr10: true})).toEqual({mode: 'hdr'});
  expect(hdrPlaybackRoute({hasHDR: true, hasHLG: true}, {...none, hlg: true})).toEqual({mode: 'sdr'});
  expect(hdrPlaybackRoute({}, none)).toEqual({mode: 'sdr'});
});

test('HDR waits for the Android probe and bracketed release tags identify the HDR10+ fallback', () => {
  const flags = parseMediaFilename('Movie.2025.[DV.HDR10+].mkv');
  expect(flags.hasHDR10Plus).toBe(true);
  expect(hdrPlaybackRoute(flags, undefined)).toEqual({mode: 'wait'});
  expect(hdrPlaybackRoute(flags, null)).toEqual({mode: 'choose'});
  expect(hdrPlaybackRoute({}, undefined)).toEqual({mode: 'sdr'});
});
