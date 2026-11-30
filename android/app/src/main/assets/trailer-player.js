// This runs in the top-level embed document. Only its player knows the renditions
// available for this video. The public iframe quality setters are no-ops.
(() => {
  const videoId = location.pathname.split('/')[2];
  if (location.origin !== 'https://www.youtube-nocookie.com' ||
      !/^\/embed\/[\w-]{11}$/.test(location.pathname) || window.gdTrailer) return;

  function player() {
    const current = document.getElementById('movie_player');
    return current?.getVideoData?.()?.video_id === videoId ? current : null;
  }
  function levels(current) {
    if (typeof current?.setPlaybackQualityRange !== 'function') return [];
    const options = current.getAvailableQualityLevels?.();
    return Array.isArray(options) ? [...new Set(options.filter(q => typeof q === 'string'))] : [];
  }
  let requested = 'auto';
  window.gdTrailer = {
    status() {
      const current = player();
      if (!current) return null;
      return {
        videoId, time: current.getCurrentTime(), duration: current.getDuration(),
        playing: current.getPlayerState() === 1, quality: current.getPlaybackQuality()
      };
    },
    qualities() {
      return {videoId, levels: levels(player()), requested};
    },
    choose(id, quality) {
      const current = player();
      if (id !== videoId || !levels(current).includes(quality)) return false;
      current.setPlaybackQualityRange(quality, quality);
      requested = quality;
      return true;
    },
    toggle() {
      const current = player();
      if (!current) return;
      if (current.getPlayerState() === 1) current.pauseVideo(); else current.playVideo();
    },
    seek(seconds, relative) {
      const current = player();
      if (current) current.seekTo(Math.max(0, seconds + (relative ? current.getCurrentTime() : 0)), true);
    }
  };
})();
