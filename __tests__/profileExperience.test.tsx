import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Image, NativeModules, Text, TextInput, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ProfileProvider, useProfiles } from '../src/profiles/ProfileContext';
import { ProfileStore } from '../src/profiles/profileStorage';
import { PROFILE_AVATARS, profileAvatar } from '../src/utils/profileAvatars';
import { ProfileExperience, type ProfileNavigation } from '../src/profiles/ui/ProfileExperience';
import { ActiveProfileCard } from '../src/profiles/ui/ActiveProfileCard';
import { getDeviceUsage } from '../src/auth/firebaseAuth';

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
  useReducedMotion: () => true,
}));
jest.setTimeout(30000);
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
      <Text testID="home-profile">{activeProfile?.name}</Text>
      <ActiveProfileCard uid="viewer" idToken="token" open={navigation.openProfiles} />
    </View>
  );
}
function Gate() {
  const state = useProfiles();
  store = state.store;
  const [ready, set] = React.useState(false);
  React.useEffect(() => {
    void store.hydrateLocal().then(() => set(true));
  }, []);
  return ready ? (
    <ProfileExperience visible onReady={onReady}>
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
    tree.root
      .findAllByType(TextInput)
      .find(n => n.props.accessibilityLabel === label)!
      .props.onChangeText(value);
  });
const digits = async (pin: string) => {
  for (const d of pin) await press(d);
};
const mount = () =>
  act(async () => {
    tree = Renderer.create(
      <ProfileProvider uid="viewer">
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
  mounts = 0;
  onReady = jest.fn();
  jest.clearAllMocks();
  await AsyncStorage.clear();
  NativeModules.OnyxHaptics = { tick: jest.fn(), impact: jest.fn(), confirm: jest.fn() };
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: require('crypto').webcrypto });
});
afterEach(async () => {
  if (tree) await act(async () => tree.unmount());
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
  await press('Night Panda');
  expect(button('Night Panda').props.accessibilityState.selected).toBe(true);
  await press('Continue');
  expect(labels()).toContain('Enter a name between 1 and 20 characters.');
  await input('Your Name', ' Mina ');
  await press('Lock with 4-digit PIN');
  await input('4-digit PIN', '0314');
  await input('Confirm PIN', '0000');
  await press('Continue');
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
test("Who's Watching enforces PINs, caps profiles at five and keeps Home mounted across switches", async () => {
  const ids = await seed(5, true);
  await mount();
  expect(labels()).toContain("Who's Watching?");
  expect(button('Add Profile')).toBeUndefined();
  expect(tree.root.findByProps({ testID: 'lock-' + ids[1] })).toBeTruthy();
  await press('Viewer 2');
  await digits('1111');
  await waitFor(() => labels().includes('Incorrect PIN'));
  expect(mounts).toBe(0);
  expect(tree.root.findByProps({ accessibilityLabel: '0 of 4 digits entered' })).toBeTruthy();
  await digits('0246');
  await waitFor(() => mounts === 1);
  expect(labels()).toContain('Devices: 1 / 2');
  expect(getDeviceUsage).toHaveBeenCalledWith({ uid: 'viewer', idToken: 'token' });
  const card = tree.root.findByProps({ testID: 'active-profile-card' });
  expect(card.findByType(Image).props.source).toEqual(profileAvatar('avatar_02').source);
  await press('Remember last profile on launch');
  expect(store.getSnapshot().rememberLastProfile).toBe(true);
  await press('Switch Profile');
  await press('Viewer 1');
  expect(tree.root.findByProps({ testID: 'home-profile' }).props.children).toBe('Viewer 1');
  expect(mounts).toBe(1);
  await act(async () => store.hydrateLocal());
  expect(nav.covered).toBe(false);
  await press('Manage Profiles');
  await press('Edit Viewer 2');
  await digits('0246');
  await waitFor(() => labels().includes('Edit profile'));
  await input('Your Name', 'Taylor');
  await press('Change PIN');
  await input('4-digit PIN', '4321');
  await input('Confirm PIN', '4321');
  await press('Save');
  expect(await store.verifyProfilePin(ids[1], '4321')).toBe(true);
  expect(store.getSnapshot().activeProfile?.name).toBe('Taylor');
  await press('Manage Profiles');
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
  await press('Manage Profiles');
  await press('Add Profile');
  await input('Your Name', 'Guest');
  await press('Lock with 4-digit PIN');
  await input('4-digit PIN', '1234');
  await input('Confirm PIN', '1234');
  await press('Continue');
  await press('Manage Profiles');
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
