const fs = require('fs');
const path = require('path');
const vm = require('vm');

test('YouTube owns quality selection and switching language loads only the new trailer', () => {
  const html = fs.readFileSync(path.join(__dirname, '../android/app/src/main/assets/trailer-player.html'), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1].replace('__GDSTREAM_VIDEO_ID__', '"original"');
  let options;
  const player = {
    playVideo: jest.fn(),
    loadVideoById: jest.fn(),
    getVideoUrl: () => 'https://www.youtube.com/watch?v=original',
  };
  const bridge = {onReady: jest.fn(), onQualityChanged: jest.fn()};
  const context = {YT: {Player: function (_, config) { options = config; return player; }},
    GDNativeBridge: bridge, setInterval: jest.fn(), URL: require('url').URL};
  context.window = context;
  vm.runInNewContext(script, context);
  context.onYouTubeIframeAPIReady();
  expect(options.playerVars.controls).toBe(1);
  expect(options.playerVars.disablekb).toBe(0);
  options.events.onReady({target: player});
  for (const quality of ['hd720', 'hd2160']) {
    options.events.onPlaybackQualityChange({target: player, data: quality});
    expect(bridge.onQualityChanged).toHaveBeenLastCalledWith('original', quality);
  }
  expect(player.loadVideoById).not.toHaveBeenCalled();
  context.switchTrailerVideo('dubbed');
  expect(player.loadVideoById.mock.calls).toEqual([['dubbed']]);
  options.events.onPlaybackQualityChange({target: player, data: 'hd720'});
  expect(bridge.onQualityChanged).toHaveBeenCalledTimes(2);
});
