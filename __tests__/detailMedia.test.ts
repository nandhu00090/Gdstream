import {videoMetrics} from '../src/components/detailMedia';

test('uses the numeric video track rate or the rate in a cached codec label', () => {
  expect(videoMetrics({videoCodec: 'HEVC @ 27.8 Mbps', videoBitrateMbps: 28.3}))
    .toEqual({codec: 'HEVC', mbps: 28.3, label: '28.3 Mbps'});
  expect(videoMetrics({videoCodec: 'AVC @ 8400 kbps'})).toEqual({codec: 'AVC', mbps: 8.4, label: '8.4 Mbps'});
  expect(videoMetrics({videoCodec: 'AVC @ 640 kbps', videoBitrateMbps: 0}).label).toBe('640 kbps');
  expect(videoMetrics({videoCodec: 'MPEG-2'})).toEqual({codec: 'MPEG-2', mbps: 0, label: '—'});
});

test('archive size, runtime and a legacy overall rate cannot populate a missing video-track rate', () => {
  const entry = {totalBytes: 5_170_000_000, durationSec: 35 * 60, overallBitrateMbps: 19.7, videoCodec: 'HEVC'};
  expect(videoMetrics(entry)).toEqual({codec: 'HEVC', mbps: 0, label: '—'});
  expect(videoMetrics({...entry, videoBitrateMbps: 17}).mbps).toBe(17);
});
