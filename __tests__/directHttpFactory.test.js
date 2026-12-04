const fs = require('fs');

test('direct progressive playback applies the native OkHttp policy to the factory that creates the media source', () => {
  const java = fs.readFileSync(require.resolve(
    'react-native-video/android/src/main/java/com/brentvatne/exoplayer/ReactExoplayerView.java'), 'utf8');
  const build = java.split('private MediaSource buildMediaSource(')[1].split('return mediaSource;')[0];
  expect(build).toMatch(/archiveHttp = [^;]*getMethod\("archiveHttp", String\.class, java\.util\.Map\.class, int\.class, long\.class\)\s*\.invoke\(null, uri\.toString\(\),/);
  expect(build).toMatch(/case CONTENT_TYPE_OTHER:\s*if \(archiveHttp != null\) \{\s*mediaSourceFactory = new ProgressiveMediaSource\.Factory\(archiveHttp\.first, gdArchiveExtractors\(uri\)\);\s*break;/);
  expect(build).toMatch(/MediaSource mediaSource = mediaSourceFactory\s*\.setDrmSessionManagerProvider\([^)]*\)\s*\.setLoadErrorHandlingPolicy\(\s*archiveHttp != null \? archiveHttp\.second : [^;]*?\)\s*\.createMediaSource\(mediaItem\)/);
});
