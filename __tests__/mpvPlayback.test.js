/** @jest-environment node */
const fs = require('node:fs');
const session = fs.readFileSync('android/app/src/main/java/com/gdstream/MpvSession.kt', 'utf8');
const bridge = fs.readFileSync('android/app/src/main/cpp/mpv_bridge.cpp', 'utf8');

const options = Object.fromEntries(
  [...session.matchAll(/option\("([^"]+)", "([^"]+)"\)/g)].map(([, key, value]) => [key, value]),
);

test('Force SDR defaults to direct hardware frames and keeps libplacebo in charge of output', () => {
  expect(options).toMatchObject({
    profile: 'fast', vo: 'gpu-next', 'gpu-api': 'opengl', 'gpu-context': 'android',
    hwdec: 'mediacodec', deband: 'no', 'hdr-compute-peak': 'yes',
    'target-prim': 'bt.709', 'target-trc': 'bt.1886', 'target-peak': '100',
    'tone-mapping': 'spline', 'tone-mapping-spline-contrast': '0.4',
  });
  expect(session).toContain('Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE');
});

test('mpv checks the selected video profile before opening the decoder and always resumes loading', () => {
  expect(bridge).toContain('mpv_hook_add(player, 2, "on_loaded", 0)');
  expect(bridge).toContain('mpv_hook_continue(s->player, s->load_hook)');
  expect(session).toContain('7 -> configureDecoder()');
  const hook = session.split('private fun configureDecoder()')[1].split('private fun fileLoaded()')[0];
  expect(hook).toContain('property("current-tracks/video/dolby-vision-profile")');
  expect(hook).toContain('if (profile != null && profile > 0) profile == 5 else profile5Hint');
  expect(hook).toMatch(/if \(copy\) \{[\s\S]*set\("hwdec", "mediacodec-copy"\)[\s\S]*set\("hdr-compute-peak", "no"\)/);
  expect(hook).toMatch(/finally \{[\s\S]*MpvNative.continueLoad\(handle\)/);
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
    'current-tracks/video/dolby-vision-profile', 'video-params/colormatrix', 'video-out-params/colormatrix',
    'target-peak', 'hdr-compute-peak', 'frame-drop-count', 'vo-delayed-frame-count']) expect(stats).toContain(`"${key}"`);
  expect(stats).not.toMatch(/path|url|filename|title|headers|http-|options\//i);
});

test('the outgoing RNV view cancels pending init and releases its player before mpv can take over', () => {
  const view = fs.readFileSync(require.resolve(
    'react-native-video/android/src/main/java/com/brentvatne/exoplayer/ReactExoplayerView.java'), 'utf8');
  const module = fs.readFileSync('android/app/src/main/java/com/gdstream/VideoPlayerModule.kt', 'utf8');
  expect(view).toMatch(/Thread releaseForMpv\(\)[\s\S]*getPlaybackLooper\(\).getThread\(\);\s*cleanUpResources\(\);\s*return playback/);
  const handoff = module.split('fun releaseExoForMpv(')[1].split('@ReactMethod')[0];
  expect(handoff).toMatch(/runOnUiThread[\s\S]*findView\(root, nativeId\)[\s\S]*view.releaseForMpv\(\)[\s\S]*playback.join\(3000\)[\s\S]*playback.isAlive/);
  expect(handoff).not.toContain('stopArchivePlayback');
});

test('native end-file failures preserve mpv status and a fixed error description without logging raw input', () => {
  expect(bridge).toContain('end->error < 0 ? end->error');
  expect(bridge).toContain('mpv_error_string(code)');
  expect(session).toContain('requireSuccess("end-file", event)');
  expect(session).toContain('putString("reason", reason)');
  expect(session).not.toMatch(/fail\(error.message|mpv_request_log_messages/);
});
