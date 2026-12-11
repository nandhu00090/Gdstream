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
    seekTo: jest.fn(), pauseVideo: jest.fn(), playVideo: jest.fn(), ...extras.player,
  };
  const viewport = {};
  const attrs = new Map();
  const css = new Map();
  const video = extras.video || {videoHeight: 1080, videoWidth: 1920};
  const body = {appendChild: jest.fn(), animate: extras.animate};
  const context = {
    Date,
    window: {innerWidth: 900, innerHeight: 400, ytplayer: {config: {args: {cc_load_policy: '1'}}}},
    location: {origin: 'https://www.youtube-nocookie.com', pathname: '/embed/' + id},
    document: {
      documentElement: {
        removeAttribute: key => attrs.delete(key), setAttribute: (key, value) => attrs.set(key, value),
        style: {setProperty: (key, value) => css.set(key, value)},
      },
      getElementById: () => player,
      querySelector: name => name === 'video' ? video : viewport,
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
  expect(hud).toContain('openSettings(true, gear)');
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
    time = 0; // An unstarted player can lose its reported position.
    state = -1;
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

test('trailer dialog covers the cutout with black video and applies safe insets to HUD controls', () => {
  const native = fs.readFileSync(path.join(__dirname, '../android/app/src/main/java/com/gdstream/SecurityVaultModule.kt'), 'utf8')
    .split('fun playYoutubeTrailer(')[1].split('promise.resolve(true)')[0];
  expect(native).toContain('WindowCompat.setDecorFitsSystemWindows(this, false)');
  expect(native).toContain('LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES');
  expect(native).toContain('dialog.window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)');
  expect(native).toMatch(/val root = FrameLayout\(activity\).apply\s*\{\s*setBackgroundColor\(Color.BLACK\)/);
  expect(native).toContain('hud.controls.setPadding(safe.left');
  expect(native).not.toMatch(/(?:root|playerStage|webView)\.setPadding/);
  expect(native).toContain('override fun getDefaultVideoPoster()');
  expect(embed().head.appendChild.mock.calls[0][0].textContent).toContain('video::-webkit-media-controls');
});
