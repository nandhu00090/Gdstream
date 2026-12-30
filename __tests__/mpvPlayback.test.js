/** @jest-environment node */
const fs = require('node:fs');
const session = fs.readFileSync('android/app/src/main/java/com/gdstream/MpvSession.kt', 'utf8');
const bridge = fs.readFileSync('android/app/src/main/cpp/mpv_bridge.cpp', 'utf8');

const options = Object.fromEntries(
  [...session.matchAll(/option\("([^"]+)", "([^"]+)"\)/g)].map(([, key, value]) => [key, value]),
);

test('Force SDR requests direct hardware frames and keeps libplacebo in charge of output', () => {
  expect(options).toMatchObject({
    profile: 'fast', vo: 'gpu-next', 'gpu-api': 'opengl', 'gpu-context': 'android',
    hwdec: 'mediacodec', deband: 'no', 'hdr-compute-peak': 'no',
    'target-prim': 'bt.709', 'target-trc': 'bt.1886', 'target-peak': '203',
    'tone-mapping': 'spline', 'tone-mapping-spline-contrast': '0.4',
  });
  expect(session).toContain('Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE');
});

test('network caching cannot extend the read-ahead or donate spare bytes to history', () => {
  expect(options).toMatchObject({
    'demuxer-max-bytes': '32MiB', 'demuxer-max-back-bytes': '16MiB',
    'demuxer-donate-buffer': 'no', 'demuxer-readahead-secs': '15', 'cache-secs': '15',
  });
});

test('mpv reports observed decoder state and frame counters on startup, interval and track switches', () => {
  expect(bridge).toContain('mpv_observe_property');
  expect(bridge).toContain('MPV_EVENT_PROPERTY_CHANGE');
  expect(bridge).toContain('"vid", "aid", "sid"');
  expect(session).toContain('property("hwdec-current")');
  expect(session).toContain('logDeferred("MPV_STATS"');
  for (const reason of ['start', 'periodic', 'track-change']) expect(session).toContain(`"${reason}"`);
  const stats = session.split('val STATS_PROPERTIES = listOf(')[1].split(')')[0];
  for (const key of ['vo-configured', 'gpu-api', 'video-params/pixelformat', 'estimated-vf-fps',
    'frame-drop-count', 'vo-delayed-frame-count']) expect(stats).toContain(`"${key}"`);
  expect(stats).not.toMatch(/path|url|filename|title|headers|http-|options\//i);
});
