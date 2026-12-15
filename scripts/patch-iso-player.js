// Keep native ISO policy on the app side of the dependency boundary. The library cannot import app classes.
function patchIsoPlayer(content) {
  content = patchExternalAudio(patchPlaybackBuffer(content));
  content = content.replace(': 1500 , // ISO fast startup;', ': 2000 , // ISO fast startup;');
  content = content.replace(': DefaultLoadControl.DEFAULT_MIN_BUFFER_MS,', ': 15000,');
  content = content.replace(': DefaultLoadControl.DEFAULT_MAX_BUFFER_MS,', ': 45000,');
  content = content.replace(': DefaultLoadControl.DEFAULT_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS,', ': 4000,');
  // The old fallback rebuilds the source. ISO recovery owns its renderer/clock without a reload loop.
  content = content.replace(
    'if (e.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED && e.getMessage()',
    'if (gdIsoPolicy == null && e.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED && e.getMessage()',
  );
  if (content.includes('GD_ISO_PLAYER_POLICY_V1')) return patchDiscPresentation(patchArchiveHttp(patchIsoTextCatalog(patchIsoAudioCatalog(patchBluRayFactory(content)))));
  const replace = (anchor, replacement) => {
    if (!content.includes(anchor)) throw new Error(`react-native-video ISO patch anchor missing: ${anchor}`);
    content = content.replace(anchor, replacement);
  };
  replace('    private void initializePlayerSource(Source runningSource) {', `    // GD_ISO_PLAYER_POLICY_V1
    private java.lang.AutoCloseable gdIsoPolicy;
    private void closeIsoPolicy() {
        if (gdIsoPolicy != null) {
            try { gdIsoPolicy.close(); } catch (Exception error) { DebugLog.e(TAG, "ISO policy close: " + error); }
            gdIsoPolicy = null;
        }
    }
    private void attachIsoPolicy(Source runningSource) {
        closeIsoPolicy();
        try {
            Class<?> bridge = Class.forName("com.gdstream.VideoPlayerModule");
            gdIsoPolicy = (java.lang.AutoCloseable) bridge.getMethod("attachArchivePlayer", Object.class, String.class)
                    .invoke(null, player, runningSource.getUri() == null ? null : runningSource.getUri().toString());
        } catch (Exception error) { DebugLog.e(TAG, "ISO policy attach: " + error); }
    }
    private boolean recoverIsoAudio(PlaybackException error) {
        if (gdIsoPolicy == null) return false;
        try {
            return Boolean.TRUE.equals(Class.forName("com.gdstream.VideoPlayerModule")
                    .getMethod("recoverArchiveAudio", Object.class, Object.class).invoke(null, gdIsoPolicy, error));
        } catch (Exception failure) { DebugLog.e(TAG, "ISO audio recovery: " + failure); return false; }
    }

    private void initializePlayerSource(Source runningSource) {
        attachIsoPolicy(runningSource);`);
  replace('    private void releasePlayer() {', '    private void releasePlayer() {\n        closeIsoPolicy();');
  replace('    public void onPlayerError(@NonNull PlaybackException e) {', '    public void onPlayerError(@NonNull PlaybackException e) {\n        if (recoverIsoAudio(e)) return;');
  // RNVLoadControl subclasses DefaultLoadControl. Set its default as well as the stable JS source config.
  replace(': DefaultLoadControl.DEFAULT_BUFFER_FOR_PLAYBACK_MS ,', ': 2000 , // ISO fast startup; explicit source config still takes precedence');
  return patchDiscPresentation(patchArchiveHttp(patchIsoTextCatalog(patchIsoAudioCatalog(patchBluRayFactory(content)))));
}
// Resolve app-owned settings once for each new player/source. Only a registered
// Blu-ray disc gets a bounded allocator; the regular RNV policy stays time-first.
function patchBluRayRecovery(content) {
  const oldFactory = '.getMethod("archiveExtractors", String.class, long.class).invoke(null, uri.toString(), gdDiscStartPositionMs())';
  const factory = '.getMethod("archiveExtractors", String.class, long.class, Object.class).invoke(null, uri.toString(), gdDiscStartPositionMs(), gdIsoPolicy)';
  if (content.includes(factory) && content.includes('.setLoadControl(gdLoadControl(')) return content;
  const anchor = '    private class RNVLoadControl';
  if (!content.includes(oldFactory) || !content.includes('.setLoadControl(loadControl)') || !content.includes(anchor))
    throw new Error('Blu-ray recovery/load control anchor missing');
  return content.replace(oldFactory, factory).replace('.setLoadControl(loadControl)',
    '.setLoadControl(gdLoadControl(source.getUri(), allocator, loadControl))')
    .replace(anchor, `    private androidx.media3.exoplayer.LoadControl gdLoadControl(Uri uri, DefaultAllocator allocator, RNVLoadControl regular) {
        if (uri != null && "127.0.0.1".equals(uri.getHost())) {
            try {
                Object disc = Class.forName("com.gdstream.VideoPlayerModule")
                    .getMethod("bluRayLoadControl", String.class, DefaultAllocator.class).invoke(null, uri.toString(), allocator);
                if (disc != null) return (androidx.media3.exoplayer.LoadControl) disc;
            } catch (ReflectiveOperationException error) { DebugLog.e(TAG, "Blu-ray load control: " + error); }
        }
        return regular;
    }

` + anchor);
}
module.exports = { patchIsoPlayer: content => patchBluRayRecovery(patchIsoPlayer(content)) };

// ProgressiveMediaSource creates its own extractors; changing DefaultMediaSourceFactory is insufficient.
function patchBluRayFactory(content) {
  if (content.includes('GD_BLURAY_EXTRACTORS_V1')) return content;
  const anchor = '    private void initializePlayerSource(Source runningSource) {';
  if (!content.includes(anchor)) throw new Error('Blu-ray extractor hook missing');
  content = content.replace(anchor, `    // GD_BLURAY_EXTRACTORS_V1
    private androidx.media3.extractor.ExtractorsFactory gdArchiveExtractors(Uri uri) {
        try {
            return (androidx.media3.extractor.ExtractorsFactory) Class.forName("com.gdstream.VideoPlayerModule")
                    .getMethod("archiveExtractors", String.class).invoke(null, uri.toString());
        } catch (Exception error) {
            DebugLog.e(TAG, "Blu-ray extractor factory: " + error);
            return new androidx.media3.extractor.DefaultExtractorsFactory();
        }
    }

` + anchor);
  const replacements = [
    ['new ProgressiveMediaSource.Factory(assetDataSourceFactory)', 'new ProgressiveMediaSource.Factory(assetDataSourceFactory, gdArchiveExtractors(uri))'],
    ['new ProgressiveMediaSource.Factory(\n                            mediaDataSourceFactory\n                    )', 'new ProgressiveMediaSource.Factory(\n                            mediaDataSourceFactory, gdArchiveExtractors(uri)\n                    )'],
    ['new ProgressiveMediaSource.Factory(\n                            RNVSimpleCache.INSTANCE.getCacheFactory(buildHttpDataSourceFactory(true))\n                    )', 'new ProgressiveMediaSource.Factory(\n                            RNVSimpleCache.INSTANCE.getCacheFactory(buildHttpDataSourceFactory(true)), gdArchiveExtractors(uri)\n                    )'],
  ];
  for (const [from, to] of replacements) {
    if (!content.includes(from)) throw new Error('Blu-ray ProgressiveMediaSource anchor missing: ' + from);
    content = content.replace(from, to);
  }
  return content;
}

function patchIsoAudioCatalog(content) {
  if (content.includes('GD_AUDIO_CATALOG_V1')) return content;
  const insert = (anchor, extra) => {
    if (!content.includes(anchor)) throw new Error('ISO audio catalog anchor missing: ' + anchor);
    content = content.replace(anchor, anchor + extra);
  };
  const listing = `
        // GD_AUDIO_CATALOG_V1: FFmpeg and raw PCM are mapped to different renderers.
        if (player != null) {
            try {
                return (ArrayList<Track>) Class.forName("com.gdstream.VideoPlayerModule")
                        .getMethod("audioTrackCatalog", Object.class).invoke(null, player);
            } catch (Exception error) { DebugLog.e(TAG, "ISO audio catalog: " + error); }
        }`;
  insert('    private ArrayList<Track> getAudioTrackInfo() {', listing);
  insert('    private ArrayList<Track> getBasicAudioTrackInfo() {', listing);
  insert('    public void setSelectedTrack(int trackType, String type, String value) {', `
        if (player != null && trackType == C.TRACK_TYPE_AUDIO) {
            try {
                boolean handled = Boolean.TRUE.equals(Class.forName("com.gdstream.VideoPlayerModule")
                        .getMethod("selectAudioTrackFromCatalog", Object.class, String.class, String.class, boolean.class)
                        .invoke(null, player, type, value, gdIsoPolicy != null));
                if (handled) return;
            } catch (Exception error) { DebugLog.e(TAG, "ISO audio selection: " + error); }
        }`);
  return content;
}

function patchIsoTextCatalog(content) {
  // RNV's selectedTextTrack prop bypasses setSelectedTrack and calls this method directly.
  const propSetter = '    private void selectTextTrackInternal(String type, String value) {';
  const redirect = `
        if (player != null && gdIsoPolicy != null) {
            setSelectedTrack(C.TRACK_TYPE_TEXT, type, value);
            return;
        }`;
  if (!content.includes(propSetter)) throw new Error('ISO subtitle prop anchor missing');
  if (!content.includes(propSetter + redirect)) content = content.replace(propSetter, propSetter + redirect);
  if (content.includes('GD_ISO_TEXT_CATALOG')) return content;
  const insert = (anchor, body) => {
    if (!content.includes(anchor)) throw new Error('ISO text catalog anchor missing: ' + anchor);
    content = content.replace(anchor, anchor + body);
  };
  const listing = `
        // GD_ISO_TEXT_CATALOG
        if (player != null && gdIsoPolicy != null) {
            try {
                return (ArrayList<Track>) Class.forName("com.gdstream.VideoPlayerModule")
                        .getMethod("textTrackCatalog", Object.class).invoke(null, player);
            } catch (ReflectiveOperationException error) { DebugLog.e(TAG, "ISO text catalog: " + error); }
        }`;
  insert('    private ArrayList<Track> getBasicTextTrackInfo() {', listing);
  insert('    private ArrayList<Track> getTextTrackInfo() {', listing);
  insert('    public void setSelectedTrack(int trackType, String type, String value) {', `
        if (player != null && gdIsoPolicy != null && trackType == C.TRACK_TYPE_TEXT) {
            try {
                if (Boolean.TRUE.equals(Class.forName("com.gdstream.VideoPlayerModule")
                        .getMethod("selectTextTrackFromCatalog", Object.class, String.class, String.class)
                        .invoke(null, player, type, value))) return;
            } catch (ReflectiveOperationException error) { DebugLog.e(TAG, "ISO text selection: " + error); }
        }`);
  return content;
}

function patchArchiveHttp(content) {
  if (content.includes('GD_ARCHIVE_HTTP')) return patchDiscResume(content);
  const anchor = 'config.setDisableDisconnectError(this.disableDisconnectError);';
  const retry = 'config.buildLoadErrorHandlingPolicy(source.getMinLoadRetryCount())';
  const factory = 'case CONTENT_TYPE_OTHER:';
  for (const required of [anchor, retry, factory]) {
    if (!content.includes(required)) throw new Error('Archive HTTP patch anchor missing: ' + required);
  }
  content = content.replace(anchor, anchor + `
        // GD_ARCHIVE_HTTP
        android.util.Pair<DataSource.Factory, androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy> archiveHttp = null;
        try {
            archiveHttp = (android.util.Pair<DataSource.Factory, androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy>)
                    Class.forName("com.gdstream.VideoPlayerModule")
                            .getMethod("archiveHttp", String.class, java.util.Map.class, int.class)
                            .invoke(null, uri.toString(), source.getHeaders(), source.getMinLoadRetryCount());
        } catch (ReflectiveOperationException error) { DebugLog.e(TAG, "Archive HTTP: " + error); }
`).replace(factory, factory + `
                if (archiveHttp != null) {
                    mediaSourceFactory = new ProgressiveMediaSource.Factory(archiveHttp.first, gdArchiveExtractors(uri));
                    break;
                }`).replace('new HlsMediaSource.Factory(\n                        dataSourceFactory',
                'new HlsMediaSource.Factory(\n                        archiveHttp != null ? archiveHttp.first : dataSourceFactory')
    .replace(retry, 'archiveHttp != null ? archiveHttp.second : ' + retry);
  return patchDiscResume(content);
}

// Use the same initial position as initializePlayerSource, including RNV lifecycle restores.
function patchDiscResume(content) {
  if (content.includes('long gdDiscStartPositionMs()')) return content;
  const extractor = '.getMethod("archiveExtractors", String.class).invoke(null, uri.toString())';
  const http = '.getMethod("archiveHttp", String.class, java.util.Map.class, int.class)';
  const invoke = '.invoke(null, uri.toString(), source.getHeaders(), source.getMinLoadRetryCount())';
  const anchor = '    private androidx.media3.extractor.ExtractorsFactory gdArchiveExtractors(Uri uri) {';
  for (const required of [extractor, http, invoke, anchor]) {
    if (!content.includes(required)) throw new Error('Disc resume anchor missing: ' + required);
  }
  return content.replace(anchor, `    private long gdDiscStartPositionMs() {
        return resumeWindow != C.INDEX_UNSET ? resumePosition : source.getStartPositionMs();
    }

` + anchor)
    .replace(extractor, '.getMethod("archiveExtractors", String.class, long.class).invoke(null, uri.toString(), gdDiscStartPositionMs())')
    .replace(http, '.getMethod("archiveHttp", String.class, java.util.Map.class, int.class, long.class)')
    .replace(invoke, '.invoke(null, uri.toString(), source.getHeaders(), source.getMinLoadRetryCount(), gdDiscStartPositionMs())');
}

// Attach to the same SubtitleView that renders embedded SRT, after PlayerView's own listener.
function patchDiscPresentation(content) {
  if (content.includes('private java.lang.AutoCloseable gdDiscSubtitles;')) return content;
  const close = '    private void closeIsoPolicy() {';
  const attach = '            gdIsoPolicy = (java.lang.AutoCloseable) bridge.getMethod';
  if (!content.includes(close) || !content.includes(attach)) throw new Error('Disc subtitle hook anchor missing');
  return content.replace(close, `    private java.lang.AutoCloseable gdDiscSubtitles;
${close}
        if (gdDiscSubtitles != null) {
            try { gdDiscSubtitles.close(); } catch (Exception error) { DebugLog.e(TAG, "Subtitle detach: " + error); }
            gdDiscSubtitles = null;
        }`).replace('        } catch (Exception error) { DebugLog.e(TAG, "ISO policy attach: " + error); }',
    `        } catch (Exception error) { DebugLog.e(TAG, "ISO policy attach: " + error); }
        try {
            gdDiscSubtitles = (java.lang.AutoCloseable) Class.forName("com.gdstream.VideoPlayerModule")
                    .getMethod("attachDiscSubtitles", Object.class, Object.class, String.class)
                    .invoke(null, player, exoPlayerView.getPlayerView().getSubtitleView(),
                            runningSource.getUri() == null ? null : runningSource.getUri().toString());
        } catch (Exception error) { DebugLog.e(TAG, "Subtitle attach: " + error); }`);
}

// Keep the primary MediaSource after all React Native source configuration, including ads.
// The existing selectedAudioTrack prop also carries local URI and signed sync offset.
function patchExternalAudio(content) {
  if (content.includes('GD_SECONDARY_AUDIO_PLAYER')) {
    return content.replace('getMethod("releaseAudioSource"', 'getMethod("releasePlayerResources"');
  }
  // Upgrade the old source-merging hook on incremental installs.
  content = content.replace(/        \/\/ GD_EXTERNAL_AUDIO_SOURCE[\s\S]*?External audio source: " \+ error\); \}\n/, '')
    .replace(/    private androidx\.media3\.common\.audio\.AudioProcessor gdAudioSync;[\s\S]*?(?=    private void releasePlayer)/, '')
    .replace('        if (gdRecoverExternalAudio(e)) return;\n', '');
  const base = 'MediaSource mediaSource = Objects.requireNonNullElse(mediaSourceWithAds, videoSource);';
  const release = '    private void releasePlayer() {';
  if (!content.includes(base) || !content.includes(release)) throw new Error('External audio source anchor missing');
  const bound = content.replace(base, base + `
        // GD_SECONDARY_AUDIO_PLAYER
        try {
            Class.forName("com.gdstream.VideoPlayerModule")
                    .getMethod("bindAudioPlayer", Object.class, Context.class, String.class, String.class)
                    .invoke(null, player, themedReactContext, audioTrackType, audioTrackValue);
        } catch (Exception error) { DebugLog.e(TAG, "External audio source: " + error); }`);
  if (bound.includes('getMethod("releasePlayerResources"')) return bound;
  return bound.replace(release, release + `
        try {
            Class.forName("com.gdstream.VideoPlayerModule").getMethod("releasePlayerResources", Object.class).invoke(null, player);
        } catch (Exception error) { DebugLog.e(TAG, "External audio detach: " + error); }`);
}

// RNV subclasses DefaultLoadControl: these are the constructor equivalents of
// setTargetBufferBytes(C.LENGTH_UNSET) and setPrioritizeTimeOverSizeThresholds(true).
function patchPlaybackBuffer(content) {
  const upstream = '                    -1,\n                    true,';
  const policy = '                    C.LENGTH_UNSET, // Media3 sizes the allocator for the selected tracks.\n                    true, // Load to the time minimum even when the byte target is reached.';
  if (content.includes(policy)) return content;
  // npm postinstall also runs against an existing, already-patched node_modules.
  if (content.includes('gdDiscBufferTarget(')) {
    content = content
      .replace(/    private int gdDiscBufferTarget\(Uri uri\) \{[\s\S]*?\n    \}\n\n/, '')
      .replace('BufferConfig config, int targetBytes)', 'BufferConfig config)')
      .replace('source.getBufferConfig(), gdDiscBufferTarget(source.getUri())', 'source.getBufferConfig()')
      .replace('                    targetBytes,\n                    targetBytes == C.LENGTH_UNSET,', upstream);
  }
  if (!content.includes(upstream) || !content.includes('public RNVLoadControl(DefaultAllocator allocator, BufferConfig config)') ||
      content.includes('gdDiscBufferTarget(')) throw new Error('Player load control anchor missing');
  return content.replace(upstream, policy);
}
