const fs = require('fs');
const path = require('path');
const { patchAudioFocus } = require('./patch-audio-focus');
const { patchPlayerLifecycle } = require('./patch-player-lifecycle');
const { patchIsoPlayer } = require('./patch-iso-player');

// Check the resulting source as well as the anchors. npm postinstall can
// run repeatedly against an already patched dependency.
function requireCount(source, pattern, count, label) {
  const actual = typeof pattern === 'string'
    ? source.split(pattern).length - 1 : [...source.matchAll(pattern)].length;
  if (actual !== count) throw new Error(`RNV patch ${label}: expected ${count} matches, got ${actual}`);
}

const targets = [
  path.join(
    __dirname,
    '../node_modules/react-native-video/android/src/main/java/com/brentvatne/exoplayer/ReactExoplayerView.java',
  ),
];

// This is the PlayerView that owns the main playback SurfaceView.
const pictureFile = path.join(path.dirname(targets[0]), 'ExoPlayerView.kt');
const {patchMount, patchPicture} = require('./patch-player-mount');
fs.writeFileSync(pictureFile, patchPicture(fs.readFileSync(pictureFile, 'utf8')));
for (const xml of ['onyx_player.xml', 'onyx_picture.xml']) {
  fs.copyFileSync(path.join(__dirname, 'rnv', xml), path.resolve(path.dirname(pictureFile), '../../../../res/layout', xml));
}

// A fresh factory per source keeps request headers out of the process-wide RNV cache.
const dataFile = path.join(path.dirname(pictureFile), 'DataSourceUtil.kt');
const data = fs.readFileSync(dataFile, 'utf8');
if (!data.includes('@JvmStatic\n    fun buildDataSourceFactory(')) {
  const patched = data.replace('private fun buildDataSourceFactory(', '@JvmStatic\n    fun buildDataSourceFactory(');
  if (patched === data) throw new Error('Missing RNV transport factory');
  fs.writeFileSync(dataFile, patched);
}

const oldTrackSnippet = `                    for (int groupIndex = 0; groupIndex < groups.length; groupIndex++) {
                        TrackGroup group = groups.get(groupIndex);
                        for (int trackIndex = 0; trackIndex < group.length; trackIndex++) {
                            Format format = group.getFormat(trackIndex);
                            
                            boolean isMatch = false;
                            if ("language".equals(type) && format.language != null && format.language.equals(value)) {
                                isMatch = true;
                            } else if ("title".equals(type) && format.label != null && format.label.equals(value)) {
                                isMatch = true;
                            } else if ("index".equals(type)) {
                                int targetIndex = ReactBridgeUtils.safeParseInt(value, -1);
                                if (targetIndex == trackIndex) {
                                    isMatch = true;
                                }
                            }`;

const newTrackSnippet = `                    int flatTrackIndex = 0;
                    for (int groupIndex = 0; groupIndex < groups.length; groupIndex++) {
                        TrackGroup group = groups.get(groupIndex);
                        for (int trackIndex = 0; trackIndex < group.length; trackIndex++) {
                            Format format = group.getFormat(trackIndex);
                            
                            boolean isMatch = false;
                            if ("language".equals(type) && format.language != null && format.language.equals(value)) {
                                isMatch = true;
                            } else if ("title".equals(type) && format.label != null && format.label.equals(value)) {
                                isMatch = true;
                            } else if ("index".equals(type)) {
                                int targetIndex = ReactBridgeUtils.safeParseInt(value, -1);
                                if (targetIndex == flatTrackIndex) {
                                    isMatch = true;
                                }
                            }
                            flatTrackIndex++;`;

const renderersReplacement = `        DefaultRenderersFactory renderersFactory =
                new DefaultRenderersFactory(themedReactContext) {
                    @Override
                    protected androidx.media3.exoplayer.audio.AudioSink buildAudioSink(
                            Context context,
                            boolean enableFloatOutput,
                            boolean enableAudioTrackPlaybackParams) {
                        try {
                            return (androidx.media3.exoplayer.audio.AudioSink) Class.forName("com.gdstream.OnyxGainAudioProcessor")
                                    .getMethod("createSink", Context.class, boolean.class, boolean.class, Object.class)
                                    .invoke(null, context, enableAudioTrackPlaybackParams, false, ReactExoplayerView.this);
                        } catch (ReflectiveOperationException error) {
                            throw new IllegalStateException("Onyx PCM sink unavailable", error);
                        }
                    }
                }
                        .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER)
                        .setEnableDecoderFallback(true)
                        .setMediaCodecSelector((mimeType, requiresSecureDecoder, requiresTunnelingDecoder) -> {
                            String hdrPref = "auto";
                            try {
                                Class<?> modCls = Class.forName("com.gdstream.VideoPlayerModule");
                                java.lang.reflect.Field f = modCls.getDeclaredField("preferredHdrMode");
                                Object val = f.get(null);
                                if (val instanceof String) hdrPref = (String) val;
                            } catch (Exception ignored) {}

                            if (androidx.media3.common.MimeTypes.VIDEO_DOLBY_VISION.equals(mimeType)) {
                                if ("hdr".equalsIgnoreCase(hdrPref)) {
                                    return MediaCodecUtil.getDecoderInfos(
                                            androidx.media3.common.MimeTypes.VIDEO_H265,
                                            requiresSecureDecoder,
                                            requiresTunnelingDecoder);
                                }
                                List<MediaCodecInfo> dvCodecs = MediaCodecUtil.getDecoderInfos(
                                        mimeType, requiresSecureDecoder, requiresTunnelingDecoder);
                                if (dvCodecs.isEmpty()) {
                                    return MediaCodecUtil.getDecoderInfos(
                                            androidx.media3.common.MimeTypes.VIDEO_H265,
                                            requiresSecureDecoder,
                                            requiresTunnelingDecoder);
                                }
                                return dvCodecs;
                            }
                            return MediaCodecUtil.getDecoderInfos(
                                    mimeType, requiresSecureDecoder, requiresTunnelingDecoder);
                        })
                        .forceEnableMediaCodecAsynchronousQueueing();`;

const oldSubtitleMethod = `    public void setSubtitleStyle(SubtitleStyle style) {
        exoPlayerView.setSubtitleStyle(style);
    }`;

const newSubtitleMethod = `    private void applyTransparentSubtitleStyle(View view) {
        if (view == null) return;
        if (android.os.Looper.myLooper() != android.os.Looper.getMainLooper()) {
            view.post(() -> applyTransparentSubtitleStyle(view));
            return;
        }
        androidx.media3.ui.SubtitleView sv = exoPlayerView.getPlayerView().getSubtitleView();
        if (sv == null) return;
        if (gdIsoPolicy != null && player != null) {
            sv.setVisibility(View.VISIBLE);
            sv.bringToFront();
            sv.setApplyEmbeddedStyles(true);
        } else {
            sv.setApplyEmbeddedStyles(false);
        }
        sv.setStyle(new androidx.media3.ui.CaptionStyleCompat(
                android.graphics.Color.WHITE,
                android.graphics.Color.TRANSPARENT,
                android.graphics.Color.TRANSPARENT,
                androidx.media3.ui.CaptionStyleCompat.EDGE_TYPE_OUTLINE,
                android.graphics.Color.BLACK,
                android.graphics.Typeface.DEFAULT_BOLD
        ));
    }

    public void setSubtitleStyle(SubtitleStyle style) {
        exoPlayerView.setSubtitleStyle(style);
        applyTransparentSubtitleStyle(exoPlayerView);
    }`;

// Preserve the source Format on RNV's flattened Track without changing its selection index.
const videoJava = path.dirname(path.dirname(targets[0]));
const trackFile = path.join(videoJava, 'common/api/Track.kt');
const emitterFile = path.join(videoJava, 'common/react/VideoEventEmitter.kt');
function patchOnce(file, anchor, replacement) {
  const source = fs.readFileSync(file, 'utf8');
  if (source.includes(replacement)) return;
  requireCount(source, anchor, 1, file);
  fs.writeFileSync(file, source.replace(anchor, replacement));
}
// Keep the same fields on load and on track-change events in Fabric's codegen schema.
const eventSpec = path.join(__dirname, '../node_modules/react-native-video/src/specs/VideoNativeComponent.ts');
const schema = fs.readFileSync(eventSpec, 'utf8');
const trackEvent = /((?:audioTracks|textTracks): \{\n    index: Int32;)(?!\n    displayLanguage)/g;
const patchedSchema = schema.replace(trackEvent, `$1
    displayLanguage?: string;
    codecs?: string;
    channelCount?: Int32;
    isDefault?: boolean;
    forced?: boolean;`);
for (const kind of ['audio', 'text']) {
  requireCount(patchedSchema, kind + 'Tracks: {\n    index: Int32;\n    displayLanguage?: string;\n    codecs?: string;\n    channelCount?: Int32;\n    isDefault?: boolean;\n    forced?: boolean;', 2, kind + ' event schema');
}
fs.writeFileSync(eventSpec, patchedSchema);
patchOnce(eventSpec, '  hasAudioFocus: boolean;', '  hasAudioFocus: boolean;\n  focusChange?: Int32;');
patchOnce(emitterFile, 'onAudioFocusChanged: (hasFocus: Boolean) -> Unit',
  'onAudioFocusChanged: (hasFocus: Boolean, focusChange: Int) -> Unit');
patchOnce(emitterFile, 'onAudioFocusChanged = { hasFocus ->', 'onAudioFocusChanged = { hasFocus, focusChange ->');
patchOnce(emitterFile, 'putBoolean("hasAudioFocus", hasFocus)',
  'putBoolean("hasAudioFocus", hasFocus)\n                    putInt("focusChange", focusChange)');
patchOnce(trackFile, 'class Track {', 'class Track {\n    var sourceFormat: androidx.media3.common.Format? = null');
for (const kind of ['audio', 'text']) {
  const start = '    private fun ' + kind + 'TracksToArray';
  const source = fs.readFileSync(emitterFile, 'utf8');
  const at = source.indexOf(start);
  if (at < 0) throw new Error('Missing ' + kind + ' tracks emitter');
  const body = source.slice(at).split('    private fun ')[1];
  if (!body.includes('OnyxTrackFields')) {
    const anchor = 'putString("title", format.title)';
    if (!body.includes(anchor)) throw new Error('Missing ' + kind + ' track fields');
    fs.writeFileSync(emitterFile, source.slice(0, at) + source.slice(at).replace(anchor, anchor + `
                        format.sourceFormat?.let { source ->
                            Class.forName("com.gdstream.OnyxTrackFields")
                                .getMethod("write", androidx.media3.common.Format::class.java, WritableMap::class.java)
                                .invoke(null, source, this)
                        }`));
  }
}

for (const file of targets) {
  if (fs.existsSync(file)) {
    let content = fs.readFileSync(file, 'utf8');

    if (content.includes(oldTrackSnippet)) {
      content = content.replace(oldTrackSnippet, newTrackSnippet);
    }

    content = content.replace(
      /^[ \t]*DefaultRenderersFactory renderersFactory =[\s\S]*?\.forceEnableMediaCodecAsynchronousQueueing\(\);/m,
      renderersReplacement,
    );

    if (content.includes('    private void applyTransparentSubtitleStyle(View view) {')) {
      // Refresh the previously installed helper on incremental installs as well as clean builds.
      content = content.replace(/    private void applyTransparentSubtitleStyle\(View view\) \{[\s\S]*?    public void setSubtitleStyle\(SubtitleStyle style\) \{[\s\S]*?\n    \}/, newSubtitleMethod);
    } else if (content.includes(oldSubtitleMethod)) {
      content = content.replace(oldSubtitleMethod, newSubtitleMethod);
    } else {
      throw new Error('PlayerView subtitle style anchor missing');
    }

    if (
      content.includes('updateSubtitleButtonVisibility();') &&
      !content.includes('applyTransparentSubtitleStyle(exoPlayerView);\n        updateSubtitleButtonVisibility();')
    ) {
      content = content.replace(
        /updateSubtitleButtonVisibility\(\);/g,
        'applyTransparentSubtitleStyle(exoPlayerView);\n        updateSubtitleButtonVisibility();',
      );
    }

    
        // Auto-recover if audio decoder fails (e.g., DTS-only Blu-ray disc on device without DTS codec)
    if (!content.includes('GD_AUDIO_FALLBACK')) {
      content = content.replace(
        'eventEmitter.onVideoError.invoke(errorString, e, errorCode);',
        `// GD_AUDIO_FALLBACK: If audio codec (like DTS-HD) is unsupported on this device, disable audio renderer and continue video!
        if (e.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED && e.getMessage() != null && e.getMessage().contains("Audio")) {
            int audioIdx = getTrackRendererIndex(C.TRACK_TYPE_AUDIO);
            if (audioIdx != C.INDEX_UNSET && trackSelector != null && !trackSelector.getParameters().getRendererDisabled(audioIdx)) {
                disableTrack(audioIdx);
                playerNeedsSource = true;
                updateResumePosition();
                initializePlayer();
                setPlayWhenReady(true);
                return;
            }
        }
        eventEmitter.onVideoError.invoke(errorString, e, errorCode);`
      );
    }

    // Ensure DefaultTrackSelector always allows multichannel & non-AAC audio tracks to be decoded into PCM
    if (!content.includes('.setExceedAudioConstraintsIfNecessary(true)')) content = content.replace(
      '.setMaxVideoBitrate(maxBitRate == 0 ? Integer.MAX_VALUE : maxBitRate));',
      '.setExceedAudioConstraintsIfNecessary(true).setExceedRendererCapabilitiesIfNecessary(false).setExceedVideoConstraintsIfNecessary(true).setMaxVideoBitrate(maxBitRate == 0 ? Integer.MAX_VALUE : maxBitRate));'
    );

    
    content = content.replace('                    try { com.gdstream.VideoPlayerModule.attachAudioSession(player.getAudioSessionId()); } catch (Exception ignored) {}', '');
    content = patchMount(patchAudioFocus(patchPlayerLifecycle(patchIsoPlayer(content))));
    content = content.replace(/^( +)Track (track|textTrack) = new Track\(\);(?!\n *\2\.setSourceFormat)/gm,
      '$1Track $2 = new Track();\n$1$2.setSourceFormat(format);');
    // Identify the owning view even when a trailer and the player coexist.
    content = content.replace('getMethod("bindAudioPlayer", Object.class, Context.class, String.class, String.class)',
      'getMethod("bindAudioPlayer", Object.class, Context.class, String.class, String.class, Object.class)')
      .replace('invoke(null, player, themedReactContext, audioTrackType, audioTrackValue);',
        'invoke(null, player, themedReactContext, audioTrackType, audioTrackValue, this);');
    requireCount(content, newTrackSnippet, 1, 'flat track selection');
    requireCount(content, renderersReplacement, 1, 'PCM audio sink');
    requireCount(content, newSubtitleMethod, 1, 'transparent subtitles');
    requireCount(content, 'applyTransparentSubtitleStyle(exoPlayerView);\n        updateSubtitleButtonVisibility();', 4, 'subtitle refresh');
    requireCount(content, 'GD_AUDIO_FALLBACK', 1, 'decoder failure fallback');
    requireCount(content, '.setExceedAudioConstraintsIfNecessary(true)', 1, 'audio constraints');
    requireCount(content, /^ +Track (track|textTrack) = new Track\(\);\n +\1\.setSourceFormat\(format\);/gm, 3, 'source formats');
    requireCount(content, 'getMethod("bindAudioPlayer", Object.class, Context.class, String.class, String.class, Object.class)', 1, 'caption player binding');
    requireCount(content, 'invoke(null, player, themedReactContext, audioTrackType, audioTrackValue, this);', 1, 'caption owner');
    fs.writeFileSync(file, content, 'utf8');
    console.log('Patched Dolby Vision / HDR selector & Subtitles in:', file);
  } else {
    throw new Error('Missing RNV player ' + file);
  }
}


// Inject Google Cloud Maven Central Mirror into @react-native/gradle-plugin to prevent 504 Gateway Timeouts on GitHub Actions
const rnPluginDir = path.resolve(__dirname, '../node_modules/@react-native/gradle-plugin');
function injectMavenMirror(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== 'build' && entry.name !== '.gradle') {
      injectMavenMirror(fullPath);
    } else if (entry.isFile() && (entry.name.endsWith('.gradle') || entry.name.endsWith('.gradle.kts'))) {
      let g = fs.readFileSync(fullPath, 'utf8');
      if (g.includes('mavenCentral()') && !g.includes('maven-central.storage-download.googleapis.com')) {
        g = g.replace(
          /mavenCentral\(\)/g,
          'maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }\n        mavenCentral()'
        );
        fs.writeFileSync(fullPath, g, 'utf8');
      }
    }
  }
}
injectMavenMirror(rnPluginDir);
