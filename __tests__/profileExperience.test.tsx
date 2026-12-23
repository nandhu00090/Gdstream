import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import {
  Animated,
  DeviceEventEmitter,
  Modal,
  Image,
  Keyboard,
  NativeModules,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { profileFirestore } from '../testUtils/profileFirestore';
import { ProfileProvider, useProfiles } from '../src/profiles/ProfileContext';
import { ProfileStore } from '../src/profiles/profileStorage';
import { PROFILE_AVATARS, profileAvatar } from '../src/utils/profileAvatars';
import { ProfileExperience, type ProfileNavigation } from '../src/profiles/ui/ProfileExperience';
import {onyxHaptics} from '../src/utils/onyxHaptics';
import { ProfilePinPad } from '../src/profiles/ui/ProfilePinPad';
import type { Profile } from '../src/profiles/profileModel';
import {useReducedMotion} from '../src/components/OnyxGlass';
import {OnyxHeaderBrand} from '../src/components/OnyxHeaderBrand';
import { Gemstone } from '../src/components/OnyxLogo';

jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: require('react-native').View,
  SafeAreaView: require('react-native').View,
}));
jest.mock('../src/auth/firebaseAuth', () => ({
  getDeviceUsage: jest.fn(async () => ({ activeDeviceCount: 1, maxDevices: 2 })),
}));
jest.mock('@react-native-async-storage/async-storage', () => {
  const disk = new Map<string, string>();
  return {
    getItem: async (k: string) => disk.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      disk.set(k, v);
    },
    removeItem: async (k: string) => {
      disk.delete(k);
    },
    getAllKeys: async () => [...disk.keys()],
    getMany: async (keys: string[]) => Object.fromEntries(keys.map(k => [k, disk.get(k) ?? null])),
    clear: async () => disk.clear(),
  };
});
jest.mock('../src/components/OnyxGlass', () => ({
  ...jest.requireActual('../src/components/OnyxGlass'),
  useReducedMotion: jest.fn(() => true),
}));
jest.setTimeout(30000);
const originalFetch = globalThis.fetch;
let cloud: ReturnType<typeof profileFirestore>;
const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
let tree: Renderer.ReactTestRenderer;
let store: ProfileStore;
let mounts = 0;
let nav: ProfileNavigation;
let onReady: jest.Mock;
const key = 'gdstream.profiles.v1.viewer';
function Home({ navigation }: { navigation: ProfileNavigation }) {
  nav = navigation;
  const { activeProfile } = useProfiles();
  React.useEffect(() => {
    mounts++;
  }, []);
  return (
    <View>
      <OnyxHeaderBrand/>
      <View ref={navigation.avatarTarget} collapsable={false} testID="header-avatar"/>
      <Text testID="home-profile">{activeProfile?.name}</Text>
    </View>
  );
}
function Gate({visible = true}: {visible?: boolean}) {
  const state = useProfiles();
  store = state.store;
  const [ready, set] = React.useState(false);
  React.useEffect(() => {
    void store.hydrateLocal().then(() => set(true));
  }, []);
  return ready ? (
    <ProfileExperience visible={visible} onReady={onReady}>
      {navigation => <Home navigation={navigation} />}
    </ProfileExperience>
  ) : null;
}
const labels = () => tree.root.findAllByType(Text).map(n => n.props.children);
const button = (label: string) =>
  tree.root.findAllByProps({ accessibilityLabel: label }).find(p => typeof p.props.onPress === 'function')!;
const press = (label: string) =>
  act(async () => {
    const b = button(label);
    if (!b) throw new Error('Missing ' + label + ' among ' + labels().join(' / '));
    await b.props.onPress();
  });
const input = (label: string, value: string) =>
  act(async () => {
    await tree.root
      .findAllByType(TextInput)
      .find(n => n.props.accessibilityLabel === label)!
      .props.onChangeText(value);
  });
const digits = async (pin: string) => {
  await input('Enter PIN', pin);
};
const mount = (token = 'test-token') =>
  act(async () => {
    tree = Renderer.create(
      <ProfileProvider uid="viewer" token={token}>
        <Gate />
      </ProfileProvider>,
    );
  });
const waitFor = async (test: () => boolean) => {
  for (let i = 0; i < 120 && !test(); i++)
    await act(async () => new Promise<void>(resolve => setTimeout(resolve, 10)));
  expect(test()).toBe(true);
};
beforeEach(async () => {
  NativeModules.SecurityVault = {writeDebugLog: jest.fn()};
  cloud = profileFirestore();
  globalThis.fetch = jest.fn(cloud.fetch);
  mounts = 0;
  onReady = jest.fn();
  jest.clearAllMocks();
  await AsyncStorage.clear();
  NativeModules.OnyxHaptics = { tick: jest.fn(), impact: jest.fn(), confirm: jest.fn() };
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: require('crypto').webcrypto });
});
afterEach(async () => {
  if (tree) await act(async () => tree.unmount());
  globalThis.fetch = originalFetch;
  if (originalCrypto) Object.defineProperty(globalThis, 'crypto', originalCrypto);
  else Reflect.deleteProperty(globalThis, 'crypto');
});

test('all 20 static WebP portraits resolve and older IDs use the first portrait', () => {
  expect(PROFILE_AVATARS.map(a => a.id)).toEqual(
    Array.from({ length: 20 }, (_, i) => 'avatar_' + String(i + 1).padStart(2, '0')),
  );
  for (const a of PROFILE_AVATARS)
    expect(a.source).toEqual({ testUri: expect.stringContaining('assets/avatars/' + a.id + '.webp') });
  expect(profileAvatar('ruby-obsidian')).toBe(PROFILE_AVATARS[0]);
});

test('first login presents the snapping carousel, preserves legacy saves, validates and creates a PIN-protected profile', async () => {
  await AsyncStorage.setItem('gdstream.legacyHistoryOwner', 'viewer');
  await AsyncStorage.setItem('gdstream_watchlist_v1', JSON.stringify({ Interstellar: true }));
  await mount();
  expect(onReady).toHaveBeenCalled();
  expect(mounts).toBe(0);
  expect(labels()).toContain('Your saved My List & Continue Watching will be kept in this profile');
  await act(async () =>
    tree.root
      .findByProps({ testID: 'avatar-carousel' })
      .props.onLayout({ nativeEvent: { layout: { width: 330 } } }),
  );
  expect(PROFILE_AVATARS.map(a => button(a.label)?.props.accessibilityRole)).toEqual(Array(20).fill('radio'));
  const carousel = tree.root.findByProps({ testID: 'avatar-carousel' });
  const avatarWidth = (label: string) => {
    const image = button(label).findByType(Image);
    let parent = image.parent;
    while (parent && !StyleSheet.flatten(parent.props.style)?.transform) parent = parent.parent;
    const style = StyleSheet.flatten(parent!.props.style);
    return {
      size: StyleSheet.flatten(image.props.style).width * style.transform[0].scale,
      opacity: style.opacity,
      rim: style.borderWidth * style.transform[0].scale,
    };
  };
  expect(avatarWidth('Ruby Visor')).toEqual({ size: 120, opacity: 1, rim: 2.8125 });
  expect(avatarWidth('Night Panda').size).toBeCloseTo(65.28);
  expect(StyleSheet.flatten(carousel.props.style).height).toBeGreaterThan(128);
  await press('Night Panda');
  expect(button('Night Panda').props.accessibilityState.selected).toBe(true);
  await press('Continue');
  expect(labels()).toContain('Enter a name between 1 and 20 characters.');
  await input('Your Name', ' Mina ');
  await press('Lock with 4-digit PIN');
  await input('Create PIN', '0314');
  await input('Confirm PIN', '0000');
  expect(labels()).toContain('The PINs don’t match.');
  await input('Confirm PIN', '0314');
  await press('Continue');
  expect(store.getSnapshot().activeProfile).toMatchObject({
    avatarId: 'avatar_05',
    name: 'Mina',
    pinHash: expect.any(String),
    myList: [expect.objectContaining({ mediaKey: 'Interstellar' })],
  });
  expect(mounts).toBe(1);
  expect(tree.root.findByProps({ testID: 'home-profile' }).props.children).toBe('Mina');
  expect(await AsyncStorage.getItem(key)).not.toContain('"0314"');
});

async function seed(count: number, locked = false) {
  const disk = new ProfileStore('viewer', () => undefined);
  const ids: string[] = [];
  for (let i = 0; i < count; i++)
    ids.push(
      await disk.createProfile(
        'Viewer ' + (i + 1),
        PROFILE_AVATARS[i].id,
        i === 1 && locked ? '0246' : undefined,
      ),
    );
  await disk.flush();
  disk.close();
  return ids;
}
test('the launch canvas primes picker-sized bundled avatars without exposing selectable profiles', async () => {
  await seed(2);
  const scene = (visible: boolean) => <ProfileProvider uid="viewer"><Gate visible={visible}/></ProfileProvider>;
  await act(async () => { tree = Renderer.create(scene(false)); });
  const warm = tree.root.findByProps({testID: 'picker-prewarm'});
  expect(warm.props.pointerEvents).toBe('none');
  expect(warm.findAllByType(Image)).toHaveLength(2);
  const sizes = warm.findAllByType(Image).map(image => StyleSheet.flatten(image.props.style).width);
  expect(labels()).not.toContain("Who's Watching?");
  await act(async () => tree.update(scene(true)));
  expect(tree.root.findAllByProps({testID: 'picker-prewarm'})).toHaveLength(0);
  expect(labels()).toContain("Who's Watching?");
  const images = tree.root.findByProps({testID: 'profile-picker-overlay'}).findAllByType(Image);
  expect(images.map(image => StyleSheet.flatten(image.props.style).width)).toEqual(expect.arrayContaining(sizes));
});

test.each([1, 2])('local launch with %i profile(s) skips avatar placeholders and opens the unlocked selection before cloud sync', async count => {
  const ids = await seed(count);
  if (count > 1) {
    const disk = new ProfileStore('viewer', () => undefined);
    await disk.hydrateLocal();
    await disk.switchActiveProfile(ids[1]);
    await disk.setRememberLastProfile(true);
    disk.close();
  }
  let release!: () => void;
  const pending = new Promise<void>(done => { release = done; });
  globalThis.fetch = jest.fn(async (url, opts) => { await pending; return cloud.fetch(url, opts); });
  try {
    await mount();
    expect(globalThis.fetch).toHaveBeenCalled();
    expect(tree.root.findAllByProps({testID: 'profile-avatar-skeleton'})).toHaveLength(0);
    expect(labels()).not.toContain("Who's Watching?");
    expect(tree.root.findByProps({testID: 'home-profile'}).props.children).toBe('Viewer ' + count);
  } finally {
    await act(async () => release());
  }
  expect(mounts).toBe(1);
});

test("Who's Watching enforces PINs, caps profiles at five and keeps Home mounted across switches", async () => {
  const ids = await seed(5, true);
  await mount();
  expect(labels()).toContain("Who's Watching?");
  expect(tree.root.findByProps({testID: 'home-header-logo'}).props.style.opacity).toBe(1);
  expect(tree.root.findByProps({testID: 'home-header-logo'}).findByType(Gemstone).props.size).toBe(28);
  expect(tree.root.findByProps({testID: 'profile-picker-overlay'}).findAllByType(Gemstone)).toHaveLength(0);
  expect(button('Add Profile')).toBeUndefined();
  expect(tree.root.findByProps({ testID: 'lock-' + ids[1] })).toBeTruthy();
  await press('Viewer 2');
  const sheet = tree.root.findByProps({ testID: 'profile-pin-sheet' });
  const field = sheet.findByType(TextInput);
  expect(field.props).toMatchObject({
    keyboardType: 'number-pad',
    maxLength: 4,
    caretHidden: true,
    autoFocus: true,
    secureTextEntry: true,
  });
  for (let i = 0; i < 4; i++) expect(sheet.findByProps({ testID: 'pin-box-' + i })).toBeTruthy();
  expect(button('1')).toBeUndefined();
  const feedback = NativeModules.OnyxHaptics;
  feedback.tick.mockClear();
  feedback.impact.mockClear();
  feedback.confirm.mockClear();
  await digits('1');
  await digits(''); // Native keyboard backspace
  await digits('111');
  expect(labels()).not.toContain('Incorrect PIN');
  await digits('1111');
  await waitFor(() => labels().includes('Incorrect PIN'));
  expect(mounts).toBe(0);
  expect(field.props.value).toBe('');
  expect(feedback.impact).toHaveBeenCalledTimes(1);
  await digits('0246');
  await waitFor(() => mounts === 1);
  expect(feedback.tick).not.toHaveBeenCalled();
  expect(feedback.confirm).toHaveBeenCalledTimes(1);
  expect(store.getSnapshot().activeProfile?.avatarId).toBe('avatar_02');
  await act(async () => store.setRememberLastProfile(true));
  expect(store.getSnapshot().rememberLastProfile).toBe(true);
  await act(async () => nav.openProfiles(false));
  expect(button('Back')).toBeDefined();
  expect(button('Manage')).toBeDefined();
  expect(tree.root.findByProps({testID: 'home-header-logo'}).props.style.opacity).toBe(0);
  expect(StyleSheet.flatten(tree.root.findByProps({testID: 'profile-page'}).props.style).backgroundColor).toBe('#08080B');
  await press('Viewer 1');
  expect(tree.root.findByProps({ testID: 'home-profile' }).props.children).toBe('Viewer 1');
  expect(mounts).toBe(1);
  expect(tree.root.findAllByProps({testID: 'profile-switch-transition'})).toHaveLength(0);
  await act(async () => store.hydrateLocal());
  expect(nav.covered).toBe(false);
  await act(async () => nav.openProfiles(true));
  await press('Edit Viewer 2');
  await digits('0246');
  await waitFor(() => labels().includes('Edit profile'));
  await input('Your Name', 'Taylor');
  await press('Change PIN');
  await input('Create PIN', '4321');
  await input('Confirm PIN', '4321');
  await press('Save');
  expect(await store.verifyProfilePin(ids[1], '4321')).toBe(true);
  expect(store.getSnapshot().activeProfile?.name).toBe('Taylor');
  await act(async () => nav.openProfiles(true));
  await press('Edit Taylor');
  await digits('4321');
  await waitFor(() => labels().includes('Edit profile'));
  await press('Lock with 4-digit PIN');
  await press('Save');
  expect(store.getSnapshot().activeProfile?.pinHash).toBeNull();
});

test('adding, cancelling a deletion, and deleting a locked profile require the appropriate controls', async () => {
  await seed(1);
  await mount();
  expect(mounts).toBe(1);
  await act(async () => nav.openProfiles(true));
  await press('Add Profile');
  await input('Your Name', 'Guest');
  await press('Lock with 4-digit PIN');
  await input('Create PIN', '1234');
  await input('Confirm PIN', '1234');
  await press('Continue');
  await act(async () => nav.openProfiles(true));
  await press('Edit Guest');
  await digits('1234');
  await waitFor(() => !!button('Delete profile'));
  await press('Delete profile');
  const confirmation = tree.root
    .findAllByProps({ accessibilityLabel: 'Cancel' })
    .filter(n => typeof n.props.onPress === 'function')
    .pop()!;
  await act(async () => confirmation.props.onPress());
  expect(store.getSnapshot().profiles).toHaveLength(2);
  await press('Delete profile');
  await press('Delete');
  expect(store.getSnapshot().profiles.map(p => p.name)).toEqual(['Viewer 1']);
  await press('Edit Viewer 1');
  expect(button('Delete profile')).toBeUndefined();
});

test('TV PIN setup and unlock keep focusable numeric keys and never open a numeric TextInput', async () => {
  const old = Object.getOwnPropertyDescriptor(Platform, 'isTV');
  Object.defineProperty(Platform, 'isTV', { configurable: true, value: true });
  jest.mocked(useReducedMotion).mockReturnValue(false);
  const keyFeedback = jest.spyOn(onyxHaptics, 'tick');
  try {
    await seed(2, true);
    await mount();
    await press('Viewer 2');
    const pad = () => tree.root.findByProps({ testID: 'profile-pin-sheet' });
    expect(pad().findAllByType(TextInput)).toHaveLength(0);
    expect(button('1').props).toMatchObject({ focusable: true, hasTVPreferredFocus: true });
    keyFeedback.mockClear();
    NativeModules.OnyxHaptics.tick.mockClear();
    for (const k of ['0', '2', '5', 'Backspace', '4', '6']) await press(k);
    expect(keyFeedback).toHaveBeenCalledTimes(6);
    expect(NativeModules.OnyxHaptics.tick).not.toHaveBeenCalled();
    await waitFor(() => mounts === 1);
    expect(tree.root.findAllByProps({testID: 'profile-switch-transition'})).toHaveLength(0);
    await act(async () => nav.openProfiles(true));
    await press('Add Profile');
    await press('Lock with 4-digit PIN');
    expect(pad().findAllByType(TextInput)).toHaveLength(0);
    for (const d of '0213') await press(d);
    expect(labels()).toContain('Confirm PIN');
    await press('Close PIN');
    expect(labels()).toContain('Create profile');
    expect(button('Lock with 4-digit PIN').props.accessibilityState.checked).toBe(false);
  } finally {
    jest.mocked(useReducedMotion).mockReturnValue(true);
    keyFeedback.mockRestore();
    if (old) Object.defineProperty(Platform, 'isTV', old);
    else Reflect.deleteProperty(Platform, 'isTV');
  }
});

test('a rejected phone PIN shakes the boxes, keeps the input open and accepts an immediate retry', async () => {
  const profile: Profile = {
    id: 'id',
    name: 'Nisha',
    avatarId: 'avatar_01',
    pinHash: 'locked',
    createdAt: 1,
    updatedAt: 1,
    preferences: {},
    myList: [],
    continueWatching: [],
    resume: {},
  };
  const check = jest.fn(async (pin: string) => pin === '0123');
  const shake = jest.spyOn(Animated, 'spring');
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  try {
    await act(async () => {
      tree = Renderer.create(
        <ProfilePinPad profile={profile} check={check} cancel={jest.fn()} reduced={false} />,
      );
    });
    await input('Enter PIN', '123');
    expect(check).not.toHaveBeenCalled();
    await input('Enter PIN', '1234');
    expect(check).toHaveBeenCalledTimes(1);
    expect(labels()).toContain('Incorrect PIN');
    expect(shake).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ toValue: 0, useNativeDriver: true }),
    );
    expect(dismiss).not.toHaveBeenCalled();
    expect(tree.root.findByType(TextInput).props.value).toBe('');
    await input('Enter PIN', '0123');
    expect(check).toHaveBeenCalledTimes(2);
    expect(dismiss).toHaveBeenCalledTimes(1);
  } finally {
    shake.mockRestore();
    dismiss.mockRestore();
  }
});

describe('Android phone PIN keyboard positioning', () => {
  let os: PropertyDescriptor | undefined;
  beforeEach(() => {
    os = Object.getOwnPropertyDescriptor(Platform, 'OS');
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  });
  afterEach(async () => {
    await hide();
    if (os) Object.defineProperty(Platform, 'OS', os);
  });
  const viewport = () => tree.root.findByProps({ testID: 'pin-viewport' });
  const margin = () =>
    StyleSheet.flatten(tree.root.findByProps({ testID: 'pin-available-space' }).props.style).marginBottom;
  const layout = (height: number) =>
    act(async () => {
      viewport().props.onLayout({ nativeEvent: { layout: { width: 400, height, x: 0, y: 0 } } });
    });
  const show = (height: number) =>
    act(async () => {
      DeviceEventEmitter.emit('keyboardDidShow', {
        duration: 0,
        easing: 'keyboard',
        endCoordinates: { height, screenY: 800 - height, screenX: 0, width: 400 },
      });
    });
  const hide = () =>
    act(async () => {
      DeviceEventEmitter.emit('keyboardDidHide', {});
    });

  test('unlock shares the activity window, accounts for a partial or full resize, and refocuses after Back', async () => {
    await seed(2, true);
    await mount();
    await press('Viewer 2');
    expect(tree.root.findAllByType(Modal)).toHaveLength(0);
    await layout(800);
    await show(300);
    expect(margin()).toBe(300);
    await layout(680);
    expect(margin()).toBe(180);
    await layout(500);
    expect(margin()).toBe(0);
    await input('Enter PIN', '02');
    await hide();
    await layout(800);
    expect(margin()).toBe(0);
    const field = tree.root.findByType(TextInput);
    field.instance.isFocused.mockReturnValue(true);
    field.instance.focus.mockClear();
    field.instance.blur.mockClear();
    await act(async () => field.props.onPressIn());
    expect(field.instance.blur).toHaveBeenCalledTimes(1);
    expect(field.instance.focus).toHaveBeenCalledTimes(1);
    await show(280);
    expect(margin()).toBe(280);
    expect(field.props.value).toBe('02');
    await input('Enter PIN', '0246');
    await waitFor(() => mounts === 1);
  });

  test('setup and confirm count a resize delivered before the show event only once', async () => {
    await mount();
    await press('Lock with 4-digit PIN');
    expect(tree.root.findAllByType(Modal)).toHaveLength(0);
    await layout(800);
    await layout(500);
    await show(300);
    expect(margin()).toBe(0);
    await layout(800);
    expect(margin()).toBe(300);
    await input('Create PIN', '1234');
    await input('Confirm PIN', '9999');
    expect(labels()).toContain('The PINs don’t match.');
    expect(margin()).toBe(300);
    await hide();
    expect(margin()).toBe(0);
  });

  test('reads an already-open keyboard on entry and uses the measured window bottom', async () => {
    await mount();
    await show(300);
    await press('Lock with 4-digit PIN');
    expect(margin()).toBe(300);
    const host = tree.root.findAllByType(View).find(n => n.props.testID === 'pin-viewport')!;
    host.instance.getBoundingClientRect = () => ({ bottom: 500 });
    await layout(500);
    expect(margin()).toBe(0);
    host.instance.getBoundingClientRect = () => ({ bottom: 800 });
    await layout(800);
    expect(margin()).toBe(300);
    await hide();
    expect(margin()).toBe(0);
  });
});

test.each([1, 3])(
  'a fresh login discovers %i unindexed cloud profiles before mounting the launch route',
  async count => {
    const uid = 'fresh-viewer';
    for (let n = 1; n <= count; n++) {
      const id = 'device-one-' + n;
      cloud.put('users/' + uid + '/profiles/' + id, {
        id,
        name: 'Viewer ' + n,
        avatarId: 'avatar_03',
        createdAt: n,
        updatedAt: n,
        pinHash: null,
        preferences: { preferredAudioLang: 'ta' },
        myList: [{ mediaKey: 'movie', updatedAt: n, reaction: 'Loved' }],
        continueWatching: [],
        resume: {},
      });
    }
    let release!: () => void;
    const delayed = new Promise<void>(r => {
      release = r;
    });
    const calls: string[] = [];
    globalThis.fetch = async (url, opts) => {
      calls.push(String(url));
      expect((opts?.headers as Record<string, string>).Authorization).toBe('Bearer fresh-token');
      if (String(url).includes('/profiles?')) await delayed;
      return cloud.fetch(url, opts);
    };
    const phases: boolean[] = [];
    let editorRenders = 0;
    const editorModule = require('../src/profiles/ui/ProfileEditor');
    const OriginalEditor = editorModule.ProfileEditor;
    const editor = jest.spyOn(editorModule, 'ProfileEditor').mockImplementation((props: any) => {
      editorRenders++;
      return <OriginalEditor {...props} />;
    });
    function Launch() {
      const state = useProfiles();
      phases.push(state.isHydratingProfiles);
      store = state.store;
      return <ProfileExperience visible>{navigation => <Home navigation={navigation} />}</ProfileExperience>;
    }
    const session = (token?: string) => (
      <ProfileProvider uid={uid} token={token}>
        <Launch />
      </ProfileProvider>
    );
    try {
      await act(async () => {
        tree = Renderer.create(session());
      });
      expect(tree.root.findAllByProps({testID: 'profile-avatar-skeleton'})).toHaveLength(0);
      expect(tree.root.findByProps({testID: 'launch-gem'})).toBeTruthy();
      await act(async () => tree.update(session('fresh-token')));
      expect(calls.some(url => url.includes('/users/' + uid + '/profiles?'))).toBe(true);
      expect(phases.every(Boolean)).toBe(true);
      expect(mounts).toBe(0);
      await act(async () => release());
      expect(phases[phases.length - 1]).toBe(false);
      expect(editorRenders).toBe(0);
      expect(store.getLaunchProfileRoute()).toBe(count === 1 ? 'home' : 'picker');
      expect(store.getSnapshot().profiles).toHaveLength(count);
      if (count === 1)
        expect(tree.root.findByProps({ testID: 'home-profile' }).props.children).toBe('Viewer 1');
      else expect(labels()).toContain("Who's Watching?");
      expect(store.getSnapshot().profiles[0]).toMatchObject({
        preferences: { preferredAudioLang: 'ta' },
        myList: [expect.objectContaining({ reaction: 'Loved' })],
      });
      expect(
        JSON.parse((await AsyncStorage.getItem('gdstream.profiles.v1.' + uid))!).base.profiles,
      ).toHaveLength(count);
    } finally {
      release();
      editor.mockRestore();
    }
  },
);

test('a failed initial profile read shows Retry and creates a first profile only after a confirmed empty read', async () => {
  const fetchCloud = globalThis.fetch;
  globalThis.fetch = jest.fn().mockRejectedValue(new Error('Network temporarily unavailable'));
  await mount();
  expect(labels()).toContain('Profiles unavailable');
  expect(labels()).not.toContain('Create profile');
  globalThis.fetch = fetchCloud;
  await press('Retry');
  expect(labels()).toContain('Create profile');
});


test.each([false, true])('picker lifts the measured avatar, holds for Home and docks once (PIN %s)', async locked => {
  const motion = jest.mocked(useReducedMotion);
  motion.mockReturnValue(false);
  const stages = new Map<number, () => void>();
  const originalTiming = Animated.timing;
  const timing = jest.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    const animation = originalTiming(value, config);
    const ms = config.duration;
    if (ms !== 280 && ms !== 410) return animation;
    expect(config.useNativeDriver).toBe(true);
    return {...animation, start: callback => { stages.set(ms, () => {
      (value as Animated.Value).setValue(1);
      callback?.({finished: true});
    }); }};
  });
  try {
    const ids = await seed(2, locked);
    await mount();
    const select = jest.spyOn(store, 'switchActiveProfile');
    const tap = button('Viewer 2').props.onPress;
    const node = (id: string) => tree.root.findAllByType(View).find(n => n.props.testID === id)!;
    const source = node('picker-avatar-' + ids[1]);
    const rects: Record<string, number[]> = {
      ['picker-avatar-' + ids[1]]: [71, 320, 80, 80],
      'profile-switch-transition': [4, 24, 400, 700],
      'header-avatar': [344, 59, 34, 34],
    };
    function measure(this: Renderer.ReactTestInstance, callback: (...args: number[]) => void) {
      callback(...rects[this.props.testID]);
    }
    source.instance.measureInWindow.mockImplementation(measure);
    if (locked) {
      await press('Viewer 2');
      await digits('1111');
      await waitFor(() => labels().includes('Incorrect PIN'));
      expect(mounts).toBe(0);
      expect(node('profile-switch-transition')).toBeUndefined();
      select.mockClear();
    }
    jest.useFakeTimers();
    if (locked) await digits('0246');
    else await act(async () => { tap(); tap(); });
    const host = node('profile-switch-transition');
    host.instance.measureInWindow.mockImplementation(measure);
    await act(async () => { jest.advanceTimersByTime(50); });
    const transform = () => StyleSheet.flatten(tree.root.findByProps({testID: 'profile-flight-avatar'}).props.style).transform;
    expect(transform()[0].translateX.__getValue()).toBe(111);
    expect(transform()[1].translateY.__getValue()).toBe(360);
    expect(labels()).toContain("Who's Watching?");
    expect(mounts).toBe(0);
    await act(async () => stages.get(280)!());
    expect(select).toHaveBeenCalledTimes(1);
    expect(transform()[0].translateX.__getValue()).toBe(204);
    expect(transform()[1].translateY.__getValue()).toBe(192);
    expect(transform()[2].scale.__getValue()).toBeCloseTo(1.45);
    expect(tree.root.findByProps({testID: 'home-profile'}).props.children).toBe('Viewer 2');
    const target = node('header-avatar');
    target.instance.measureInWindow.mockImplementation(measure);
    expect(stages.has(410)).toBe(false);
    await act(async () => { jest.advanceTimersByTime(32); });
    expect(target.instance.measureInWindow).toHaveBeenCalled();
    expect(stages.has(410)).toBe(true);
    expect((nav.avatarOpacity as any).__getValue()).toBe(0);
    const path = transform();
    await act(async () => stages.get(410)!());
    expect(path[0].translateX.__getValue()).toBe(361);
    expect(path[1].translateY.__getValue()).toBe(76);
    expect(path[2].scale.__getValue()).toBeCloseTo(34 / 80);
    expect(nav.avatarOpacity).toBe(1);
    expect(node('profile-switch-transition')).toBeUndefined();
    expect(tree.root.findAllByProps({testID: 'home-logo-flight'})).toHaveLength(0);
    expect(labels()).not.toContain("Who's Watching?");
    expect(tree.root.findByProps({testID: 'home-header-logo'}).props.style.opacity).toBe(1);
    expect(nav.covered).toBe(false);
    expect(mounts).toBe(1);
  } finally {
    jest.useRealTimers();
    timing.mockRestore();
    motion.mockReturnValue(true);
  }
});

test('PIN pad shows the persisted cooldown on reopen and accepts input again after expiry', async () => {
  await seed(2, true);
  await mount();
  await press('Viewer 2');
  for (let i = 0; i < 5; i++) await digits('1111');
  const countdown = () => tree.root.findByProps({testID: 'pin-cooldown'}).props.children.join('');
  expect(countdown()).toMatch(/^Try again in (29|30)s$/);
  await press('Close PIN');
  await press('Viewer 2');
  expect(countdown()).toMatch(/^Try again in (29|30)s$/);
  await digits('0246');
  expect(mounts).toBe(0);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 31_000);
  try {
    await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, 1050)); });
    expect(tree.root.findAllByProps({testID: 'pin-cooldown'})).toHaveLength(0);
    await digits('0246');
    await waitFor(() => mounts === 1);
  } finally {
    clock.mockRestore();
  }
});
