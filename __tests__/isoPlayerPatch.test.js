const { patchIsoPlayer } = require('../scripts/patch-iso-player');

test('native ISO policy hooks are idempotent and fail loudly if upstream method signatures change', () => {
  const source = `    private class RNVLoadControl
    public RNVLoadControl(DefaultAllocator allocator, BufferConfig config)
                    -1,
                    true,
                source.getBufferConfig()
        );
    .setLoadControl(loadControl)
    private void initializePlayerSource(Source runningSource) {
        MediaSource mediaSource = Objects.requireNonNullElse(mediaSourceWithAds, videoSource);
    }
    private void releasePlayer() {
    }
    public void onPlayerError(@NonNull PlaybackException e) {
    }
    private ArrayList<Track> getBasicTextTrackInfo() {
    }
    private void selectTextTrackInternal(String type, String value) {
    }
    private ArrayList<Track> getTextTrackInfo() {
    }
    private ArrayList<Track> getAudioTrackInfo() {
    }
    private ArrayList<Track> getBasicAudioTrackInfo() {
    }
    public void setSelectedTrack(int trackType, String type, String value) {
    }
    config.setDisableDisconnectError(this.disableDisconnectError);
    case CONTENT_TYPE_OTHER:
    config.buildLoadErrorHandlingPolicy(source.getMinLoadRetryCount())
    : DefaultLoadControl.DEFAULT_BUFFER_FOR_PLAYBACK_MS ,
new ProgressiveMediaSource.Factory(assetDataSourceFactory)
new ProgressiveMediaSource.Factory(
                            mediaDataSourceFactory
                    )
new ProgressiveMediaSource.Factory(
                            RNVSimpleCache.INSTANCE.getCacheFactory(buildHttpDataSourceFactory(true))
                    )`;
  const patched = patchIsoPlayer(source);
  expect(patchIsoPlayer(patched)).toBe(patched);
  expect(patched).toContain('attachIsoPolicy(runningSource);');
  expect(patched).toContain('if (recoverIsoAudio(e)) return;');
  expect(patched.match(/getMethod\("attachDiscSubtitles"/g)).toHaveLength(1);
  expect(patched).toContain('player, exoPlayerView.getPlayerView().getSubtitleView()');
  expect(patched).toContain('gdDiscSubtitles.close();');
  expect(patched).toMatch(/C\.LENGTH_UNSET,[^\n]*\n\s+true, \/\/ Load to the time minimum/);
  expect(patched).not.toContain('gdDiscBufferTarget');
  expect(patched).toContain('bindAudioPlayer');
  expect(patched).toContain('player, themedReactContext, audioTrackType, audioTrackValue');
  expect(patched).not.toContain('gdRecoverExternalAudio');
  expect(patched).toContain('releasePlayerResources');
  expect(patched).toContain(': 2000');
  expect(patched.match(/getMethod\("audioTrackCatalog"/g)).toHaveLength(2);
  expect(patched).toContain('getMethod("selectAudioTrackFromCatalog"');
  expect(patched.match(/getMethod\("textTrackCatalog"/g)).toHaveLength(2);
  expect(patched).toContain('getMethod("selectTextTrackFromCatalog"');
  expect(patched).toContain('setSelectedTrack(C.TRACK_TYPE_TEXT, type, value);');
  expect(patched.match(/gdArchiveExtractors\(uri\)/g)).toHaveLength(4);
  expect(patched).toContain('getMethod("archiveExtractors", String.class, long.class, Object.class)');
  expect(patched).toContain('source.getMinLoadRetryCount(), gdDiscStartPositionMs()');
  expect(() => patchIsoPlayer('incompatible dependency')).toThrow('anchor missing');
});

test('the installed primary player dispatches registered Blu-ray discs and keeps the ordinary time-first allocator', () => {
  const java = require('fs').readFileSync(require.resolve(
    'react-native-video/android/src/main/java/com/brentvatne/exoplayer/ReactExoplayerView.java'), 'utf8');
  const constructor = java.split('public RNVLoadControl(')[1].split('runtime = Runtime.getRuntime()')[0];
  expect(constructor).toMatch(/super\(allocator,[\s\S]*C\.LENGTH_UNSET,[^\n]*\n\s+true,/);
  expect(java).toContain('.setLoadControl(gdLoadControl(source.getUri(), allocator, loadControl))');
  const discPolicy = java.split('LoadControl gdLoadControl(')[1].split('private class RNVLoadControl')[0];
  expect(discPolicy).toContain('"127.0.0.1".equals(uri.getHost())');
  expect(discPolicy).toContain('.getMethod("bluRayLoadControl", String.class, DefaultAllocator.class).invoke(null, uri.toString(), allocator)');
  expect(discPolicy).toContain('if (disc != null) return (androidx.media3.exoplayer.LoadControl) disc;');
  expect(java).toContain('gdDiscStartPositionMs(), gdIsoPolicy)');
  expect(discPolicy).toContain('return regular;');
  expect(java).not.toContain('gdDiscBufferTarget(');
});

test('the installed player applies the disc start before prepare and wires the progressive retry policy', () => {
  const java = require('fs').readFileSync(require.resolve(
    'react-native-video/android/src/main/java/com/brentvatne/exoplayer/ReactExoplayerView.java'), 'utf8');
  const init = java.split('private void initializePlayerSource(Source runningSource)')[1].split('player.prepare();')[0];
  expect(init).toContain('player.setMediaSource(mediaSource, runningSource.getStartPositionMs());');
  expect(java).toMatch(/setLoadErrorHandlingPolicy\(\s*archiveHttp != null \? archiveHttp\.second/);
});

test('the installed Android PlayerView retains its picture behind the transparent shutter', () => {
  const kotlin = require('fs').readFileSync(require.resolve(
    'react-native-video/android/src/main/java/com/brentvatne/exoplayer/ExoPlayerView.kt'), 'utf8');
  const init = kotlin.split('PlayerView(context).apply {')[1].split('\n    }')[0];
  expect(init).toContain('setShutterBackgroundColor(Color.TRANSPARENT)');
  expect(init).toContain('setKeepContentOnPlayerReset(true)');
});

const {patchPlayerLifecycle} = require('../scripts/patch-player-lifecycle');
const installedPlayer = require('fs').readFileSync(require.resolve(
  'react-native-video/android/src/main/java/com/brentvatne/exoplayer/ReactExoplayerView.java'), 'utf8');

test('prepare the unbound builder off the UI thread, bind only the latest live source on the application looper', () => {
  expect(patchPlayerLifecycle(installedPlayer)).toBe(installedPlayer);
  expect(() => patchPlayerLifecycle('upstream changed')).toThrow('anchor');
  const build = installedPlayer.split('private ExoPlayer.Builder prepareBuilder(')[1].split('private void gdInitError')[0];
  expect(build).toContain('new RNVLoadControl(');
  expect(build).toContain('.setLooper(mainHandler.getLooper())');
  expect(build).not.toMatch(/\.build\(\)|exoPlayerView\.|\bplayer\./);
  const init = installedPlayer.split('private void initializePlayer()')[1].split('public void getCurrentPosition')[0];
  expect(init).toMatch(/GD_PREPARE\.execute[\s\S]*prepareBuilder\(runningSource\)[\s\S]*mainHandler\.post\([\s\S]*generation != gdInitGeneration[\s\S]*initializePlayerCore\(this, builder\)/);
  expect(init).toMatch(/mainRunnable = [\s\S]*viewHasDropped \|\| generation != gdInitGeneration \|\| player == null[\s\S]*initializePlayerSource\(runningSource\)/);
  expect(installedPlayer).toMatch(/public void clearSrc\(\) \{\s*\+\+gdInitGeneration;/);
  expect(installedPlayer).not.toContain('while (player == null)');
  expect(init).not.toContain('newSingleThreadExecutor');
});

test('player drop invalidates work once, detaches both video listeners and the surface before release', () => {
  const cleanup = installedPlayer.split('public void cleanUpResources()')[1].split('\n    }')[0];
  expect(cleanup).toMatch(/if \(viewHasDropped\) return;\s*viewHasDropped = true;\s*\+\+gdInitGeneration;[\s\S]*stopPlayback\(\);/);
  expect(cleanup).not.toContain('releasePlayer();');
  const release = installedPlayer.split('private void releasePlayer()')[1].split('\n    }')[0];
  expect(release).toContain('closeIsoPolicy();');
  expect(release).toContain('getMethod("releasePlayerResources"');
  expect(release).toMatch(/player\.removeListener\(this\);[\s\S]*exoPlayerView\.setPlayer\(null\);\s*player\.clearVideoSurface\(\);\s*player\.stop\(\);\s*} finally \{\s*player\.release\(\);/);
  expect(release.match(/player\.release\(\)/g)).toHaveLength(1);
});
