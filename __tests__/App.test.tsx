/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { NativeModules } from 'react-native';
import App from '../App';
import {CinemaSplash} from '../src/components/AuthScreens';

jest.mock('react-native-orientation-locker', () => ({
  lockToLandscape: jest.fn(),
  lockToPortrait: jest.fn(),
}));
jest.mock('react-native-vector-icons/Feather', () => 'Feather');
jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  getMany: jest.fn().mockResolvedValue({}),
  setItem: jest.fn().mockResolvedValue(undefined),
  removeItem: jest.fn().mockResolvedValue(undefined),
}));

test('cold start with no verified account shows login before any library request', async () => {
  NativeModules.IntroSoundModule = {playIntroSound: jest.fn(), stopIntroSound: jest.fn()};
  NativeModules.SecurityVault = { getDeviceId: jest.fn(async () => 'tv'), setAuthToken: jest.fn(async () => {}),
    getVaultConfig: jest.fn(), securePostDirectory: jest.fn() };
  jest.useFakeTimers();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  expect(NativeModules.IntroSoundModule.playIntroSound).toHaveBeenCalledTimes(1);
  await ReactTestRenderer.act(async () => renderer.update(<App />));
  expect(NativeModules.IntroSoundModule.playIntroSound).toHaveBeenCalledTimes(1);
  const intro = renderer.root.findByType(CinemaSplash);
  expect(intro.props.verificationComplete).toBe(true);
  expect(NativeModules.SecurityVault.securePostDirectory).not.toHaveBeenCalled();
  await ReactTestRenderer.act(async () => intro.props.onIntroDone());
  expect(renderer.root.findByProps({accessibilityLabel: 'Username'})).toBeDefined();
  expect(NativeModules.SecurityVault.getVaultConfig).not.toHaveBeenCalled();
  expect(NativeModules.SecurityVault.securePostDirectory).not.toHaveBeenCalled();
  await ReactTestRenderer.act(async () => renderer.unmount());
  jest.useRealTimers();
});
