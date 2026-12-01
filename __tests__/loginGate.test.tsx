import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import { Animated, AppState, NativeModules, Text } from 'react-native';
import {HeaderWordmark, LaunchLockup} from '../src/components/OnyxLogo';
import {displayName, WelcomeOverlay} from '../src/components/AuthScreens';
import { LoginGate } from '../src/auth/LoginGate';
import { signInWithUsernamePassword, signOut, verifyAndRefreshSession } from '../src/auth/firebaseAuth';

jest.mock('../src/auth/firebaseAuth', () => ({
  signInWithUsernamePassword: jest.fn(), signOut: jest.fn(), verifyAndRefreshSession: jest.fn(),
}));
const verify = jest.mocked(verifyAndRefreshSession);
const login = jest.mocked(signInWithUsernamePassword);
const fresh = () => ({uid: 'uid', username: 'user', idToken: 'verified', refreshToken: 'refresh', expiresAt: Date.now() + 3600000});
let tree: Renderer.ReactTestRenderer;
let onState: (s: 'active' | 'background') => void;
let logout: () => void;
let markHomeReady: (uid: string) => void;
const stages = new Map<number, () => void>();
async function finishStage(duration: number) {
  const finish = stages.get(duration);
  expect(finish).toBeDefined();
  await act(async () => finish!());
}
const entered = jest.fn();
function Home() { React.useEffect(entered, []); return <Text>Library</Text>; }
async function mount() {
  await act(async () => {
    tree = Renderer.create(<LoginGate>{(_session, leave, ready) => { logout = leave; markHomeReady = ready; return <Home/>; }}</LoginGate>);
  });
}
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  stages.clear();
  const timing = Animated.timing;
  jest.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    const animation = timing(value, config);
    const duration = config.duration ?? 0;
    if (![950, 200, 720, 230].includes(duration) || config.isInteraction !== false) return animation;
    expect(config.useNativeDriver).toBe(true);
    return {...animation, start: callback => {
      stages.set(duration, () => { stages.delete(duration); callback?.({finished: true}); });
    }, stop: () => { stages.delete(duration); }};
  });
  NativeModules.SecurityVault = {getDeviceId: jest.fn(async () => 'tv'), setAuthToken: jest.fn(async () => {})};
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, fn) => {
    onState = fn; return {remove: jest.fn()};
  });
});
afterEach(async () => { await act(async () => tree?.unmount()); jest.restoreAllMocks(); jest.useRealTimers(); });

test('the library never mounts while verifying, after rejection, or while signed out', async () => {
  let finish!: (x: null) => void;
  verify.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await mount();
  expect(tree.root.findByProps({accessibilityLabel: 'Verifying session'})).toBeDefined();
  expect(entered).not.toHaveBeenCalled();
  await act(async () => finish(null));
  await finishStage(950);
  await finishStage(200);
  expect(tree.root.findByProps({accessibilityLabel: 'Username'})).toBeDefined();
  expect(entered).not.toHaveBeenCalled();
  await act(async () => tree.root.findByProps({accessibilityLabel: 'Username'}).props.onChangeText('user'));
  await act(async () => tree.root.findByProps({accessibilityLabel: 'Password'}).props.onChangeText('pw'));
  await act(async () => tree.root.findByProps({accessibilityLabel: 'Show password'}).props.onPress());
  expect(tree.root.findByProps({accessibilityLabel: 'Password'}).props.secureTextEntry).toBe(false);
  await act(async () => tree.root.findByProps({accessibilityLabel: 'Hide password'}).props.onPress());
  expect(tree.root.findByProps({accessibilityLabel: 'Password'}).props.secureTextEntry).toBe(true);
  login.mockRejectedValueOnce(new Error('Incorrect username or password.'));
  const submit = () => tree.root.findByProps({accessibilityLabel: 'Password'}).props.onSubmitEditing();
  await act(submit);
  expect(entered).not.toHaveBeenCalled();
  login.mockResolvedValueOnce(fresh());
  await act(submit);
  expect(entered).toHaveBeenCalledTimes(1);
  await act(async () => logout());
  expect(signOut).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByType(Home)).toHaveLength(0);
}, 15000);

test('refresh keeps playback mounted, background suspends the timer, overdue resume checks the device', async () => {
  verify.mockImplementation(async () => fresh());
  await mount();
  await finishStage(950);
  await finishStage(200);
  await act(async () => markHomeReady('uid'));
  await finishStage(720);
  await finishStage(230);
  await act(async () => onState('active'));
  await act(async () => { jest.advanceTimersByTime(45 * 60_000); });
  expect(verify).toHaveBeenCalledTimes(2);
  expect(entered).toHaveBeenCalledTimes(1);
  await act(async () => onState('background'));
  await act(async () => { jest.advanceTimersByTime(61 * 60_000); });
  expect(verify).toHaveBeenCalledTimes(2);
  verify.mockRejectedValueOnce(new Error('This account has been disabled. Contact admin.'));
  await act(async () => onState('active'));
  expect(verify).toHaveBeenCalledTimes(3);
  expect(tree.root.findAllByType(Home)).toHaveLength(0);
  expect(tree.root.findByProps({accessibilityLiveRegion: 'polite'}).props.children).toContain('disabled');
});

test.each([
  ['nandhu@gdstream.app', 'Nandhu'], [' NANDHU ', 'Nandhu'],
  ['divya.kumar+tv@example.com', 'Divya Kumar'], ['mei_lin', 'Mei Lin'],
])('formats the welcome name from %s', (input, expected) => expect(displayName(input)).toBe(expected));

test.each([true, false])('cold intro runs once and welcome exits into a mounted Home (returning=%s)', async returning => {
  let verified!: (value: ReturnType<typeof fresh> | null) => void;
  verify.mockImplementationOnce(() => new Promise(resolve => { verified = resolve; }));
  await mount();
  const lockup = tree.root.findByType(LaunchLockup);
  if (returning) {
    await act(async () => verified(fresh()));
    expect(entered).toHaveBeenCalledTimes(1);
    expect(tree.root.findByType(LaunchLockup)).toBe(lockup);
    expect(stages.has(200)).toBe(false);
    await finishStage(950);
  } else {
    await finishStage(950);
    expect(stages.has(200)).toBe(false);
    expect(entered).not.toHaveBeenCalled();
    await act(async () => verified(null));
  }
  await finishStage(200);
  if (!returning) {
    login.mockResolvedValueOnce(fresh());
    await act(async () => tree.root.findByProps({accessibilityLabel: 'Password'}).props.onSubmitEditing());
  }
  expect(tree.root.findAllByType(LaunchLockup)).toHaveLength(0);
  expect(stages.has(950)).toBe(false);
  const overlay = tree.root.findByType(WelcomeOverlay);
  expect(overlay.findByProps({children: returning ? 'WELCOME BACK' : 'WELCOME TO ONYX'})).toBeDefined();
  expect(overlay.findByProps({children: 'User'})).toBeDefined();
  await finishStage(720);
  expect(stages.has(230)).toBe(false);
  await act(async () => markHomeReady('uid'));
  await finishStage(230);
  expect(tree.root.findAllByType(WelcomeOverlay)).toHaveLength(0);
  expect(entered).toHaveBeenCalledTimes(1);
});

test('header wave cools for 400 ms and a refresh during cooldown keeps the same loop', async () => {
  const stop = jest.fn();
  const start = jest.fn();
  const loop = jest.spyOn(Animated, 'loop').mockImplementation(motion => ({...motion, start, stop}));
  let cool!: (state: {finished: boolean}) => void;
  const mockTiming = jest.mocked(Animated.timing);
  const previousTiming = mockTiming.getMockImplementation()!;
  mockTiming.mockImplementation((value, config) => {
    const motion = previousTiming(value, config);
    if (config.duration !== 400) return motion;
    expect(config.useNativeDriver).toBe(true);
    return {...motion, start: cb => { cool = cb!; }, stop: () => cool?.({finished: false})};
  });
  const header = (loading: boolean) => <HeaderWordmark loading={loading} visible />;
  await act(async () => { tree = Renderer.create(header(true)); });
  expect(start).toHaveBeenCalledTimes(1);
  await act(async () => tree.update(header(false)));
  expect(mockTiming).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({duration: 400, toValue: 0}));
  expect(stop).not.toHaveBeenCalled();
  await act(async () => tree.update(header(true)));
  expect(loop).toHaveBeenCalledTimes(1);
  await act(async () => tree.update(header(false)));
  await act(async () => cool({finished: true}));
  expect(stop).toHaveBeenCalledTimes(1);
});
