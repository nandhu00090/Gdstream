const fs = require('fs');
const path = require('path');
const vm = require('vm');

const script = fs.readFileSync(path.join(__dirname, '../android/app/src/main/assets/trailer-player.js'), 'utf8');
const english = 'P3uI5sLosKU';
const tamil = 'eY5bSz-o5xo';

function embed(id = english, options = ['hd2160', 'hd1080', 'hd720', 'auto'], extras = {}) {
  const player = {
    getVideoData: () => ({video_id: id}),
    getAvailableQualityLevels: () => options,
    setPlaybackQualityRange: jest.fn(),
    getPlaybackQuality: jest.fn(() => 'hd720'),
    getCurrentTime: () => 42,
    getDuration: () => 120,
    getPlayerState: () => 1,
    loadVideoById: jest.fn(), addEventListener: jest.fn(),
    seekTo: jest.fn(), pauseVideo: jest.fn(), playVideo: jest.fn(), ...extras.player,
  };
  const viewport = {};
  const attrs = new Map();
  const css = new Map();
  const video = extras.video || {videoHeight: 1080, videoWidth: 1920};
  const body = {appendChild: jest.fn(), animate: extras.animate};
  const context = {
    Date,
    window: {onyxTrailerRecovery: extras.replacement, innerWidth: 900, innerHeight: 400, ytplayer: {config: {args: {cc_load_policy: '1'}}}},
    location: {origin: 'https://www.youtube.com', pathname: '/embed/' + id},
    document: {
      documentElement: {
        removeAttribute: key => attrs.delete(key), setAttribute: (key, value) => attrs.set(key, value),
        style: {setProperty: (key, value) => css.set(key, value)},
      },
      getElementById: () => player,
      querySelector: name => name.startsWith('.ytp-error-content') ? extras.gate : name === 'video' ? video : viewport,
      createElement: tag => tag === 'div' ? {style: {}, animate: extras.animate} : {},
      head: {appendChild: jest.fn()}, body,
    },
  };
  const install = () => vm.runInNewContext(script, context);
  const installedId = install();
  return {api: context.window.gdTrailer, player, installedId, install, head: context.document.head, body,
    args: context.window.ytplayer.config.args, attrs, css, viewport, video, window: context.window};
}

test('the native sheet lists the active trailer renditions and requests a range in place', () => {
  const {api, player} = embed();
  expect(api.qualities()).toEqual({videoId: english, levels: ['hd2160', 'hd1080', 'hd720', 'auto'], requested: 'auto'});
  expect(api.choose(english, 'hd2160')).toBe(true);
  expect(player.setPlaybackQualityRange).toHaveBeenCalledWith('hd2160', 'hd2160');
  expect(api.qualities().requested).toBe('hd2160');
  expect(api.status()).toMatchObject({quality: 'hd720', time: 42, playing: true});
  player.getPlaybackQuality.mockReturnValue('hd2160');
  expect(api.status().quality).toBe('hd2160');
  expect(api.choose(english, 'auto')).toBe(true);
  expect(player.setPlaybackQualityRange).toHaveBeenLastCalledWith('auto', 'auto');
  expect(player.seekTo).not.toHaveBeenCalled();
  expect(player.playVideo).not.toHaveBeenCalled();
});

test('language changes discard old choices and incomplete embeds offer no invented levels', () => {
  const {api, player} = embed(tamil, ['hd720', 'auto']);
  expect(api.choose(english, 'hd720')).toBe(false);
  expect(api.choose(tamil, 'hd2160')).toBe(false);
  expect(api.qualities().requested).toBe('auto');
  player.setPlaybackQualityRange = undefined;
  expect(api.qualities().levels).toEqual([]);
  expect(api.choose(tamil, 'hd720')).toBe(false);
  expect(api.status().time).toBe(42);
  player.getVideoData = () => ({video_id: english});
  expect(api.status()).toBeNull();
});

test('the cinema controls pause and seek the same playing trailer', () => {
  const {api, player} = embed();
  api.toggle();
  api.seek(-10, true);
  expect(player.pauseVideo).toHaveBeenCalled();
  expect(player.seekTo).toHaveBeenCalledWith(32, true);
  api.seek(60, false);
  expect(player.seekTo).toHaveBeenLastCalledWith(60, true);
});

test('startup identifies the styled document before revealing it, including on language change', () => {
  for (const id of [english, tamil]) {
    const {installedId, install, head} = embed(id);
    expect(installedId).toBe(id);
    expect(install()).toBe(id);
    expect(head.appendChild).toHaveBeenCalledTimes(1);
    expect(head.appendChild.mock.calls[0][0].textContent).toContain('ytm-watch-player-controls');
  }
});

test('native trailer controls get buffering separately from pause and own the visible loader', () => {
  const {api, player, head} = embed();
  player.getPlayerState = () => 3;
  expect(api.status()).toMatchObject({playing: false, buffering: true});
  player.getPlayerState = () => 2;
  expect(api.status()).toMatchObject({playing: false, buffering: false});
  expect(head.appendChild.mock.calls[0][0].textContent).toContain('.ytp-spinner');
});

test('both trailer engines use the studio HUD and the same Android arc as the movie player', () => {
  const native = path.join(__dirname, '../android/app/src/main/java/com/gdstream');
  const vault = fs.readFileSync(path.join(native, 'SecurityVaultModule.kt'), 'utf8').split('fun playYoutubeTrailer(')[1];
  const hud = fs.readFileSync(path.join(native, 'TrailerStudioHud.kt'), 'utf8');
  expect(vault).toContain('TrailerStudioHud(activity, title)');
  expect(vault).toContain('hud.onQuality = ::openQualitySheet');
  expect(vault).toContain('for (i in streams.indices) hud.option');
  expect(hud).toContain('openSettings(false, opener)');
  expect(hud).toContain('openSettings(!restricted, gear)');
  expect(hud).toContain('OnyxStudioArc(context)');
  expect(vault).not.toContain('ProgressBar(activity)');
});

test('WebView fills its viewport and centers the picture before Android applies Fit or Fill', () => {
  const {head, viewport, api, video} = embed();
  expect(viewport.content).toContain('viewport-fit=cover');
  const css = head.appendChild.mock.calls[0][0].textContent;
  const media = css.match(/#player, #movie_player, #movie_player \.html5-video-container,[^{]+\{([^}]+)\}/)[1];
  for (const rule of ['inset: 0', 'width: 100%', 'height: 100%', 'margin: 0', 'padding: 0']) {
    expect(media).toContain(rule);
  }
  expect(media).not.toContain('safe-area-inset');
  expect(css).toContain('object-fit: contain !important; object-position: 50% 50%');
  expect(api.status().aspect).toBe(16 / 9);
  video.videoWidth = 2048;
  expect(api.status().aspect).toBe(2048 / 1080);
});

function captionEngine() {
  let loaded = true;
  const tracks = [
    {languageCode: 'en', languageName: 'English', vss_id: '.en'},
    {languageCode: 'ta', languageName: 'Tamil', vss_id: '.ta'},
  ];
  const player = {
    getOptions: () => loaded ? ['captions'] : [],
    getOption: () => loaded ? tracks : [],
    getPlayerResponse: () => ({videoDetails: {videoId: tamil}, captions: {playerCaptionsTracklistRenderer: {
      captionTracks: tracks.map(t => ({languageCode: t.languageCode, name: {simpleText: t.languageName}, vssId: t.vss_id})),
    }}}),
    unloadModule: jest.fn(() => { loaded = false; }), loadModule: jest.fn(() => { loaded = true; }),
    setOption: jest.fn(), getAvailablePlaybackRates: () => [1, 1.5, 2], getPlaybackRate: () => 1, setPlaybackRate: jest.fn(),
  };
  return {...embed(tamil, ['hd1080', 'auto'], {player}), reenable: () => { loaded = true; }};
}

test('account-default and late auto-captions are suppressed on every open, before rendering', () => {
  const session = captionEngine();
  expect(session.args.cc_load_policy).toBe('0');
  expect(session.attrs.has('data-onyx-captions')).toBe(false);
  expect(session.player.unloadModule).toHaveBeenCalledWith('captions');
  session.api.status();
  session.reenable();
  session.api.status();
  session.api.status();
  expect(session.player.unloadModule).toHaveBeenCalledTimes(2);
  expect(session.api.choose(tamil, 'Captions · Turn on')).toBe(true);
  expect(captionEngine().attrs.has('data-onyx-captions')).toBe(false);
});

test('the settings bridge toggles captions, selects a real track or speed, and retains quality selection', () => {
  const {api, attrs, player, css, window} = captionEngine();
  expect(api.qualities().levels).toEqual(['hd1080', 'auto', 'Captions · Turn on', 'Captions · English',
    'Captions · Tamil', 'Speed · 1× ✓', 'Speed · 1.5×', 'Speed · 2×']);
  expect(api.choose(english, 'Captions · Tamil')).toBe(false);
  expect(api.choose(tamil, 'Captions · Tamil')).toBe(true);
  expect(attrs.has('data-onyx-captions')).toBe(true);
  expect(player.setOption).toHaveBeenLastCalledWith('captions', 'track', expect.objectContaining({languageCode: 'ta'}));
  const gutter = parseFloat(css.get('--onyx-caption-clearance'));
  const zoom = (window.innerWidth / window.innerHeight) / (16 / 9);
  expect(gutter * zoom - (zoom - 1) * window.innerHeight / 2).toBeGreaterThanOrEqual(60);
  expect(api.qualities().levels).toContain('Captions · Tamil ✓');
  expect(api.choose(tamil, 'Speed · 1.5×')).toBe(true);
  expect(player.setPlaybackRate).toHaveBeenCalledWith(1.5);
  expect(api.choose(tamil, 'Captions · Turn off')).toBe(true);
  expect(attrs.has('data-onyx-captions')).toBe(false);
  expect(api.qualities().requested).toBe('auto');
  expect(player.setPlaybackQualityRange).not.toHaveBeenCalled();
});

test('HTML text tracks display timed cues in the reserved gutter and detach on disabling', () => {
  const listeners = new Map();
  const track = {language: 'en', label: 'English', kind: 'subtitles', mode: 'showing', activeCues: [],
    addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name)};
  const metadata = {kind: 'metadata', mode: 'hidden'};
  const {api, body} = embed(english, [], {video: {videoWidth: 1920, videoHeight: 1080, textTracks: [track, metadata]}});
  expect(track.mode).toBe('disabled');
  expect(api.choose(english, 'Captions · Turn on')).toBe(true);
  expect(track.mode).toBe('hidden');
  track.activeCues = [{text: 'A timed cue'}];
  listeners.get('cuechange')();
  const box = body.appendChild.mock.calls[0][0];
  expect(box.textContent).toBe('A timed cue');
  api.choose(english, 'Captions · Turn off');
  expect(box.textContent).toBe('');
  expect(listeners.size).toBe(0);
  expect(metadata.mode).toBe('hidden');
});

test('skip feedback follows seek direction, reuses its layer and honors reduced motion', () => {
  const cancel = jest.fn();
  const animate = jest.fn(() => ({cancel}));
  const {api, body, window} = embed(english, ['auto'], {animate});
  api.seek(10, true);
  const pulse = body.appendChild.mock.calls[0][0];
  expect(pulse.style.left).toBe('75%');
  api.seek(-10, true);
  expect(pulse.style.left).toBe('25%');
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(body.appendChild).toHaveBeenCalledTimes(1);
  window.matchMedia = () => ({matches: true});
  api.seek(10, true);
  api.seek(30, false);
  expect(animate).toHaveBeenCalledTimes(2);
});

test('frozen 4K playback retries at the same timestamp and quality at most twice until playback advances', () => {
  jest.useFakeTimers();
  try {
    let state = 1, time = 59;
    const {api, player} = embed(english, undefined, {player: {
      getPlayerState: () => state, getCurrentTime: () => time, getPlaybackQuality: () => 'hd2160',
    }});
    api.choose(english, 'hd2160');
    api.status();
    state = 3;
    api.status();
    jest.advanceTimersByTime(6000);
    expect(api.status().stall).toBeUndefined();
    jest.advanceTimersByTime(400);
    expect(api.status().stall).toMatchObject({state: 3, time: 59, quality: 'hd2160', requested: 'hd2160', attempt: 1});
    expect(player.seekTo).toHaveBeenCalledWith(59.1, true);
    time = 59.1; // The seek returned, but buffering continues without new frames.
    jest.advanceTimersByTime(6500);
    expect(api.status().stall.attempt).toBe(2);
    expect(player.seekTo.mock.calls[1][0]).toBeCloseTo(59.2);
    jest.advanceTimersByTime(12000);
    expect(api.status().stall).toBeUndefined();
    expect(player.playVideo).toHaveBeenCalledTimes(2);
    state = 1;
    api.status();
    time = 61;
    api.status();
    state = 2;
    expect(api.status().stall.attempt).toBe(1);
    expect(player.setPlaybackQualityRange.mock.calls.every(([min,max]) => min === 'hd2160' && max === min)).toBe(true);
    state = 3;
    api.toggle();
    state = 2;
    jest.advanceTimersByTime(12000);
    expect(api.status().stall).toBeUndefined();
    expect(player.playVideo).toHaveBeenCalledTimes(3);
  } finally { jest.useRealTimers(); }
});

test('trailer fits the physical window before show, consumes cutout insets at the HUD and handles hardware back', () => {
  const native = fs.readFileSync(path.join(__dirname, '../android/app/src/main/java/com/gdstream/SecurityVaultModule.kt'), 'utf8')
    .split('fun playYoutubeTrailer(')[1].split('promise.resolve(true)')[0];
  expect(native).toContain('WindowCompat.setDecorFitsSystemWindows(this, false)');
  expect(native).toContain('LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES');
  expect(native).toMatch(/Build\.VERSION_CODES\.R\)\s*\{[^}]*setFitInsetsTypes\(0\)/);
  expect(native).toContain('FLAG_LAYOUT_IN_SCREEN');
  expect(native).toMatch(/decorView\.setPadding\(0, 0, 0, 0\)\s*setLayout\(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT\)\s*}\s*dialog.show\(\)/);
  const viewportLayout = /FrameLayout.LayoutParams\(\s*ViewGroup.LayoutParams.MATCH_PARENT,\s*ViewGroup.LayoutParams.MATCH_PARENT,\s*Gravity.CENTER\s*\)/;
  expect(native.split('val playerStage =')[1].split('root.addView(playerStage)')[0]).toMatch(viewportLayout);
  expect(native.split('fun createWebView()')[1].split('var webView =')[0]).toMatch(viewportLayout);
  expect(native).toMatch(/val root = FrameLayout\(activity\).apply\s*\{\s*setBackgroundColor\(Color.BLACK\)/);
  expect(native).toMatch(/hud\.applySafeInsets\(safe.left, safe.top, safe.right, safe.bottom\)\s*androidx.core.view.WindowInsetsCompat.CONSUMED/);
  expect(native).not.toContain('hud.controls.setPadding');
  const back = native.split('if (keyCode == android.view.KeyEvent.KEYCODE_BACK)')[1].split('KEYCODE_MEDIA_PLAY_PAUSE')[0];
  expect(back).toMatch(/if \(hud.settingsOpen\)\s*\{\s*hud.closeSettings\(\)[\s\S]*?return@setOnKeyListener true\s*}\s*dialog.dismiss\(\)/);
  expect(native).not.toMatch(/(?:root|playerStage|webView)\.setPadding/);
  expect(native).toContain('override fun getDefaultVideoPoster()');
  expect(embed().head.appendChild.mock.calls[0][0].textContent).toContain('video::-webkit-media-controls');
});

// The Android trailer dialog owns the controls. Check the native wiring alongside
// the live embed bridge so these tests never depend on the main player HUD.
describe('native trailer studio controls', () => {
  const dir = path.join(__dirname, '../android/app/src/main/java/com/gdstream');
  const hud = fs.readFileSync(path.join(dir, 'TrailerStudioHud.kt'), 'utf8');
  const dialog = fs.readFileSync(path.join(dir, 'SecurityVaultModule.kt'), 'utf8')
    .split('fun playYoutubeTrailer(')[1].split('promise.resolve(true)')[0];

  test('the wide inline trailer cannot reveal its landscape HUD before the window rotates', () => {
    const host = fs.readFileSync(path.join(dir, 'InlineTrailerHost.kt'), 'utf8');
    expect(host).toContain('rootView.width > rootView.height && width > height');
    expect(host).toContain('current.awaitingLandscape && landscapeReady) current.updateMode()');
    expect(host.indexOf('current.updateMode()')).toBeLessThan(host.indexOf('super.onLayout('));
    expect(host).toContain('rootView.addOnLayoutChangeListener(windowLayout)');
    expect(hud).toMatch(/it\.fullscreen && !it\.landscapeReady[\s\S]*?controls\.visibility = View\.INVISIBLE\s+return/);
    expect(hud).toMatch(/fun showControls\(show: Boolean\) \{\s+if \(awaitingLandscape\) return/);
  });

  test('the first fullscreen gear press belongs to the native header above picture gestures', () => {
    const host = fs.readFileSync(path.join(dir, 'InlineTrailerHost.kt'), 'utf8');
    expect(dialog).toContain('root.addView(touchOverlay, 1)');
    expect(dialog.indexOf('root.addView(hud.controls)')).toBeGreaterThan(dialog.indexOf('root.addView(playerStage)'));
    expect(hud).toMatch(/for \(control in listOf\(back, gear, fit\)\)[^]*?ACTION_DOWN[^]*?requestDisallowInterceptTouchEvent\(true\)/);
    expect(hud).toContain('gear.setOnClickListener {openSettings(!restricted, gear)}');
    expect(host).toMatch(/resetSettingsForRotation\(\)[^]*?view.fullscreen = fullscreen[^]*?view.requestStageLayout\(\)/);
    expect(hud.split('fun resetSettingsForRotation()')[1].split('fun closeSettings()')[0])
      .toMatch(/settings.animate\(\).cancel\(\)[^]*?settings.visibility = View.GONE/);
  });

  test('landscape re-entry retains active video levels during resize and remeasures both scrollable tabs', () => {
    const choices = ['hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'auto'];
    const {api, player, window} = embed(english, choices);
    expect(api.qualities().levels).toEqual(choices);
    expect(api.choose(english, 'hd1440')).toBe(true);
    player.getAvailableQualityLevels = () => [];
    for (const [width, height] of [[390, 844], [844, 390]]) {
      window.innerWidth = width;
      window.innerHeight = height;
      api.status();
      expect(api.qualities()).toMatchObject({videoId: english, levels: choices, requested: 'hd1440'});
    }
    player.getAvailableQualityLevels = () => ['hd720', 'auto'];
    expect(api.qualities().levels).toEqual(['hd720', 'auto']);
    expect(embed(tamil, []).api.qualities().levels).toEqual([]);
    expect(hud).toContain('optionsScroll.layoutParams.height = trailerOptionsHeight(height, chrome, dp(48), options.childCount)');
    expect(hud).toMatch(/clearRows\(\)\s+if \(forQuality\) onQuality\(\) else onLanguage\(\)/);
    expect(hud).toMatch(/options.addView\(row\)\s+requestOptionsLayout\(\)/);
    expect(dialog).toContain('info.languages.forEach { opt ->');
    expect(hud.split('fun resetSettingsForRotation()')[1].split('fun closeSettings()')[0])
      .not.toMatch(/onQuality|onLanguage|clearRows|removeAllViews/);
  });

  test('inline portrait uses close and fullscreen, with a solid bottom sheet sharing the live track actions', () => {
    expect(hud).toContain('if (portrait) "Close trailer" else "Back"');
    expect(hud).toContain('if (portrait) "Fullscreen" else "Fit"');
    expect(hud).toMatch(/if \(!settingsOpen && portrait\)[\s\S]*?openSheet\(\)/);
    expect(hud).toContain('panel.background = box(Color.parseColor("#12141B"), 20)');
    expect(hud).toContain('setGravity(Gravity.BOTTOM)');
    expect(hud).toContain('setDuration(210)');
    expect(hud).toContain('dialog.setCanceledOnTouchOutside(true)');
    expect(hud).toContain('button(text("Quality"');
    expect(hud).toContain('button(text("Language"');
    expect(dialog).toContain('if (host == null) 5000L else 2800L');
    expect(dialog).toContain('if (hud.portrait) return@setOnTouchListener true');
    expect(dialog).toContain('host?.signal("fullscreen")');
    expect(dialog).toContain('host?.dispose = ::releaseTrailer');
  });

  test('portrait seeks notify the shared pill without a second native or embed bubble', () => {
    const animate = jest.fn();
    const {api, player} = embed(english, ['auto'], {animate});
    api.seek(10, true, false);
    expect(player.seekTo).toHaveBeenCalledWith(52, true);
    expect(animate).not.toHaveBeenCalled();
    expect(dialog).toContain('window.gdTrailer?.seek($delta, true, ${!hud.portrait})');
    expect(dialog).toMatch(/if \(hud\.portrait\) \{\s*host\?\.signal\(if \(deltaSec > 0\) "seekForward" else "seekBack"\)\s*return/);
    expect(hud).toContain('rewind.alpha = if (portrait && side == "left") 0f else 1f');
    expect(hud).toContain('forward.alpha = if (portrait && side == "right") 0f else 1f');
  });

  test('glass transport floats over a transparent center with tactile, tabular scrubbing', () => {
    const scrim = hud.split('val controls = FrameLayout')[1].split('private val top')[0];
    expect(scrim).toContain('Orientation.TOP_BOTTOM');
    expect(scrim.match(/0x0007080C/g)).toHaveLength(3);
    expect(hud).toContain('if (focused) Color.WHITE else 0x24FFFFFF');
    expect(hud).toContain('pressScale(0.94f)');
    expect(hud).toMatch(/private fun icon\([\s\S]*?tick\(this\)[\s\S]*?glass = true/);
    for (const button of ['back', 'gear', 'fit', 'rewind', 'play', 'forward']) {
      expect(hud).toContain('val ' + button + ' = icon(');
    }
    expect(hud).toContain('if (!television) view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)');
    expect(hud).toContain('fontFeatureSettings = "tnum"');
    expect(hud).toMatch(/val elapsed = timestamp\("00:00"\)\s+val remaining = timestamp\("-00:00"\)/);
    expect(hud).toContain('progressTintList = ColorStateList.valueOf(ruby)');
    expect(hud).toContain('tick(seek)');
    expect(hud).toContain('growHandle.setFloatValues(handle.sizeFactor, if (active) 1f else 0.65f)');
    expect(hud).toMatch(/ACTION_DOWN -> scrub\(true\)\s+MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> scrub\(false\)\s+}\s+false/);
    expect(hud).not.toContain('setOnSeekBarChangeListener');
    expect(dialog.match(/hud\.seek\.setOnSeekBarChangeListener\(object/g)).toHaveLength(3);
  });

  test('tap and auto-hide share one interruptible fade that stays visible on pause, scrubs and settings', () => {
    const {api, player} = embed();
    api.toggle();
    player.getPlayerState = () => 2;
    expect(api.status().playing).toBe(false);
    expect(dialog).toContain('hud.playing(state.optBoolean("playing"))');
    expect(dialog).toContain('setControlsShown(!hud.controlsShown)');
    expect(dialog).toContain('hideControlsRunnable = Runnable { hud.showControls(false) }');
    expect(hud).toContain('if (!playing) showControls(true)');
    expect(hud).toContain('if (!show && (!playing || scrubbing || settingsOpen || restricted)) return');
    expect(hud).toMatch(/controls\.animate\(\)\.cancel\(\)\s+if \(show\) controls.visibility = View.VISIBLE/);
    expect(hud).toMatch(/controls\.animate\(\)\.alpha\(if \(show\) 1f else 0f\)\s+\.setDuration\(220\)/);
    expect(hud).toContain('if (!controlsShown) controls.visibility = View.GONE');
    expect(dialog).toContain('hud.onInteraction = ::resetAutoHideTimer');
  });

  test('inset glass settings keep the selected row, close control and both track callbacks', () => {
    expect(hud).toContain('settings.setPadding(dp(20) + left, dp(12) + topInset, dp(20) + right, dp(12) + bottom)');
    expect(hud).toContain('background = glassSurface(24, panel = true)');
    expect(hud).toContain('panel.addView(optionsScroll, LinearLayout.LayoutParams(-1, dp(48)))');
    expect(hud).toContain('close.setOnClickListener { closeSettings() }');
    expect(hud).toContain('row.isSelected = selected');
    expect(hud).toMatch(/if \(selected\) \{\s+val accent = box\(ruby,[^}]+}[\s\S]*?row.text = "✓/);
    expect(hud).toContain('if (forQuality) onQuality() else onLanguage()');
    expect(hud).toContain('row.setOnClickListener { action() }');
    expect(hud).toContain('opener.requestFocus()');
    expect(dialog).toContain('hud.option(opt.label, opt.langName == activeLangLabel)');
    expect(dialog).toContain('selectLanguage(opt)');
    expect(dialog).toContain('key == menu.optString("requested")');
    const first = embed();
    expect(first.api.choose(english, 'hd2160')).toBe(true);
    expect(first.api.qualities().requested).toBe('hd2160');
    expect(first.player.seekTo).not.toHaveBeenCalled();
    const next = embed(tamil);
    expect(next.api.qualities().videoId).toBe(tamil);
    expect(next.api.choose(english, 'hd2160')).toBe(false);
    expect(next.api.choose(tamil, 'hd2160')).toBe(true);
    expect(next.player.setPlaybackQualityRange).toHaveBeenCalledWith('hd2160', 'hd2160');
  });
});

test('transport button, buffering arc and caption use the same unpadded viewport center', () => {
  const hud = fs.readFileSync(path.join(__dirname, '../android/app/src/main/java/com/gdstream/TrailerStudioHud.kt'), 'utf8');
  const insets = hud.split('fun applySafeInsets(')[1].split('\n    }')[0];
  expect([...insets.matchAll(/(\w+)\.setPadding\(/g)].map(match => match[1])).toEqual(['top', 'timeline', 'settings']);
  expect(hud).toContain('controls.addView(center, frame(-1, -2, Gravity.CENTER))');
  const transport = hud.split('val center = row().apply {')[1].split('controls.addView(center')[0];
  expect(transport).toMatch(/gravity = Gravity.CENTER\s+addView\(rewind\)\s+addView\(play,[^\n]*setMargins\(dp\(54\), 0, dp\(54\), 0\)[^\n]*\n\s*addView\(forward\)/);
  expect(hud).toContain('addView(arc, frame(dp(30), dp(30), Gravity.CENTER))');
  expect(hud).toMatch(/private val caption = text\("", 12\).apply \{[^}]*gravity = Gravity.CENTER/);
  expect(hud).toContain('addView(caption, frame(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))');
  expect(hud).toContain('caption.translationY = dp(48).toFloat()');
  expect(hud).not.toMatch(/controls\.animate\(\)[^\n]*\.translation[XY]/);
});

describe('HTML5 trailer recovery', () => {
  const id = 'Krs0VDIjhmE';
  function session(replacement) {
    let state = replacement ? 3 : 1;
    let time = replacement ? replacement.startSeconds : 59.716076;
    const {api, player} = embed(id, undefined, {replacement, player: {
      getPlayerState: () => state, getCurrentTime: () => time, getPlaybackQuality: () => 'hd2160',
    }});
    api.status();
    const fail = () => player.addEventListener.mock.calls.find(([name]) => name === 'onError')[1]({data: 5});
    return {api, player, fail, position: (s, t) => { state = s; time = t; }};
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test.each(['second error', 'timeout'])('a %s escalates from in-player reload to one new embed at the same 4K position', trigger => {
    const first = session();
    first.fail();
    first.position(-1, 59.716076);
    expect(first.api.status()).toMatchObject({
      error: {errorCode: 5, state: -1, time: 59.716076, quality: 'hd2160', requested: 'auto'},
      recovery: {attempt: 1, outcome: 'reload', startSeconds: 59, requested: 'hd2160'},
    });
    expect(first.player.loadVideoById).toHaveBeenCalledWith({videoId: id, startSeconds: 59, suggestedQuality: 'hd2160'});
    expect(first.player.playVideo).toHaveBeenCalledTimes(1);
    expect(first.player.seekTo).not.toHaveBeenCalled();
    first.position(-1, 0);
    jest.advanceTimersByTime(4499);
    expect(first.api.status().recovery).toBeUndefined();
    if (trigger === 'second error') first.fail();
    else jest.advanceTimersByTime(1);
    const next = first.api.status().recovery;
    expect(next).toMatchObject({attempt: 2, outcome: 'remount', startSeconds: 59, requested: 'hd2160'});
    expect(first.api.status().recovery).toBeUndefined();

    const second = session({startSeconds: next.startSeconds, requested: next.requested});
    expect(second.api.qualities().requested).toBe('hd2160');
    if (trigger === 'second error') {
      second.fail();
      expect(second.api.status().recovery).toMatchObject({attempt: 2, outcome: 'failed'});
      jest.advanceTimersByTime(15000);
      expect(second.api.status().recovery).toBeUndefined();
    } else {
      second.position(1, 60);
      expect(second.api.status().recovery).toMatchObject({attempt: 2, outcome: 'playing'});
    }
    expect(second.player.loadVideoById).not.toHaveBeenCalled();
    for (const {player} of [first, second]) {
      expect(player.setPlaybackQualityRange.mock.calls).toEqual([['hd2160', 'hd2160']]);
    }
  });

  test('unexpected UNSTARTED without an error recovers the last position and respects a subsequent pause', () => {
    const {api, player, fail, position} = session();
    position(-1, 0);
    expect(api.status().recovery).toMatchObject({attempt: 1, outcome: 'reload', startSeconds: 59});
    api.toggle();
    fail();
    jest.advanceTimersByTime(12000);
    expect(api.status().recovery).toBeUndefined();
    expect(player.pauseVideo).toHaveBeenCalledTimes(1);
    expect(player.loadVideoById).toHaveBeenCalledTimes(1);
  });

  test('Auto uses the rendition at failure even if the stream just switched to 4K', () => {
    let quality = 'hd720';
    let state = 1;
    const {api, player} = embed(id, undefined, {player: {
      getPlaybackQuality: () => quality, getPlayerState: () => state,
    }});
    api.status();
    quality = 'hd2160';
    state = -1;
    expect(api.status().recovery.requested).toBe('hd2160');
    expect(player.setPlaybackQualityRange).toHaveBeenLastCalledWith('hd2160', 'hd2160');
  });

  test('a successful first reload resumes without remounting or repeating the error', () => {
    const {api, player, fail, position} = session();
    api.choose(id, 'hd2160');
    fail();
    expect(api.status().recovery.outcome).toBe('reload');
    position(1, 60.2);
    expect(api.status().recovery).toMatchObject({attempt: 1, outcome: 'playing', requested: 'hd2160'});
    jest.advanceTimersByTime(5000);
    position(1, 65);
    expect(api.status().recovery).toBeUndefined();
    expect(player.loadVideoById).toHaveBeenCalledTimes(1);
  });

  test('manual pause before Error 5 suppresses both recovery stages', () => {
    const {api, player, fail, position} = session();
    api.toggle();
    position(-1, 59);
    fail();
    jest.advanceTimersByTime(10000);
    expect(api.status().recovery).toBeUndefined();
    expect(player.loadVideoById).not.toHaveBeenCalled();
    expect(player.playVideo).not.toHaveBeenCalled();
  });

  test('a replacement Android WebView uses the same embed, origin, cookies and hardware settings', () => {
    const native = fs.readFileSync(path.join(__dirname, '../android/app/src/main/java/com/gdstream/SecurityVaultModule.kt'), 'utf8')
      .split('fun playYoutubeTrailer(')[1].split('promise.resolve(true)')[0];
    for (const required of ['settings.domStorageEnabled = true', 'settings.javaScriptEnabled = true',
      'settings.mediaPlaybackRequiresUserGesture = false', 'FLAG_HARDWARE_ACCELERATED',
      'CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)', 'https://www.youtube.com/embed/',
      'android.net.Uri.encode(origin)', 'mapOf("Referer" to "$origin/")', '&start=$start&vq=',
      'disposeWebView()', 'webView = createWebView()', 'webChromeClient = posterClient', 'loadTrailer(currentVideoId, JSONObject()',
      'appendDebugLog("TRAILER_INIT"', 'appendDebugLog("TRAILER_RECOVERY"']) expect(native).toContain(required);
    expect(native).not.toContain('settings.userAgentString');
    expect(native).not.toContain('shouldInterceptRequest');
  });
});

test('trailer browser waits for the native dialog and cannot remount after dismissal', () => {
  const source = fs.readFileSync(path.join(__dirname, '../android/app/src/main/java/com/gdstream/SecurityVaultModule.kt'), 'utf8');
  const dialog = source.split('fun playYoutubeTrailer(')[1].split('promise.resolve(true)')[0];
  const mount = dialog.split('fun openWeb(')[1].split('fun openNative(')[0];
  expect(mount).toMatch(/ioExecutor.execute[\s\S]*trailerControlsScript[\s\S]*uiHandler.post/);
  expect(mount).toContain('root.postOnAnimationDelayed(mount');
  expect(mount).toContain('generation == ticket && (dialog?.isShowing ?: (host?.hud === hud))');
  expect(mount).toMatch(/current\(\) && root.isAttachedToWindow[\s\S]*mountWeb\(/);
  expect(dialog).toContain('pendingMount?.let { root.removeCallbacks(it) }');
  expect(dialog).toMatch(/override fun dismiss\(\)[\s\S]*clearTrailerSession\(\)[\s\S]*super.dismiss\(\)/);
  const dispose = dialog.split('fun disposeWebView()')[1].split('fun clearEngine()')[0];
  expect(dispose).toMatch(/activeWebView = null[\s\S]*stopLoading[\s\S]*about:blank[\s\S]*removeView[\s\S]*destroy/);
  expect(dialog).not.toContain('setLayerType(View.LAYER_TYPE_HARDWARE');
});

test('native fatal errors hand position, current quality and pause intent to the WebView; the restriction card leaves language navigation accessible', () => {
  const dir = path.join(__dirname, '../android/app/src/main/java/com/gdstream');
  const controller = fs.readFileSync(path.join(dir, 'SecurityVaultModule.kt'), 'utf8').split('fun playYoutubeTrailer(')[1];
  expect(controller).toContain('openWeb(position, selected.getString("quality"), view.paused)');
  expect(controller).toContain('if (selected !== track) playTrack(track, view.position)');
  const hud = fs.readFileSync(path.join(dir, 'TrailerStudioHud.kt'), 'utf8');
  expect(hud).toContain('Age-Restricted Trailer');
  expect(hud).toContain('Watch on YouTube');
  expect(hud).toContain('timeline.visibility = visible');
  expect(hud).toContain('watch.requestFocus()');
});

test('a fallback embed can report an explicit embedding denial before video data is ready', () => {
  const {api} = embed(english, [], {player: {getVideoData: () => ({}),
    getPlayerResponse: () => ({playabilityStatus: {playableInEmbed: false, reason: 'Embedding disabled'}})}});
  expect(api.status()).toMatchObject({videoId: english, error: {errorCode: 101}});
  expect(api.status()).toBeNull();
});


test.each([true, false])('an explicit age gate advances the WebView queue with an identified player: %s', identified => {
  const {api} = embed(tamil, [], {player: {
    getVideoData: () => identified ? {video_id: tamil} : {},
    getPlayerState: () => -1,
  }, gate: {textContent: 'Sign in to confirm your age'}});
  expect(api.status()).toMatchObject({videoId: tamil, error: {errorCode: 101}});
  expect(api.status()).toBeNull();
});

test('a sign-in bot check does not report an age-restricted trailer', () => {
  const {api} = embed(tamil, [], {player: {getVideoData: () => ({})},
    gate: {textContent: 'Sign in to confirm you’re not a bot'}});
  expect(api.status()).toBeNull();
});
