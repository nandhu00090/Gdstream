import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import { AccessibilityInfo, Animated, AppState, NativeModules, StyleSheet, Text } from 'react-native';
import {PasswordSpill, type SpillControl} from '../src/components/PasswordSpill';
import {LaunchLockup} from '../src/components/OnyxLogo';
import {displayName, WelcomeOverlay} from '../src/components/AuthScreens';
import * as startupSound from '../src/startupSound';
import { LoginGate } from '../src/auth/LoginGate';
import { signInWithUsernamePassword, signOut, verifyAndRefreshSession } from '../src/auth/firebaseAuth';

jest.mock('@react-native-async-storage/async-storage', () => ({getItem: jest.fn().mockResolvedValue(null)}));
jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');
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
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const timing = Animated.timing;
  jest.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    const animation = timing(value, config);
    const duration = config.duration ?? 0;
    if (![1050, 200, 720, 230].includes(duration) || config.isInteraction !== false) return animation;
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

test('the splash finishes if the sound preference is slow, and drops the late cue', async () => {
  let revealing!: () => boolean;
  let finishRead!: () => void;
  jest.spyOn(startupSound, 'playColdStartIntro').mockImplementationOnce(isRevealing => {
    revealing = isRevealing;
    return new Promise<void>(resolve => { finishRead = resolve; });
  });
  verify.mockResolvedValueOnce(null);
  await mount();
  await act(async () => { jest.advanceTimersByTime(120); });
  await finishStage(1050);
  await finishStage(200);
  expect(tree.root.findByProps({accessibilityLabel: 'Username'})).toBeDefined();
  expect(revealing()).toBe(false);
  await act(async () => finishRead());
  expect(stages.has(1050)).toBe(false);
});

test('the library never mounts while verifying, after rejection, or while signed out', async () => {
  let finish!: (x: null) => void;
  verify.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await mount();
  expect(tree.root.findByProps({accessibilityLabel: 'Verifying session'})).toBeDefined();
  expect(entered).not.toHaveBeenCalled();
  await act(async () => finish(null));
  await finishStage(1050);
  await finishStage(200);
  expect(tree.root.findByProps({accessibilityLabel: 'Username'})).toBeDefined();
  expect(entered).not.toHaveBeenCalled();
  const label = (value: string) => tree.root.findByProps({accessibilityLabel: value});
  const node = (id: string) => tree.root.findByProps({testID: id});
  const layout = (id: string, x: number, y: number, width: number, height: number) =>
    node(id).props.onLayout({nativeEvent: {layout: {x, y, width, height}}});
  await act(async () => {
    layout('login-card', 20, 18, 336, 366);
    layout('password-well', 24, 186, 288, 48);
    layout('login-submit', 24, 260, 288, 48);
  });
  const labels = tree.root.findAllByType(Text).map(t => t.props.children);
  expect(labels).toEqual(expect.arrayContaining(['ONYX', 'PRIVATE 4K CINEMA', 'USERNAME', 'PASSWORD', '4K HDR  •  DOLBY VISION  •  ATMOS']));
  expect(labels.join(' ')).not.toMatch(/Tallyfold|Passkey|Email link/i);
  expect(StyleSheet.flatten(node('login-submit').props.style).backgroundColor).toBe('#FFFFFF');
  await act(async () => label('Username').props.onChangeText('user'));
  await act(async () => tree.root.findByProps({accessibilityLabel: 'Password'}).props.onChangeText('pw'));
  await act(async () => label('Password').props.onFocus());
  expect(label('Password').props).toMatchObject({caretHidden: true, cursorColor: 'transparent', selectionColor: 'transparent', selectionHandleColor: 'transparent'});
  expect(StyleSheet.flatten(node('password-caret').props.style).left).toBe(30);
  await act(async () => label('Password').props.onSelectionChange({nativeEvent: {selection: {start: 1, end: 1}}}));
  expect(StyleSheet.flatten(node('password-caret').props.style).left).toBe(15);
  await act(async () => tree.root.findByProps({accessibilityLabel: 'Show password'}).props.onPress());
  expect(label('Password').props).toMatchObject({caretHidden: false, cursorColor: '#FFFFFF', selectionColor: 'rgba(255,255,255,0.35)'});
  expect(tree.root.findAllByProps({testID: 'password-caret'})).toHaveLength(0);
  expect(tree.root.findByProps({accessibilityLabel: 'Password'}).props.secureTextEntry).toBe(false);
  await act(async () => tree.root.findByProps({accessibilityLabel: 'Hide password'}).props.onPress());
  expect(tree.root.findByProps({accessibilityLabel: 'Password'}).props.secureTextEntry).toBe(true);
  login.mockRejectedValueOnce(new Error('Incorrect username or password.'));
  const submit = () => tree.root.findByProps({accessibilityLabel: 'Password'}).props.onSubmitEditing();
  await act(submit);
  expect(entered).not.toHaveBeenCalled();
  expect(label('Password').props.value).toBe('');
  expect(tree.root.findByProps({accessibilityLiveRegion: 'polite'}).props.children).toBe('Incorrect username or password.');
  const fallen = () => tree.root.findAll(node => typeof node.type === 'string' && node.props.testID === 'fallen-password-dot');
  expect(fallen()).toHaveLength(2);
  await act(async () => label('Password').props.onChangeText('a'));
  await act(async () => { jest.advanceTimersByTime(220); });
  expect(fallen()).toHaveLength(1);
  expect(tree.root.findAllByType(Text).some(t => t.props.children === 'a')).toBe(true);
  await act(async () => { jest.advanceTimersByTime(300); });
  expect(tree.root.findAllByType(Text).some(t => t.props.children === 'a')).toBe(false);
  let approve!: (s: ReturnType<typeof fresh>) => void;
  login.mockImplementationOnce(() => new Promise(resolve => { approve = resolve; }));
  await act(async () => { void node('login-submit').props.onPress(); });
  expect(node('login-submit').props.accessibilityLabel).toBe('Signing in');
  expect(login).toHaveBeenLastCalledWith('user', 'a', 'tv', expect.anything());
  await act(async () => approve(fresh()));
  expect(node('login-submit').props.accessibilityLabel).toBe('Welcome back');
  expect(node('login-checkmark')).toBeDefined();
  expect(entered).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(760); });
  expect(entered).toHaveBeenCalledTimes(1);
  await act(async () => logout());
  expect(signOut).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByType(Home)).toHaveLength(0);
}, 15000);

test('the dot simulation sleeps without frame-by-frame React commits and cancels a new spill on unmount', async () => {
  const bounds = {current: {width: 340, height: 345, field: {x: 24, y: 180, width: 292, height: 48},
    button: {x: 24, y: 269, width: 292, height: 48}}};
  const control = React.createRef<SpillControl>();
  const render = jest.fn();
  await act(async () => { tree = Renderer.create(<React.Profiler id="spill" onRender={render}>
    <PasswordSpill ref={control} bounds={bounds} reduced={false} /></React.Profiler>); });
  let next: ((time: number) => void) | undefined;
  jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(callback => { next = callback; return 7; });
  const cancel = jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => { next = undefined; });
  await act(async () => control.current!.release(9));
  const initial = render.mock.calls.length;
  expect(next).toBeDefined();
  await act(async () => {
    for (let i = 0; next && i < 900; i++) {
      const frame = next;
      next = undefined;
      frame(i * 1000 / 60);
    }
  });
  expect(next).toBeUndefined();
  expect(render).toHaveBeenCalledTimes(initial);
  await act(async () => control.current!.release(1));
  expect(next).toBeDefined();
  await act(async () => tree.unmount());
  expect(cancel).toHaveBeenCalledWith(7);
});

test('reduced motion masks pasted input immediately and completes verified feedback', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  verify.mockResolvedValueOnce(null);
  await mount();
  await finishStage(1050);
  await finishStage(200);
  const password = () => tree.root.findByProps({accessibilityLabel: 'Password'});
  await act(async () => password().props.onChangeText('a long pasted phrase!'));
  expect(password().props.value).toBe('a long pasted phrase!');
  expect(tree.root.findAllByType(Text).some(t => t.props.children === '!')).toBe(false);
  login.mockResolvedValueOnce(fresh());
  await act(async () => password().props.onSubmitEditing());
  expect(login.mock.lastCall?.[1]).toBe('a long pasted phrase!');
  expect(tree.root.findByProps({testID: 'login-checkmark'})).toBeDefined();
  await act(async () => { jest.advanceTimersByTime(180); });
  expect(entered).toHaveBeenCalledTimes(1);
});

test('refresh keeps playback mounted, background suspends the timer, overdue resume checks the device', async () => {
  verify.mockImplementation(async () => fresh());
  await mount();
  await finishStage(1050);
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
  const stage = tree.root.findByProps({testID: 'theatre-backdrop'});
  if (returning) {
    await act(async () => verified(fresh()));
    expect(entered).toHaveBeenCalledTimes(1);
    expect(tree.root.findByType(LaunchLockup)).toBe(lockup);
    expect(stages.has(200)).toBe(false);
    await finishStage(1050);
  } else {
    await finishStage(1050);
    expect(stages.has(200)).toBe(false);
    expect(entered).not.toHaveBeenCalled();
    await act(async () => verified(null));
  }
  await finishStage(200);
  if (!returning) {
    login.mockResolvedValueOnce(fresh());
    await act(async () => tree.root.findByProps({accessibilityLabel: 'Password'}).props.onSubmitEditing());
    await act(async () => { jest.advanceTimersByTime(760); });
  }
  expect(tree.root.findAllByType(LaunchLockup)).toHaveLength(0);
  expect(stages.has(1050)).toBe(false);
  if (returning) expect(tree.root.findByProps({testID: 'theatre-backdrop'})).toBe(stage);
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
