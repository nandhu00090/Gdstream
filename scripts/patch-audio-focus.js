// RNV 6 reports permanent and transient interruptions as the same boolean.
// Keep transport on the player looper and forward the reason to the HUD/mixer.
function patchAudioFocus(java) {
  if (java.includes('private boolean gdFocusHold;')) return java;
  function replace(anchor, value) {
    const next = java.replace(anchor, () => value);
    if (next === java) throw new Error('Missing RNV audio focus anchor ' + anchor);
    java = next;
  }
  replace('    private boolean hasAudioFocus = false;', `    private boolean hasAudioFocus = false;
    private boolean gdFocusHold;
    private boolean gdResumeAfterFocus;`);
  replace(/        public void onAudioFocusChange\(int focusChange\) \{[\s\S]*?\n        \}\n    \}\n\n    private boolean requestAudioFocus/, `        public void onAudioFocusChange(int focusChange) {
            view.mainHandler.post(() -> view.gdFocusChanged(focusChange));
        }
    }

    private void gdFocusChanged(int change) {
        if (viewHasDropped || player == null) return;
        switch (change) {
            case AudioManager.AUDIOFOCUS_LOSS:
                gdFocusHold = gdResumeAfterFocus = hasAudioFocus = false;
                setPausedModifier(true);
                audioManager.abandonAudioFocus(audioFocusChangeListener);
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
                if (!gdFocusHold) gdResumeAfterFocus = player.getPlayWhenReady() && !isPaused;
                gdFocusHold = true;
                player.setPlayWhenReady(false);
                break;
            case AudioManager.AUDIOFOCUS_GAIN:
                if (!gdFocusHold && !hasAudioFocus) return;
                hasAudioFocus = true;
                gdFocusHold = false;
                if (gdResumeAfterFocus && !isPaused) resumePlayback();
                gdResumeAfterFocus = false;
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK:
                // JS adjusts the selected output, including a separate audio file.
                if (gdFocusHold) return;
                break;
            default: return;
        }
        eventEmitter.onAudioFocusChanged.invoke(change == AudioManager.AUDIOFOCUS_GAIN, change);
    }

    private boolean requestAudioFocus`);
  replace('    private void setPlayWhenReady(boolean playWhenReady) {', `    private void setPlayWhenReady(boolean playWhenReady) {
        if (gdFocusHold) {
            gdResumeAfterFocus = playWhenReady && !isPaused;
            return;
        }`);
  replace('        isPaused = paused;', `        isPaused = paused;
        if (paused) gdResumeAfterFocus = false;`);
  replace('        eventEmitter.onVideoAudioBecomingNoisy.invoke();', `        if (viewHasDropped) return;
        setPausedModifier(true);
        eventEmitter.onVideoAudioBecomingNoisy.invoke();`);
  return java;
}
module.exports = {patchAudioFocus};
