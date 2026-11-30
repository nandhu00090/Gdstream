const fs = require('fs');
const path = require('path');
const vm = require('vm');

const script = fs.readFileSync(path.join(__dirname, '../android/app/src/main/assets/trailer-player.js'), 'utf8');
const english = 'P3uI5sLosKU';
const tamil = 'eY5bSz-o5xo';

function embed(id = english, options = ['hd2160', 'hd1080', 'hd720', 'auto']) {
  const player = {
    getVideoData: () => ({video_id: id}),
    getAvailableQualityLevels: () => options,
    setPlaybackQualityRange: jest.fn(),
    getPlaybackQuality: jest.fn(() => 'hd720'),
    getCurrentTime: () => 42,
    getDuration: () => 120,
    getPlayerState: () => 1,
    seekTo: jest.fn(), pauseVideo: jest.fn(), playVideo: jest.fn(),
  };
  const context = {window: {}, location: {origin: 'https://www.youtube-nocookie.com', pathname: '/embed/' + id},
    document: {getElementById: () => player, createElement: () => ({}), head: {appendChild: jest.fn()}}};
  const install = () => vm.runInNewContext(script, context);
  const installedId = install();
  return {api: context.window.gdTrailer, player, installedId, install, head: context.document.head};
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
