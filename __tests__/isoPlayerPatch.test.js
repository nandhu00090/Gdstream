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
  expect(init).toMatch(/attachIsoPolicy\(runningSource\);[\s\S]*player.setMediaSource/);
  expect(init).toContain('player.setMediaSource(mediaSource, runningSource.getStartPositionMs());');
  expect(java).toMatch(/setLoadErrorHandlingPolicy\(\s*archiveHttp != null \? archiveHttp\.second/);
});

test('the installed Android PlayerView retains its picture behind the transparent shutter', () => {
  const kotlin = require('fs').readFileSync(require.resolve(
    'react-native-video/android/src/main/java/com/brentvatne/exoplayer/ExoPlayerView.kt'), 'utf8');
  const init = kotlin.split('as PlayerView).apply {')[1].split('\n    }')[0];
  expect(init).toContain('setShutterBackgroundColor(Color.TRANSPARENT)');
  expect(init).toContain('setKeepContentOnPlayerReset(true)');
});

const {patchPlayerLifecycle} = require('../scripts/patch-player-lifecycle');
const installedPlayer = require('fs').readFileSync(require.resolve(
  'react-native-video/android/src/main/java/com/brentvatne/exoplayer/ReactExoplayerView.java'), 'utf8');

test('both disc and sidecar players decode to the same route-aware PCM sink', () => {
  const native = name => require('fs').readFileSync(require('path').join(__dirname,
    '../android/app/src/main/java/com/gdstream', name + '.kt'), 'utf8');
  expect(installedPlayer).toContain('Class.forName("com.gdstream.OnyxGainAudioProcessor")');
  expect(installedPlayer).toContain('DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER');
  expect(native('VideoPlayerModule')).toContain('OnyxGainAudioProcessor.createSink(context, enableAudioTrackPlaybackParams, true, owner)');
  expect(installedPlayer).toContain('enableAudioTrackPlaybackParams, false, ReactExoplayerView.this)');
  expect(installedPlayer).toContain('player, themedReactContext, audioTrackType, audioTrackValue, this)');
  const chain = native('OnyxGainAudioProcessor');
  expect(chain).toMatch(/CaptionTap\.forSink\(owner, external\)\?\.offer\(input,[\s\S]*handoff\.borrow\(input, gain\)/);
  expect(chain).toContain('.setAudioTrackProvider(route.provider)');
  expect(chain).toContain('.setAudioProcessors(arrayOf(mixer, gain))');
  expect(chain).toContain('.setAudioTrackBufferSizeProvider(buffers)');
  expect(chain).toContain('return OnyxPcmSink(sink, route, mixer, buffers)');
  const sink = native('OnyxAudioRoute');
  expect(sink).toContain('AudioOffloadSupport.DEFAULT_UNSUPPORTED');
  expect(sink).toContain('AudioSink.OFFLOAD_MODE_DISABLED');
  expect(sink).toMatch(/if \(next != stereo\)[\s\S]*route\.detach\(\)[\s\S]*super\.flush\(\)[\s\S]*super\.configure\([\s\S]*super\.handleBuffer\(/);
});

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
  expect(release).toMatch(/player\.removeListener\(this\);[\s\S]*exoPlayerView\.setPlayer\(null\);\s*} finally \{\s*player\.release\(\);/);
  expect(release.match(/player\.release\(\)/g)).toHaveLength(1);
});

const {patchPicture, patchMount} = require('../scripts/patch-player-mount');
const picture = require('fs').readFileSync(require.resolve(
  'react-native-video/android/src/main/java/com/brentvatne/exoplayer/ExoPlayerView.kt'), 'utf8');

test('RNV startup builds transport off-thread and checks the live generation at each frame boundary', () => {
  expect(patchMount(installedPlayer)).toBe(installedPlayer);
  const replace = installedPlayer.split('public void setSrc(')[1].split('public void clearSrc')[0];
  expect(replace).toMatch(/!isSourceEqual[\s\S]*player\.stop\(\);[\s\S]*player\.clearMediaItems\(\);[\s\S]*initializePlayer\(\)/);
  expect(() => patchMount('upstream changed')).toThrow('anchor');
  const gate = installedPlayer.split('private void gdAfterFrame(')[1].split('\n    }')[0];
  expect(gate).toMatch(/postFrameCallback[\s\S]*generation != gdInitGeneration[\s\S]*mainHandler.post[\s\S]*!viewHasDropped && generation == gdInitGeneration\) step.run/);
  const init = installedPlayer.split('private void initializePlayer()')[1].split('public void getCurrentPosition')[0];
  expect(init).toMatch(/GD_PREPARE.execute[\s\S]*DataSourceUtil.buildDataSourceFactory[\s\S]*mainHandler.post\(\(\) -> gdAfterFrame[\s\S]*initializePlayerCore[\s\S]*gdAfterFrame\(generation, mainRunnable\)/);
  expect(installedPlayer.split('public void setSrc(')[1].split('public void clearSrc')[0]).not.toContain('DataSourceUtil');
  expect(installedPlayer).toContain('if (controls) reLayout(exoPlayerView)');
});

test('the first child clears Media3 before Android detaches the video holder', () => {
  const early = picture.indexOf('this@ExoPlayerView.bindSurface(null)');
  expect(early).toBeGreaterThan(0);
  expect(early).toBeLessThan(picture.indexOf('addView(playerView, playerViewLayoutParams)'));
  expect(picture.slice(early)).toMatch(/bindSurface\(null\)\s*super.onDetachedFromWindow[\s\S]*?, 0, LayoutParams\(0, 0\)/);
  expect(picture).not.toContain('surface.release()');
});

test('the bound player disconnects once on its application looper before holder removal or source shutdown', () => {
  const bind = picture.split('private fun bindSurface(')[1].split('fun getPlayerView')[0];
  expect(bind).toMatch(/if \(currentPlayer === player\) return[\s\S]*currentPlayer\.removeListener[\s\S]*currentPlayer\.clearVideoSurface\(\)[\s\S]*playerView\.player = player/);
  expect(picture.match(/\.clearVideoSurface\(\)/g)).toHaveLength(1);
  const replacement = installedPlayer.split('public void setSrc(')[1].split('public void clearSrc')[0];
  expect(replacement).toMatch(/if \(!isSourceEqual && player != null && this\.source\.getUri\(\) != null\) \{\s*exoPlayerView\.setPlayer\(null\);[\s\S]*player\.stop\(\)/);
  const native = name => require('fs').readFileSync(require('path').join(__dirname,
    '../android/app/src/main/java/com/gdstream', name + '.kt'), 'utf8');
  expect(native('OnyxTrailerPlayerView')).toMatch(/picture\.player\?\.clearVideoSurface\(\)\s*picture\.player = null\s*player\?\.release\(\)/);
  const direct = native('SecurityVaultModule');
  expect(direct).toMatch(/fun releaseDirectPlayer\(\)[\s\S]*?mediaPlayer = null[\s\S]*?previous\.setDisplay\(null\)[\s\S]*?previous\.stop\(\)[\s\S]*?previous\.release\(\)/);
  expect(direct).toMatch(/fun releaseTrailer\(\)[\s\S]*?releaseDirectPlayer\(\)/);
});

test('only the source owns the picture, including clear then drop and temporary reparent', () => {
  expect(patchPicture(picture)).toBe(picture);
  expect(installedPlayer.match(/exoPlayerView\.setPlayer\(player\)/g)).toHaveLength(1);
  expect(installedPlayer).toMatch(/initializePlayerSource\(Source runningSource\) \{\s*exoPlayerView\.setPlayer\(player\);[\s\S]*player.prepare\(\)/);
  expect(installedPlayer).toMatch(/void clearSrc\(\) \{\s*\+\+gdInitGeneration;\s*exoPlayerView.setPlayer\(null\);[\s\S]*player.stop\(\)/);
  expect(installedPlayer).not.toContain('player.clearVideoSurface()');
  expect(picture).toMatch(/onDetachedFromWindow\(\) \{\s*bindSurface\(null\)\s*super.onDetachedFromWindow/);
  expect(picture).toMatch(/super.onAttachedToWindow\(\)\s*bindSurface\(requestedPlayer\)/);
  expect(picture).toMatch(/if \(currentPlayer === player\) return[\s\S]*removeCallbacks\(layoutRunnable\)[\s\S]*currentPlayer.removeListener[\s\S]*playerView.player = player/);
  expect(picture).toMatch(/!layoutQueued\) \{\s*layoutQueued = true\s*postOnAnimation\(layoutRunnable\)/);
  expect(picture).not.toContain('playerView.post {');
});

test('the mounted Media3 layout keeps subtitle and output hosts without inflating hidden native controls', () => {
  const read = file => require('fs').readFileSync(require.resolve(
    'react-native-video/android/src/main/res/layout/' + file + '.xml'), 'utf8');
  expect(read('onyx_player')).toContain('app:player_layout_id="@layout/onyx_picture"');
  const content = read('onyx_picture');
  for (const id of ['exo_content_frame', 'exo_shutter', 'exo_subtitles', 'exo_overlay']) {
    expect(content).toContain('@id/' + id);
  }
  expect(content).not.toMatch(/exo_controller|ProgressBar/);
  expect(picture).not.toContain('useController = true');
  expect(installedPlayer).toContain('if (controls) initializePlayerControl();');
});

test('transient focus loss posts one pause on the player looper and keeps decoder and ISO ownership', () => {
  const {patchAudioFocus} = require('../scripts/patch-audio-focus');
  expect(patchAudioFocus(installedPlayer)).toBe(installedPlayer);
  expect(installedPlayer).toContain('view.mainHandler.post(() -> view.gdFocusChanged(focusChange))');
  const transient = installedPlayer.split('case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:')[1]
    .split('case AudioManager.AUDIOFOCUS_GAIN:')[0];
  expect(transient).toContain('if (gdFocusHold) return;');
  expect(transient).toContain('if (player.getPlayWhenReady()) player.setPlayWhenReady(false);');
  const host = installedPlayer.split('public void onHostPause()')[1].split('@Override')[0];
  expect(host).toContain('setPlayWhenReady(false)');
  expect(transient + host).not.toMatch(/stopPlayback|releasePlayer|clearSrc|synchronized|\.wait\(|\.join\(/);
});
