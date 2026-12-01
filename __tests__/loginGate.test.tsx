import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import { Animated, AppState, NativeModules, Text } from 'react-native';
import {OnyxLogo} from '../src/components/OnyxLogo';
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
const entered = jest.fn();
function Home() { React.useEffect(entered, []); return <Text>Library</Text>; }
async function mount() {
  await act(async () => {
    tree = Renderer.create(<LoginGate>{(_session, leave) => { logout = leave; return <Home/>; }}</LoginGate>);
  });
}
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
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

test.each([true, false])('Home mounts under a single welcome on verified entry (returning=%s)', async returning => {
  // Hold only the native welcome timeline so the test controls its completion.
  const timing = Animated.timing;
  let finish!: (result: {finished: boolean}) => void;
  jest.spyOn(Animated, 'timing').mockImplementation((value, config) => config.duration === 1100
    ? {...timing(value, config), start: cb => { finish = cb!; }} : timing(value, config));
  verify.mockResolvedValue(fresh());
  let verified!: (value: ReturnType<typeof fresh> | null) => void;
  verify.mockImplementationOnce(() => new Promise(resolve => { verified = resolve; }));
  await mount();
  const splashReveal = tree.root.findByType(OnyxLogo).props.reveal;
  await act(async () => verified(returning ? fresh() : null));
  if (!returning) {
    login.mockResolvedValueOnce(fresh());
    await act(async () => tree.root.findByProps({accessibilityLabel: 'Password'}).props.onSubmitEditing());
  }
  const overlay = tree.root.findByType(WelcomeOverlay);
  expect(overlay.props.returning).toBe(returning);
  // Reopening retains the splash emblem while Home mounts. Signing in starts a new reveal.
  const welcomeReveal = tree.root.findByType(OnyxLogo).props.reveal;
  expect(welcomeReveal).toBeDefined();
  expect(welcomeReveal === splashReveal).toBe(returning);
  expect(tree.root.findByProps({accessibilityRole: 'image', accessibilityLabel: 'Onyx'})).toBeDefined();
  expect(overlay.findByProps({children: returning ? 'Welcome back,' : 'Welcome to Onyx,'})).toBeDefined();
  expect(entered).toHaveBeenCalledTimes(1);
  await act(async () => finish({finished: true}));
  expect(tree.root.findAllByType(WelcomeOverlay)).toHaveLength(0);
  await act(async () => { jest.advanceTimersByTime(45 * 60_000); });
  expect(tree.root.findAllByType(WelcomeOverlay)).toHaveLength(0);
  expect(entered).toHaveBeenCalledTimes(1);
});
