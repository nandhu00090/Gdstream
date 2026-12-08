const fs = require('node:fs');
const path = require('node:path');

jest.mock('@react-native-async-storage/async-storage', () => ({getItem: jest.fn(), setItem: jest.fn()}));
jest.mock('react-native', () => ({
  AppState: {currentState: 'active'},
  NativeModules: {IntroSoundModule: {playIntroSound: jest.fn(), stopIntroSound: jest.fn()}},
}));

function boot() {
  jest.resetModules();
  const sound = require('../src/startupSound');
  const storage = require('@react-native-async-storage/async-storage');
  const {NativeModules, AppState} = require('react-native');
  return {sound, storage, player: NativeModules.IntroSoundModule, app: AppState};
}

test.each([['false', 0], ['true', 1], [null, 1]])('cold preference %s survives repeated reveals and foreground resumes', async (saved, plays) => {
  const {sound, storage, player, app} = boot();
  storage.getItem.mockResolvedValue(saved);
  await Promise.all([sound.playColdStartIntro(() => true), sound.playColdStartIntro(() => true)]);
  app.currentState = 'background';
  sound.stopIntroSound();
  app.currentState = 'active';
  await sound.playColdStartIntro(() => true);
  expect(storage.getItem).toHaveBeenCalledTimes(1);
  expect(storage.getItem).toHaveBeenCalledWith('startupSoundEnabled');
  expect(player.playIntroSound).toHaveBeenCalledTimes(plays);
});

test('a movie opening before the preference returns cancels that launch', async () => {
  const {sound, player, storage} = boot();
  let resolve;
  storage.getItem.mockImplementation(() => new Promise(r => { resolve = r; }));
  const pending = sound.playColdStartIntro(() => true);
  sound.stopIntroSound();
  resolve('true');
  await pending;
  expect(player.stopIntroSound).toHaveBeenCalledTimes(1);
  expect(player.playIntroSound).not.toHaveBeenCalled();
});

test('a dismissed splash and a background launch both stay silent', async () => {
  const {sound, storage, player, app} = boot();
  storage.getItem.mockResolvedValue('true');
  await sound.playColdStartIntro(() => false);
  app.currentState = 'background';
  await sound.playColdStartIntro(() => true);
  expect(player.playIntroSound).not.toHaveBeenCalled();
});

test('bundled Onyx cue is 2.35s stereo PCM at 48 kHz, mastered to −1 dBFS with silent edges', () => {
  const wav = fs.readFileSync(path.join(__dirname, '../android/app/src/main/res/raw/onyx_intro.wav'));
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.readUInt32LE(4) + 8).toBe(wav.length);
  expect(wav.toString('ascii', 8, 16)).toBe('WAVEfmt ');
  expect(wav.readUInt16LE(20)).toBe(1);
  expect(wav.readUInt16LE(22)).toBe(2);
  expect(wav.readUInt32LE(24)).toBe(48000);
  expect(wav.readUInt16LE(34)).toBe(16);
  expect(wav.toString('ascii', 36, 40)).toBe('data');
  const frames = 48000 * 2.35;
  expect(wav.readUInt32LE(40)).toBe(frames * 4);
  expect(wav.readUInt32LE(44)).toBe(0);
  expect(wav.readUInt32LE(wav.length - 4)).toBe(0);
  let peak = 0;
  let stereoDifference = 0;
  const sums = [0, 0];
  for (let i = 44; i < wav.length; i += 4) {
    const left = wav.readInt16LE(i), right = wav.readInt16LE(i + 2);
    peak = Math.max(peak, Math.abs(left), Math.abs(right));
    sums[0] += left;
    sums[1] += right;
    stereoDifference += Math.abs(left - right);
  }
  expect(20 * Math.log10(peak / 32767)).toBeCloseTo(-1.0, 3);
  expect(Math.max(...sums.map(sum => Math.abs(sum / frames)))).toBeLessThan(1);
  expect(stereoDifference / frames).toBeGreaterThan(1);
});
