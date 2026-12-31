// Run after the 2.0.10 lifecycle patch, including on incremental npm installs.
function rewrite(source, marker, edits) {
  if (source.includes(marker)) return source;
  for (const [anchor, replacement] of edits) {
    const next = source.replace(anchor, replacement);
    if (source === next) throw new Error('Missing RNV mount anchor: ' + anchor);
    source = next;
  }
  return source;
}

function patchMount(java) {
  const mounted = rewrite(java, 'private void gdAfterFrame(', [
    // A Handler post alone can run twice before the same traversal. Commit core
    // and source on separate turns after traversal, always on the player looper.
    ['    private void initializePlayer() {', `    private void gdAfterFrame(long generation, Runnable step) {
        if (viewHasDropped || generation != gdInitGeneration) return;
        android.view.Choreographer.getInstance().postFrameCallback(time -> {
            if (viewHasDropped || generation != gdInitGeneration) return;
            mainHandler.post(() -> {
                if (!viewHasDropped && generation == gdInitGeneration) step.run();
            });
        });
    }

    private void initializePlayer() {`],
    ['final Source runningSource = source;', `final Source runningSource = source;
        final DefaultBandwidthMeter meter = bandwidthMeter;`],
    [/            final DataSource\.Factory tmpMediaDataSourceFactory =[\s\S]*?(?=            if \(source.getCmcdProps)/, ''],
    ['final ExoPlayer.Builder builder = createCore', `final DataSource.Factory transport = DataSourceUtil.buildDataSourceFactory(
                        themedReactContext, meter, runningSource.getHeaders());
                final ExoPlayer.Builder builder = createCore`],
    [`mainHandler.post(() -> {
                    if (viewHasDropped || generation != gdInitGeneration) return;`,
    `mainHandler.post(() -> gdAfterFrame(generation, () -> {
                    if (viewHasDropped || generation != gdInitGeneration) return;`],
    ['                        useCache = cache;', `                        mediaDataSourceFactory = Objects.requireNonNullElse(
                                ReactNativeVideoManager.Companion.getInstance()
                                        .overrideMediaDataSourceFactory(runningSource, transport), transport);
                        useCache = cache;`],
    [`mainHandler.post(mainRunnable);
                    } catch (Exception error) { gdInitError(generation, error); }
                });`, `gdAfterFrame(generation, mainRunnable);
                    } catch (Exception error) { gdInitError(generation, error); }
                }));`],

    // One binding point for initial playback, replacement and reuse after clearSrc.
    [/^        exoPlayerView\.setPlayer\(player\);\n/gm, ''],
    ['        attachIsoPolicy(runningSource);', `        exoPlayerView.setPlayer(player);
        attachIsoPolicy(runningSource);`],
    ['        initializePlayerControl();', '        if (controls) initializePlayerControl();'],
    ['        reLayout(exoPlayerView);', '        if (controls) reLayout(exoPlayerView);'],
    ['        exoPlayerView.setShowSubtitleButton(hasTextTracks);', '        if (controls) exoPlayerView.setShowSubtitleButton(hasTextTracks);'],
    ['        this.controls = controls;', `        // Onyx supplies its own touch and TV controls. This layout has no controller.
        if (controls) return;
        this.controls = controls;`],
    ['        ++gdInitGeneration;\n        if (source.getUri() != null)', `        ++gdInitGeneration;
        exoPlayerView.setPlayer(null);
        if (source.getUri() != null)`],
    // bindSurface handles output detachment once, including clearSrc before drop.
    // release() already shuts down the renderer even if clearSrc was never called.
    [`                player.clearVideoSurface();
                player.stop();
`, ''],
  ]);
  const replacement = rewrite(mounted, 'GD_REPLACE_MEDIA', [
    ['boolean isSourceEqual = source.isEquals(this.source);', `boolean isSourceEqual = source.isEquals(this.source);
            // GD_REPLACE_MEDIA: cancel reads on the player looper before the
            // deferred prepare. Keep the same player and SurfaceView attached.
            if (!isSourceEqual && player != null && this.source.getUri() != null) {
                player.stop();
                player.clearMediaItems();
            }`],
  ]);
  const handoff = rewrite(replacement, 'public Thread releaseForMpv()', [
    ['    public void cleanUpResources() {', `    // Called on the application looper before React replaces this specific view.
    // Media3 can return from release() on timeout. The caller also waits for
    // our player-owned playback looper to exit before giving MediaCodec to mpv.
    public Thread releaseForMpv() {
        Thread playback = player == null ? null : player.getPlaybackLooper().getThread();
        cleanUpResources();
        return playback;
    }

    public void cleanUpResources() {`],
  ]);
  return rewrite(handoff, 'GD_UNBIND_SOURCE', [
    ['// deferred prepare. Keep the same player and SurfaceView attached.', '// deferred prepare. Reuse the player and view, not the old codec output.'],
    ['if (!isSourceEqual && player != null && this.source.getUri() != null) {', `if (!isSourceEqual && player != null && this.source.getUri() != null) {
                exoPlayerView.setPlayer(null); // GD_UNBIND_SOURCE`],
  ]);
}

function patchPicture(kotlin) {
  const picture = rewrite(kotlin, 'private var requestedPlayer:', [
    [/    private val playerView = PlayerView\(context\)\.apply \{[\s\S]*?(?=    init \{)/,
    `    private val playerView = (android.view.LayoutInflater.from(context)
        .inflate(com.brentvatne.react.R.layout.onyx_player, this, false) as PlayerView).apply {
        setShutterBackgroundColor(Color.TRANSPARENT)
        setKeepContentOnPlayerReset(true)
    }

`],
    ['    fun setPlayer(player: ExoPlayer?) {\n        val currentPlayer = playerView.player',
    `    // Keep the desired owner through temporary fullscreen/PiP reparenting.
    private var requestedPlayer: ExoPlayer? = null

    fun setPlayer(player: ExoPlayer?) {
        requestedPlayer = player
        bindSurface(if (isAttachedToWindow) player else null)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        bindSurface(requestedPlayer)
    }

    override fun onDetachedFromWindow() {
        bindSurface(null)
        super.onDetachedFromWindow()
    }

    private fun bindSurface(player: ExoPlayer?) {
        val currentPlayer = playerView.player
        if (currentPlayer === player) return
        removeCallbacks(layoutRunnable)
        layoutQueued = false`],
    ['            player.addListener(playerListener)', `            player.addListener(playerListener)
            requestLayout()`],
    [/            playerView\.post \{[\s\S]*?\n            \}\n            updateLiveUi\(\)/,
    `            if (playerView.player == null) return
            requestLayout()
            updateLiveUi()`],
    ['            if (events.contains(Player.EVENT_MEDIA_ITEM_TRANSITION)', `            if (playerView.player !== player) return
            if (events.contains(Player.EVENT_MEDIA_ITEM_TRANSITION)`],
    ['    private val layoutRunnable = Runnable {', `    private var layoutQueued = false
    private val layoutRunnable = Runnable {
        layoutQueued = false
        if (!isAttachedToWindow || playerView.player == null || width == 0 || height == 0) return@Runnable`],
    ['        post(layoutRunnable)', `        if (isAttachedToWindow && playerView.player != null && !layoutQueued) {
            layoutQueued = true
            postOnAnimation(layoutRunnable)
        }`],
  ]);
  const owner = rewrite(picture, 'this@ExoPlayerView.bindSurface(null)', [
    ['        addView(playerView, playerViewLayoutParams)', `        // Android dispatches detach to children in order before the parent.
        // Unbind Media3 while its SurfaceView holder is still alive, including
        // during fullscreen reparenting. Only setPlayer changes requestedPlayer.
        addView(object : View(context) {
            override fun onDetachedFromWindow() {
                this@ExoPlayerView.bindSurface(null)
                super.onDetachedFromWindow()
            }
        }.apply { importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO }, 0, LayoutParams(0, 0))
        addView(playerView, playerViewLayoutParams)`],
  ]);
  // Also upgrade installs which already have the first-child detach guard.
  return rewrite(owner, 'currentPlayer.clearVideoSurface()', [
    ['currentPlayer.removeListener(playerListener)', `currentPlayer.removeListener(playerListener)
            // PlayerView and the player's application looper both run on main.
            // Disconnect synchronously while the holder is still valid.
            currentPlayer.clearVideoSurface()`],
  ]);
}

module.exports = {patchMount, patchPicture};
