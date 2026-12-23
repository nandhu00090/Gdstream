import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import { AccessibilityInfo, Animated, AppState, DeviceEventEmitter, NativeModules, Platform, StyleSheet, Text, View } from 'react-native';
import {GlassSurface} from '../src/components/GlassSurface';
import {PasswordSpill, type SpillControl} from '../src/components/PasswordSpill';
import {LaunchLockup} from '../src/components/OnyxLogo';
import {OnyxHeaderBrand} from '../src/components/OnyxHeaderBrand';
import * as startupSound from '../src/startupSound';
import {tmdbSession} from '../src/auth/tmdbSession';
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
let markHomeReady: (uid: string, route?: 'home' | 'profiles') => void;
const stages = new Map<number, () => void>();
async function finishIntro() {
  const player = tree.root.findByProps({testID: 'onyx-burst'});
  expect(player.props).toMatchObject({autoPlay: true, loop: false, renderMode: 'AUTOMATIC', source: {fr: 60, op: 34}});
  expect(player.props.onAnimationFinish).toBeUndefined();
  await finishStage(1220);
}
async function finishStage(duration: number) {
  const finish = stages.get(duration);
  expect(finish).toBeDefined();
  await act(async () => finish!());
}
const entered = jest.fn();
function Home() { React.useEffect(entered, []); return <OnyxHeaderBrand/>; }
async function mount(picker = false) {
  await act(async () => {
    tree = Renderer.create(<LoginGate>{(_session, leave, ready, visible) => { logout = leave; markHomeReady = ready; return <><Home/>{picker && visible && <Text>Who's Watching?</Text>}</>; }}</LoginGate>);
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
    if (![1220, 200, 500].includes(duration) || config.isInteraction !== false) return animation;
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

test('a silently skipped startup cue starts the visual intro without waiting for the safety timer', async () => {
  const cue = jest.spyOn(startupSound, 'playColdStartIntro').mockResolvedValueOnce(undefined);
  verify.mockResolvedValueOnce(fresh());
  await mount(true);
  expect(cue).toHaveBeenCalledTimes(1);
  expect(stages.has(1220)).toBe(true);
  await act(async () => markHomeReady('uid', 'profiles'));
  await finishIntro();
  await act(async () => jest.advanceTimersByTime(100));
  await finishStage(500);
  expect(tree.root.findByProps({children: "Who's Watching?"})).toBeTruthy();
});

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
  await finishIntro();
  await finishStage(200);
  expect(tree.root.findByProps({accessibilityLabel: 'Username'})).toBeDefined();
  expect(revealing()).toBe(false);
  await act(async () => finishRead());
  expect(tree.root.findAllByProps({testID: 'onyx-burst'})).toHaveLength(0);
}, 20000);

test('the library never mounts while verifying, after rejection, or while signed out', async () => {
  let finish!: (x: null) => void;
  verify.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await mount();
  expect(tree.root.findByProps({accessibilityLabel: 'Verifying session'})).toBeDefined();
  expect(entered).not.toHaveBeenCalled();
  await act(async () => finish(null));
  await finishIntro();
  await finishStage(200);
  expect(tree.root.findByProps({accessibilityLabel: 'Username'})).toBeDefined();
  expect(entered).not.toHaveBeenCalled();
  const label = (value: string) => tree.root.findByProps({accessibilityLabel: value});
  const node = (id: string) => tree.root.findByProps({testID: id});
  const layout = (id: string, x: number, y: number, width: number, height: number) =>
    node(id).props.onLayout({nativeEvent: {layout: {x, y, width, height}}});
  await act(async () => {
    expect(node('login-aura').props.pointerEvents).toBe('none');
    expect(node('login-card').findByType(GlassSurface)).toBeDefined();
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
  expect(tree.root.findAllByProps({testID: 'onyx-burst'})).toHaveLength(0);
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

test('foreground bridge can renew while app timers are suspended, coalescing parallel requests', async () => {
  verify.mockImplementation(async () => fresh());
  await mount();
  await act(async () => onState('background'));
  await act(async () => {
    for (let i = 0; i < 6; i++) DeviceEventEmitter.emit('OnyxPlaybackRenewal');
  });
  expect(verify).toHaveBeenCalledTimes(2);
  expect(entered).toHaveBeenCalledTimes(1);
});

test('refresh keeps playback mounted, background suspends the timer, overdue resume checks the device', async () => {
  verify.mockImplementation(async () => fresh());
  await mount();
  await finishIntro();
  await act(async () => markHomeReady('uid'));
  await act(async () => jest.advanceTimersByTime(100));
  await finishStage(500);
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

test.each(['profiles', 'home'] as const)('the logo docks over solid obsidian before revealing %s', async route => {
  verify.mockResolvedValueOnce(fresh());
  await mount(route === 'profiles');
  await finishIntro();
  const header = () => tree.root.findByProps({testID: 'home-header-logo'});
  expect(header().props.style.opacity).toBe(0);
  expect(stages.has(500)).toBe(false);
  await act(async () => markHomeReady('uid', route));
  const rects: Record<string, number[]> = {
    'logo-flight-stage': [4, 24, 400, 700], 'launch-logo-source': [114, 330, 180, 90], 'home-header-logo': [22, 67, 90, 40],
  };
  for (const id of Object.keys(rects)) {
    const host = tree.root.findAllByType(View).find(n => n.props.testID === id)!;
    host.instance.measureInWindow.mockImplementation(function (this: Renderer.ReactTestInstance, callback: (...args: number[]) => void) {
      callback(...rects[this.props.testID]);
    });
  }
  expect(tree.root.findAllByProps({testID: 'home-logo-flight'})).toHaveLength(0);
  await act(async () => jest.advanceTimersByTime(1));
  await act(async () => jest.advanceTimersByTime(100));
  const flight = tree.root.findByProps({testID: 'home-logo-flight'});
  expect(StyleSheet.flatten(flight.props.style)).toMatchObject({left: 18, top: 43, width: 90, height: 40});
  expect(StyleSheet.flatten(flight.props.style).transform[2].scale.__getValue()).toBe(2);
  expect(header().props.style.opacity).toBe(0);
  expect(tree.root.findAllByProps({children: 'WELCOME BACK'})).toHaveLength(0);
  expect(tree.root.findAllByProps({children: "Who's Watching?"})).toHaveLength(0);
  const splash = StyleSheet.flatten(tree.root.findByProps({testID: 'launch-obsidian'}).props.style);
  expect(splash.backgroundColor).toBe('#05060A');
  if (route === 'home') {
    const clock = jest.mocked(Animated.timing).mock.calls.find(([, config]) => config.duration === 500)![0] as Animated.Value;
    await act(async () => clock.setValue(1 - Math.pow(170 / 500, 3)));
    expect(splash.opacity.__getValue()).toBeCloseTo(1);
    await act(async () => clock.setValue(1 - Math.pow(85 / 500, 3)));
    expect(splash.opacity.__getValue()).toBeCloseTo(.125);
  } else expect(splash.opacity).toBe(1);
  await finishStage(500);
  expect(tree.root.findAllByProps({children: "Who's Watching?"}).length > 0).toBe(route === 'profiles');
  expect(header().props.style.opacity).toBe(1);
  expect(tree.root.findAllByProps({testID: 'home-logo-flight'})).toHaveLength(0);
  expect(tree.root.findAllByType(LaunchLockup)).toHaveLength(0);
  expect(entered).toHaveBeenCalledTimes(1);
});

test.each(['home', 'profiles'] as const)('slow routing holds the centered splash without placeholder avatars before %s', async route => {
  verify.mockResolvedValueOnce(fresh());
  await mount(route === 'profiles');
  await finishIntro();
  await act(async () => jest.advanceTimersByTime(3500));
  expect(stages.has(500)).toBe(false);
  expect(tree.root.findByProps({testID: 'launch-logo-source'}).props.style.opacity).toBe(1);
  expect(tree.root.findAllByProps({testID: 'profile-avatar-skeleton'})).toHaveLength(0);
  expect(tree.root.findAllByProps({children: "Who's Watching?"})).toHaveLength(0);
  await act(async () => markHomeReady('uid', route));
  await act(async () => jest.advanceTimersByTime(110));
  await finishStage(500);
  expect(tree.root.findAllByProps({testID: 'profile-hydration'})).toHaveLength(0);
  expect(tree.root.findAllByProps({children: "Who's Watching?"}).length > 0).toBe(route === 'profiles');
  expect(tree.root.findAllByProps({testID: 'home-logo-flight'})).toHaveLength(0);
  expect(stages.has(500)).toBe(false);
});

test('the safety timer settles an interrupted motion clock without waiting for the burst', async () => {
  verify.mockResolvedValueOnce(fresh());
  await mount();
  await act(async () => markHomeReady('uid'));
  await act(async () => jest.advanceTimersByTime(1249));
  expect(stages.has(500)).toBe(false);
  await act(async () => jest.advanceTimersByTime(1));
  await act(async () => jest.advanceTimersByTime(100));
  await finishStage(500);
  expect(tree.root.findAllByProps({testID: 'launch-obsidian'})).toHaveLength(0);
});

test.each(['TV', 'reduced motion'])('%s reveals the picker without a flight or hold timer', async mode => {
  const tv = Platform.isTV;
  try {
    Object.defineProperty(Platform, 'isTV', {configurable: true, value: mode === 'TV'});
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(mode === 'reduced motion');
    verify.mockResolvedValueOnce(fresh());
    await mount(true);
    await act(async () => markHomeReady('uid', 'profiles'));
    expect(tree.root.findAllByProps({testID: 'onyx-burst'})).toHaveLength(0);
    await finishStage(200);
    expect(tree.root.findAllByProps({testID: 'logo-flight-stage'})).toHaveLength(0);
    expect(tree.root.findAllByProps({children: "Who's Watching?"}).length).toBeGreaterThan(0);
    expect(stages.has(500)).toBe(false);
  } finally {
    Object.defineProperty(Platform, 'isTV', {configurable: true, value: tv});
  }
});


test('Android exposes only a verified TMDB session and removes it on logout', async () => {
  const os = Platform.OS;
  try {
    Object.defineProperty(Platform, 'OS', {configurable: true, value: 'android'});
    verify.mockResolvedValueOnce(fresh()).mockResolvedValueOnce({...fresh(), idToken: 'renewed'});
    expect(tmdbSession()).toBeNull();
    await mount();
    const session = tmdbSession();
    expect(session?.token).toBe('verified');
    await act(async () => { expect(await session?.refresh()).toBe('renewed'); });
    expect(verify).toHaveBeenCalledTimes(2);
    await act(async () => logout());
    expect(tmdbSession()).toBeNull();
    expect(await session?.refresh()).toBeNull();
    expect(verify).toHaveBeenCalledTimes(2);
  } finally {
    Object.defineProperty(Platform, 'OS', {configurable: true, value: os});
  }
});
