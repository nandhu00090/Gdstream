// Installed in the top-level YouTube document before Android reveals the WebView.
(() => {
  const videoId = location.pathname.split('/')[2];
  if (location.origin !== 'https://www.youtube.com' ||
      !/^\/embed\/[\w-]{11}$/.test(location.pathname)) return;
  if (window.gdTrailer) return videoId;

  let viewport = document.querySelector('meta[name="viewport"]');
  if (!viewport) {
    viewport = document.createElement('meta');
    viewport.name = 'viewport';
    document.head.appendChild(viewport);
  }
  viewport.content = 'width=device-width, initial-scale=1, viewport-fit=cover';

  // When the embed is still booting, also set its initial player parameter.
  // Already-mounted players are handled below, independently of account defaults.
  const playerArgs = window.ytplayer?.config?.args;
  if (playerArgs && Object.isExtensible(playerArgs)) playerArgs.cc_load_policy = '0';

  const root = document.documentElement;
  const style = document.createElement('style');
  style.textContent = `
    html, body { width: 100%; height: 100%; overflow: hidden; margin: 0; padding: 0; background: #000; }
    #player, #movie_player, #movie_player .html5-video-container, #movie_player video.html5-main-video {
      position: absolute !important; inset: 0 !important; box-sizing: border-box !important;
      width: 100% !important; height: 100% !important; max-width: none !important; max-height: none !important;
      margin: 0 !important; padding: 0 !important; transform: none !important;
    }
    #player, #movie_player { position: fixed !important; background: #000; }
    #movie_player video.html5-main-video { object-fit: contain !important; object-position: 50% 50% !important; }
    video::-webkit-media-controls { display: none !important; }
    video { background: #000; }
    ytm-watch-player-controls,
    #movie_player .ytp-chrome-top, #movie_player .ytp-chrome-bottom,
    #movie_player .ytp-gradient-top, #movie_player .ytp-gradient-bottom,
    #movie_player .ytp-impression-link, #movie_player .ytp-spinner { display: none !important; }
    html:not([data-onyx-captions]) .ytp-caption-window-container,
    html:not([data-onyx-captions]) .caption-window { visibility: hidden !important; }
    html:not([data-onyx-captions]) video::cue { color: transparent; background-color: transparent; text-shadow: none; }
    #movie_player .ytp-caption-window-container {
      position: absolute !important; left: 0 !important; right: 0 !important;
      bottom: calc(var(--onyx-caption-clearance, 60px) + env(safe-area-inset-bottom, 0px)) !important;
      height: auto !important; top: 0 !important;
    }
    #movie_player .ytp-caption-window-bottom {
      top: auto !important; bottom: 0 !important; margin-bottom: 0 !important;
    }
    #movie_player .ytp-caption-segment { text-shadow: 0 1px 3px #000; }
    #onyx-trailer-pulse {
      position: fixed; top: 50%; width: 104px; height: 104px; margin: -52px; border-radius: 50%;
      background: radial-gradient(circle, rgba(255,255,255,.02) 40%, rgba(255,255,255,.13) 85%, transparent 87%);
      opacity: 0; pointer-events: none;
    }
    #onyx-trailer-cue {
      position: fixed; left: 50%; bottom: calc(var(--onyx-caption-clearance, 60px) + env(safe-area-inset-bottom, 0px));
      transform: translateX(-50%); z-index: 10; box-sizing: border-box; width: max-content; max-width: 78%;
      padding: .25em .65em; border-radius: .4em; background: rgba(11,13,18,.8);
      color: white; font: 500 clamp(14px, 4vh, 22px)/1.25 sans-serif; text-align: center;
      text-shadow: 0 1px 3px #000; white-space: pre-line; pointer-events: none;
    }
    html:not([data-onyx-captions]) #onyx-trailer-cue, #onyx-trailer-cue:empty { display: none; }
  `;
  document.head.appendChild(style);
  root.removeAttribute('data-onyx-captions');

  function player() {
    const current = document.getElementById('movie_player');
    const id = current?.getVideoData?.()?.video_id;
    // An already identified player may momentarily drop its video data on Error 5.
    if (id === videoId || (!id && current && current === observedPlayer)) return current;
    return null;
  }
  // The same embed can briefly report no levels while its surface resizes.
  // Retain only renditions actually reported by this player for this video.
  const knownLevels = new WeakMap();
  function levels(current) {
    if (typeof current?.setPlaybackQualityRange !== 'function') return [];
    const options = current.getAvailableQualityLevels?.();
    const available = Array.isArray(options) ? [...new Set(options.filter(q => typeof q === 'string' && q))] : [];
    if (available.length) knownLevels.set(current, available);
    return knownLevels.get(current) || [];
  }

  // A preference saved by YouTube can turn CC on again after the first frame, a
  // quality switch or an ad. The stylesheet also covers that asynchronous interval.
  let captions = false;
  let captionPlayer;
  let selectedLanguage = '';
  let appliedLanguage = '';
  let moduleWasLoaded = false;
  let disableOnReady = true;
  let cueTrack;
  let cueBox;
  let clearance = 0;
  let seekPulse;
  let pulseAnimation;
  const replacement = window.onyxTrailerRecovery;
  let requested = replacement?.requested || window.onyxTrailerStart?.quality || 'auto';
  let lastQuality = '';
  let recovery = replacement ? {...replacement, attempt: 2, since: Date.now()} : null;
  let errorEvents = 0;
  let handledEvents = 0;

  let wantsPlay = replacement ? true : !window.onyxTrailerStart?.paused;
  let started = false;
  let attempts = 0;
  let lastTime = 0;
  let lastProgress = Date.now();
  let previousState;
  let lastMismatch = '';
  let errorCode = null;
  let reportedError = null;
  let observedPlayer;
  function onError(event) {
    errorEvents++;
    errorCode = typeof event === 'number' ? event : event?.data;
  }
  function resetWatch(time) {
    lastTime = time;
    lastProgress = Date.now();
    attempts = 0;
  }
  function monitor(current, video, state, time, quality) {
    if (current !== observedPlayer) {
      observedPlayer?.removeEventListener?.('onError', onError);
      observedPlayer = current;
      current?.addEventListener?.('onError', onError);
      lastMismatch = '';
    }
    const code = errorCode ?? video?.error?.code ?? null;
    const newError = code === 5 && (errorEvents !== handledEvents || reportedError !== 5);
    handledEvents = errorEvents;
    const activeQuality = quality && quality !== 'auto' && quality !== 'unknown' ? quality : '';
    if (state === 1 && activeQuality) lastQuality = activeQuality;
    const details = {state, time, quality, requested, errorCode: code};
    const error = code != null && (newError || reportedError !== code) ? details : null;
    reportedError = code;
    if (document.hidden || !wantsPlay || (state === 0 && !recovery && code !== 5) || !Number.isFinite(time)) {
      resetWatch(time);
      if (state === 0) started = false;
      return {error};
    }
    if (recovery) {
      if (recovery.terminal) return {error};
      if (recovery.attempt === 2 && current && !recovery.lockApplied && requested !== 'auto' && current.setPlaybackQualityRange) {
        current.setPlaybackQualityRange(requested, requested);
        recovery.lockApplied = true;
      }
      if (state === 1 && time >= recovery.startSeconds - 1 && !newError &&
          (requested === 'auto' || requested === quality)) {
        const success = {attempt: recovery.attempt, outcome: 'playing', startSeconds: recovery.startSeconds, requested, quality, time};
        recovery = null;
        errorCode = null;
        resetWatch(time);
        return {error, recovery: success};
      }
      if (newError || Date.now() - recovery.since >= (recovery.attempt === 1 ? 4500 : 12000)) {
        const remount = recovery.attempt === 1;
        recovery.terminal = true;
        return {error, recovery: {attempt: 2, outcome: remount ? 'remount' : 'failed',
          startSeconds: recovery.startSeconds, requested, quality, state, errorCode: code}};
      }
      return {error};
    }
    if (newError || (state === -1 && (started || time > 0))) {
      if (requested === 'auto') requested = activeQuality || lastQuality || 'auto';
      const startSeconds = Math.max(0, Math.floor(time || lastTime));
      recovery = {attempt: 1, startSeconds, requested, since: Date.now()};
      try {
        current.loadVideoById({videoId, startSeconds, suggestedQuality: requested});
        if (requested !== 'auto') current.setPlaybackQualityRange?.(requested, requested);
        current.playVideo();
      } catch {
        recovery.since -= 4500; // Escalate on the next status poll.
      }
      return {error, recovery: {attempt: 1, outcome: 'reload', startSeconds, requested, quality, state, errorCode: code}};
    }
    const mismatch = requested !== 'auto' && quality !== requested ? quality : '';
    if (mismatch && mismatch !== lastMismatch) current.setPlaybackQualityRange(requested, requested);
    lastMismatch = mismatch;
    if (state === 1 || state === 3) started = true;
    // A seek can land on a keyframe and jump the clock without decoding
    // anything. Only successive playing samples clear the retry budget.
    const position = time;
    if (position > lastTime + 0.05 || position < lastTime - 0.5) {
      if (state === 1 && previousState === 1 && time > lastTime) attempts = 0;
      lastTime = position;
      lastProgress = Date.now();
    }
    previousState = state;
    if (!started) { lastProgress = Date.now(); return {error}; }
    const stopped = state === 2;
    const frozen = Date.now() - lastProgress > 6000;
    if (attempts < 2 && ((stopped && (attempts === 0 || frozen)) || ((state === 3 || state === 1) && frozen))) {
      attempts++;
      lastProgress = Date.now();
      // Discount our own seek when deciding whether playback actually resumed.
      lastTime = position + 0.1;
      if (requested !== 'auto') current.setPlaybackQualityRange(requested, requested);
      current.seekTo(lastTime, true);
      current.playVideo();
      return {error, stall: {...details, resumeAt: lastTime, attempt: attempts}};
    }
    return {error};
  }

  function mediaTracks(video) {
    return Array.from(video?.textTracks || []).filter(track => track.kind === 'captions' || track.kind === 'subtitles');
  }
  function tracksOption(current) {
    // YouTube versions differ on whether an unloaded captions module can be queried.
    try { return current.getOption?.('captions', 'tracklist'); } catch { return []; }
  }
  function captionTracks(current, video) {
    const byId = new Map();
    function add(id, label, provider, media) {
      if (!id) return;
      const existing = byId.get(id);
      byId.set(id, {id, label: label || existing?.label || id, provider: provider || existing?.provider, media: media || existing?.media});
    }
    // The module's tracklist may be absent until loaded. Player response metadata
    // lets the settings sheet enumerate available tracks while captions are off.
    const response = current.getPlayerResponse?.();
    if (response?.videoDetails?.videoId === videoId) {
      for (const track of response.captions?.playerCaptionsTracklistRenderer?.captionTracks || []) {
        const label = track.name?.simpleText || track.name?.runs?.map(run => run.text).join('');
        add(track.vssId || track.languageCode, label, {languageCode: track.languageCode, kind: track.kind});
      }
    }
    const available = tracksOption(current);
    if (Array.isArray(available)) for (const track of available) {
      add(track.vss_id || track.vssId || track.languageCode, track.displayName || track.languageName, track);
    }
    for (const track of mediaTracks(video)) add(track.language || track.label, track.label, null, track);
    return [...byId.values()];
  }

  function renderCues() {
    if (!cueBox) return;
    const cues = Array.from(cueTrack?.activeCues || []);
    cueBox.textContent = cues.map(cue => cue.getCueAsHTML?.().textContent ?? cue.text ?? '').join('\n');
  }
  function useCueTrack(track) {
    if (cueTrack === track) return;
    if (cueTrack) {
      cueTrack.removeEventListener('cuechange', renderCues);
      cueTrack.mode = 'disabled';
    }
    cueTrack = track;
    if (track) {
      if (!cueBox) {
        cueBox = document.createElement('div');
        cueBox.id = 'onyx-trailer-cue';
        document.body.appendChild(cueBox);
      }
      // Keep cue timing from the browser and render above the native scrubber.
      track.mode = 'hidden';
      track.addEventListener('cuechange', renderCues);
    }
    renderCues();
  }

  function syncCaptions(current, video) {
    if (current !== captionPlayer) {
      captionPlayer = current;
      appliedLanguage = '';
      // Suppress a module which was active before the first status event.
      moduleWasLoaded = false;
      disableOnReady = true;
      useCueTrack(undefined);
    }
    if (!current) return;
    const modules = current.getOptions?.();
    const loaded = Array.isArray(modules) && modules.includes('captions');
    if (!captions) {
      useCueTrack(undefined);
      if (disableOnReady || loaded && !moduleWasLoaded) {
        try { current.unloadModule?.('captions'); } catch { /* CSS still suppresses cues. */ }
        disableOnReady = false;
      }
      for (const track of mediaTracks(video)) if (track.mode === 'showing') track.mode = 'disabled';
      appliedLanguage = '';
    } else if (!appliedLanguage || loaded && !moduleWasLoaded || cueTrack && !mediaTracks(video).includes(cueTrack)) {
      const tracks = captionTracks(current, video);
      const choice = tracks.find(track => track.id === selectedLanguage) || tracks[0];
      if (choice?.provider && typeof current.setOption === 'function') {
        useCueTrack(undefined);
        try {
          current.setOption('captions', 'track', choice.provider);
          appliedLanguage = choice.id;
        } catch {
          // The module can be mounting. Retry when getOptions reports it ready.
          appliedLanguage = loaded ? '' : choice.id;
        }
      } else if (choice?.media) {
        for (const track of mediaTracks(video)) if (track !== choice.media) track.mode = 'disabled';
        useCueTrack(choice.media);
        appliedLanguage = choice.id;
      }
    }
    if (cueTrack && cueTrack.mode !== 'hidden') cueTrack.mode = 'hidden';
    moduleWasLoaded = loaded;
  }

  function captionRows(current, video) {
    const tracks = captionTracks(current, video);
    const rows = new Map();
    const metadata = current.getPlayerResponse?.();
    if (!captions && !tracks.length && (metadata?.videoDetails?.videoId === videoId || typeof current.loadModule !== 'function')) return rows;
    function set(enabled, language = '') {
      captions = enabled;
      selectedLanguage = language;
      appliedLanguage = '';
      if (enabled) {
        try { current.loadModule?.('captions'); } catch {
          if (!mediaTracks(video).length) {
            captions = false;
            root.removeAttribute('data-onyx-captions');
            disableOnReady = true;
            syncCaptions(current, video);
            return false;
          }
        }
        positionCaptions(video);
        root.setAttribute('data-onyx-captions', '');
      } else {
        root.removeAttribute('data-onyx-captions');
        disableOnReady = true;
      }
      syncCaptions(current, video);
      return true;
    }
    rows.set(captions ? 'Captions · Turn off' : 'Captions · Turn on', () => set(!captions));
    if (tracks.length > 1) for (const track of tracks) {
      const name = tracks.some(other => other !== track && other.label === track.label)
        ? track.label + ' (' + track.id + ')' : track.label;
      const selected = captions && track.id === (selectedLanguage || appliedLanguage);
      rows.set('Captions · ' + name + (selected ? ' ✓' : ''), () => set(true, track.id));
    }
    return rows;
  }

  // The existing Android sheet takes display strings and passes the selected one
  // back to choose(). Keep the actual quality keys intact for its resolution badge.
  function settings(current, video) {
    const rows = captionRows(current, video);
    if (typeof current.setPlaybackRate === 'function') {
      const rates = current.getAvailablePlaybackRates?.() || [];
      const active = current.getPlaybackRate?.();
      if (rates.length > 1) for (const rate of rates) {
        if (!Number.isFinite(rate) || rate <= 0) continue;
        rows.set('Speed · ' + rate + '×' + (rate === active ? ' ✓' : ''), () => {
          current.setPlaybackRate(rate);
          return true;
        });
      }
    }
    return rows;
  }

  function positionCaptions(video) {
    if (!captions || !video?.videoHeight || !window.innerWidth || !window.innerHeight) return;
    // Android scales the entire WebView around its center in Fill. Reserve a
    // scrubber-height gutter even after that crop, without resizing the video.
    const aspect = video.videoWidth / video.videoHeight;
    const viewportAspect = window.innerWidth / window.innerHeight;
    const zoom = Math.max(aspect / viewportAspect, viewportAspect / aspect);
    const bottom = Math.ceil((window.innerHeight * (zoom - 1) / 2 + 60) / zoom);
    if (Number.isFinite(bottom) && clearance !== bottom) {
      clearance = bottom;
      root.style.setProperty('--onyx-caption-clearance', bottom + 'px');
    }
  }
  function pulseSkip(right) {
    if (!document.body?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (!seekPulse) {
      seekPulse = document.createElement('div');
      seekPulse.id = 'onyx-trailer-pulse';
      document.body.appendChild(seekPulse);
    }
    seekPulse.style.left = right ? '75%' : '25%';
    pulseAnimation?.cancel();
    pulseAnimation = seekPulse.animate([{opacity: 0.85, transform: 'scale(0.75)'},
      {opacity: 0, transform: 'scale(1.25)'}], {duration: 240, easing: 'ease-out'});
  }

  syncCaptions(player(), document.querySelector('video'));
  window.gdTrailer = {
    status() {
      const current = player();
      // An age gate can replace the player, or appear inside an already identified player.
      const element = document.getElementById('movie_player');
      const response = element?.getPlayerResponse?.();
      const responseId = response?.videoDetails?.videoId || element?.getVideoData?.()?.video_id;
      if ((!responseId || responseId === videoId) && (!current || current.getPlayerState?.() !== 1)) {
        const status = response?.playabilityStatus;
        const gate = document.querySelector('.ytp-error-content, yt-playability-error-supported-renderers');
        const reason = [status?.reason, gate?.textContent].filter(Boolean).join(' ');
        const ageGate = status?.status === 'AGE_CHECK_REQUIRED' || /confirm your age|age[- ]restricted|age verification/i.test(reason);
        if (ageGate || status?.playableInEmbed === false || status?.status === 'UNPLAYABLE') {
          if (reportedError === 101) return null;
          reportedError = 101;
          return {videoId, error: {errorCode: 101, state: -1, requested, reason}};
        }
      }
      if (!current) {
        if (!recovery && !(wantsPlay && errorEvents !== handledEvents && errorCode === 5)) return null;
        return {videoId, ...monitor(null, null, -1, 0, '')};
      }
      const video = document.querySelector('video');
      syncCaptions(current, video);
      positionCaptions(video);
      const state = current.getPlayerState();
      const time = current.getCurrentTime();
      const quality = current.getPlaybackQuality();
      return {
        ...monitor(current, video, state, time, quality),
        aspect: video?.videoHeight ? video.videoWidth / video.videoHeight : null,
        videoId, time, duration: current.getDuration(),
        playing: state === 1, buffering: state === 3, quality
      };
    },
    qualities() {
      const current = player();
      const rows = current ? [...settings(current, document.querySelector('video')).keys()] : [];
      return {videoId, levels: [...levels(current), ...rows], requested};
    },
    choose(id, choice) {
      const current = player();
      if (id !== videoId || !current) return false;
      if (levels(current).includes(choice)) {
        current.setPlaybackQualityRange(choice, choice);
        requested = choice;
        lastMismatch = '';
        resetWatch(current.getCurrentTime());
        return true;
      }
      return settings(current, document.querySelector('video')).get(choice)?.() || false;
    },
    toggle() {
      const current = player();
      if (!current) return;
      const state = current.getPlayerState();
      wantsPlay = !(wantsPlay && (state === 1 || state === 3 || (recovery && !recovery.terminal)));
      recovery = null;
      if (wantsPlay) errorCode = null;
      resetWatch(current.getCurrentTime());
      if (wantsPlay) current.playVideo(); else current.pauseVideo();
    },
    seek(seconds, relative, showPulse = true) {
      const current = player();
      if (!current) return;
      const target = Math.max(0, seconds + (relative ? current.getCurrentTime() : 0));
      resetWatch(target);
      current.seekTo(target, true);
      if (relative && showPulse) pulseSkip(seconds > 0);
    }
  };
  return videoId;
})();
