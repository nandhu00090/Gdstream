// Apply after the ISO and renderer hooks. Keep all View, Player and selector
// interaction on the application looper. Only prepare unbound factories off it.
function patchPlayerLifecycle(java) {
  if (java.includes('private volatile long gdInitGeneration;')) return java;
  function replace(anchor, text) {
    const next = java.replace(anchor, () => text);
    if (next === java) throw new Error('Missing player lifecycle anchor ' + anchor);
    java = next;
  }
  function extract(start, end) {
    const from = java.indexOf(start);
    const to = java.indexOf(end, from);
    if (from < 0 || to < 0) throw new Error('Missing player preparation anchor ' + start);
    const snippet = java.slice(from, to);
    java = java.slice(0, from) + java.slice(to);
    return snippet;
  }

  const allocation = extract('        DefaultAllocator allocator = new DefaultAllocator(', '        long initialBitrate');
  const renderers = extract('        DefaultRenderersFactory renderersFactory =', '        DefaultMediaSourceFactory mediaSourceFactory;');
  replace(/    private void initializePlayer\(\) \{[\s\S]*?(?=    public void getCurrentPosition\()/, `    private volatile long gdInitGeneration;
    // One short-lived, serial preparation worker shared across view replacements.
    private static final ExecutorService GD_PREPARE = new java.util.concurrent.ThreadPoolExecutor(
            0, 1, 15, java.util.concurrent.TimeUnit.SECONDS, new java.util.concurrent.LinkedBlockingQueue<>(),
            task -> new Thread(task, "OnyxPlayerPrepare"));

    private ExoPlayer.Builder prepareBuilder(Source source) {
` + allocation + renderers + `        return new ExoPlayer.Builder(themedReactContext, renderersFactory)
                .setLooper(mainHandler.getLooper())
                .setLoadControl(gdLoadControl(source.getUri(), allocator, loadControl));
    }

    private void gdInitError(long generation, Exception error) {
        if (viewHasDropped || gdInitGeneration != generation) return;
        playerNeedsSource = true;
        eventEmitter.onVideoError.invoke("Failed to initialize player", error, "1001");
    }

    private void initializePlayer() {
        if (viewHasDropped) return;
        final long generation = ++gdInitGeneration;
        disableCache = ReactNativeVideoManager.Companion.getInstance().shouldDisableCache(source);
        final Source runningSource = source;
        final boolean createCore = player == null;
        final boolean cache = !source.isLocalAssetFile() && !source.isAsset() && source.getBufferConfig().getCacheSize() > 0;
        if (mainRunnable != null) mainHandler.removeCallbacks(mainRunnable);
        GD_PREPARE.execute(() -> {
            if (generation != gdInitGeneration) return;
            try {
                final ExoPlayer.Builder builder = createCore ? prepareBuilder(runningSource) : null;
                if (cache) RNVSimpleCache.INSTANCE.setSimpleCache(themedReactContext, runningSource.getBufferConfig().getCacheSize());
                mainHandler.post(() -> {
                    if (viewHasDropped || generation != gdInitGeneration) return;
                    try {
                        if (themedReactContext.getCurrentActivity() == null) throw new IllegalStateException("No activity");
                        if (runningSource.getUri() == null && !isDaiRequest(runningSource)) return;
                        useCache = cache;
                        if (builder != null) {
                            initializePlayerCore(this, builder);
                            pipListenerUnsubscribe = PictureInPictureUtil.addLifecycleEventListener(themedReactContext, this);
                            PictureInPictureUtil.applyAutoEnterEnabled(themedReactContext, pictureInPictureParamsBuilder, enterPictureInPictureOnLeave);
                        }
                        if (playerNeedsSource) exoPlayerView.invalidateAspectRatio();
                        mainRunnable = () -> {
                            if (viewHasDropped || generation != gdInitGeneration || player == null) return;
                            try { initializePlayerSource(runningSource); }
                            catch (Exception error) { gdInitError(generation, error); }
                        };
                        mainHandler.post(mainRunnable);
                    } catch (Exception error) { gdInitError(generation, error); }
                });
            } catch (Exception error) {
                mainHandler.post(() -> gdInitError(generation, error));
            }
        });
    }

`);
  replace('private void initializePlayerCore(ReactExoplayerView self)', 'private void initializePlayerCore(ReactExoplayerView self, ExoPlayer.Builder builder)');
  replace('player = new ExoPlayer.Builder(getContext(), renderersFactory)', 'player = builder');
  replace('                .setLoadControl(gdLoadControl(source.getUri(), allocator, loadControl))\n', '');
  replace(/        \/\/ wait for player to be set[\s\S]*?(?=        boolean haveResumePosition)/, '');
  replace('    public void clearSrc() {', `    public void clearSrc() {
        ++gdInitGeneration;`);
  replace(/    public void cleanUpResources\(\) \{[\s\S]*?\n    \}/, `    public void cleanUpResources() {
        if (viewHasDropped) return;
        viewHasDropped = true;
        ++gdInitGeneration;
        mainHandler.removeCallbacksAndMessages(null);
        themedReactContext.removeLifecycleEventListener(this);
        stopPlayback();
    }`);
  replace('            player.release();\n            player.removeListener(this);', `            player.removeListener(this);
            try {
                // PlayerView owns the SurfaceHolder. Detach before codec shutdown,
                // never release the holder's Surface ourselves or tear down on PiP.
                exoPlayerView.setPlayer(null);
                player.clearVideoSurface();
                player.stop();
            } finally {
                player.release();
            }`);
  return java;
}

module.exports = {patchPlayerLifecycle};
