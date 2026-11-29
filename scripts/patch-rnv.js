const fs = require('fs');
const path = require('path');
const { patchIsoPlayer } = require('./patch-iso-player');

const targets = [
  path.join(
    __dirname,
    '../node_modules/react-native-video/android/src/main/java/com/brentvatne/exoplayer/ReactExoplayerView.java',
  ),
];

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
                new DefaultRenderersFactory(getContext()) {
                    @Override
                    protected androidx.media3.exoplayer.audio.AudioSink buildAudioSink(
                            Context context,
                            boolean enableFloatOutput,
                            boolean enableAudioTrackPlaybackParams) {
                        return new androidx.media3.exoplayer.audio.DefaultAudioSink.Builder(context)
                                .setAudioCapabilities(androidx.media3.exoplayer.audio.AudioCapabilities.DEFAULT_AUDIO_CAPABILITIES)
                                .setEnableFloatOutput(false)
                                .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                                .build();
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
            for (Tracks.Group group : player.getCurrentTracks().getGroups()) {
                if (group.getType() != C.TRACK_TYPE_TEXT) continue;
                for (int i = 0; i < group.length; i++) {
                    Format format = group.getTrackFormat(i);
                    if (group.isTrackSelected(i) && (androidx.media3.common.MimeTypes.APPLICATION_PGS.equals(format.sampleMimeType)
                            || androidx.media3.common.MimeTypes.APPLICATION_PGS.equals(format.codecs))) {
                        sv.setFractionalTextSize(androidx.media3.ui.SubtitleView.DEFAULT_TEXT_SIZE_FRACTION);
                    }
                }
            }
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

    
    // Connect ExoPlayer audioSessionId to VideoPlayerModule LoudnessEnhancer DSP for real 200% audio boost
    if (!content.includes('VideoPlayerModule.attachAudioSession')) {
      content = content.replace(
        'player = new ExoPlayer.Builder(themedReactContext, renderersFactory)',
        'player = new ExoPlayer.Builder(themedReactContext, renderersFactory)'
      );
      content = content.replace(
        'player.addListener(this);',
        'player.addListener(this);\n                    try { com.gdstream.VideoPlayerModule.attachAudioSession(player.getAudioSessionId()); } catch (Exception ignored) {}'
      );
    }

    content = patchIsoPlayer(content);
    fs.writeFileSync(file, content, 'utf8');
    console.log('Patched Dolby Vision / HDR selector & Subtitles in:', file);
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
