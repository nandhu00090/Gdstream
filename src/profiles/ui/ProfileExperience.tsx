import {ProfileSkeleton} from './ProfileSkeleton';
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Platform,
  Keyboard,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
  Dimensions,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, initialWindowMetrics } from 'react-native-safe-area-context';
import { nativeMotion, useReducedMotion } from '../../components/OnyxGlass';
import { onyxHaptics } from '../../utils/onyxHaptics';
import { useProfiles } from '../ProfileContext';
import type { Profile } from '../profileModel';
import { ProfilePicker, pickerAvatarSize } from './ProfilePicker';
import { ProfileEditor, type ProfileInput } from './ProfileEditor';
import { ProfilePinPad } from './ProfilePinPad';
import { ProfileOverlay } from './ProfileOverlay';
import {ProfileSwitchTransition, type AvatarRef} from './ProfileSwitchTransition';
import {homeHeaderInset, homeHeaderTop, HomeLogoDestination, OnyxHeaderBrand} from '../../components/OnyxHeaderBrand';
import { Action, Portrait, s } from './ProfileControls';

type Page = 'home' | 'first' | 'picker' | 'manage' | 'add' | 'edit';
export type ProfileNavigation = {
  covered: boolean;
  revealingHome: boolean;
  openProfiles: (manage: boolean) => void;
  addProfile: () => void;
  avatarTarget: AvatarRef;
  avatarOpacity: number | Animated.AnimatedInterpolation<number>;
  isolatedId?: string;
  switchProfile: (profile: Profile, source: AvatarRef, closeHub: () => void) => void;
};
type LaunchProps = {
  children: (nav: ProfileNavigation) => React.ReactNode;
  visible: boolean;
  onReady?: () => void;
};
export function ProfileExperience(props: LaunchProps) {
  const { isHydratingProfiles, activeProfile, activeProfileId, profiles, store } = useProfiles();
  // AccountBootstrap has read the account-scoped profile list and preference.
  // Only a locally unlocked launch selection can enter Home during cloud sync.
  const pending = isHydratingProfiles && !activeProfile;
  const selected = profiles.find(profile => profile.id === activeProfileId);
  return <>
    {/* Packaged WebP resources have no network URI for Image.prefetch.
        Prime Fresco with the exact picker size behind the launch canvas. */}
    {!props.visible && profiles.length > 0 && <View testID="picker-prewarm" collapsable={false}
      pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
      style={{position: 'absolute', opacity: 0}}>
      {Array.from(new Set([selected?.avatarId, ...profiles.map(profile => profile.avatarId)]))
        .filter(Boolean).map(id => <Portrait key={id} id={id} size={pickerAvatarSize(Dimensions.get('window').width)}/>)}
    </View>}
    {pending ? props.visible && <ProfileSkeleton picker={store.getLaunchProfileRoute() === 'picker'}/> :
      <ProfileRoutes {...props} />}
  </>;
}
function ProfileRoutes({ children, visible, onReady }: LaunchProps) {
  const { store, profiles, activeProfile, syncError } = useProfiles();
  const reduced = useReducedMotion();
  const [page, setPage] = useState<Page>(() => {
    const target = store.getLaunchProfileRoute();
    return target === 'create-first' ? 'first' : target;
  });
  const [started, setStarted] = useState(page === 'home');
  const [target, setTarget] = useState('');
  const [challenge, setChallenge] = useState<'edit' | 'switch' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const avatarTarget = useRef<React.ComponentRef<typeof View>>(null);
  const dock = useRef(new Animated.Value(0)).current;
  const origin = useRef<AvatarRef | null>(null);
  const closeHub = useRef<(() => void) | undefined>(undefined);
  const [flight, setFlight] = useState<{profile: Profile; source: AvatarRef; unlocked: boolean}>();
  const [isolatedId, setIsolatedId] = useState<string>();
  const outer = useContext(HomeLogoDestination);
  const localTarget = useRef<React.ComponentRef<typeof View>>(null);
  const entrance = useRef(new Animated.Value(0)).current;
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const previous = useRef<'manage' | 'picker'>('picker');
  const canReturn = useRef(false);
  const verified = useRef<{ id: string; hash: string; pin: string } | null>(null);
  const busy = useRef(false);
  const live = useRef(true);
  const item = profiles.find(p => p.id === target);
  const screen: Page = page === 'home' && !activeProfile ? (profiles.length ? 'picker' : 'first') : page;
  const covered = screen !== 'home';
  const profilesUnavailable = screen === 'first' && syncError && !profiles.length;
  const editorOpen = !profilesUnavailable && (screen === 'edit' || screen === 'add' || screen === 'first');
  useEffect(() => {
    if (covered) onReady?.();
  }, [covered, onReady]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      verified.current = null;
    };
  }, []);
  useEffect(() => {
    if (busy.current || flight) return;
    if (page === 'first' && profiles.length)
      setPage(store.getLaunchProfileRoute() === 'home' ? 'home' : 'picker');
    if (page === 'home' && profiles.length && !activeProfile) {
      canReturn.current = false;
      setPage('picker');
    }
    if (!profiles.length && page !== 'first') setPage('first');
    if ((page === 'edit' || challenge) && !item) {
      setPage('manage');
      setChallenge(null);
      setDeleting(false);
      verified.current = null;
    }
    if (page === 'edit' && item?.pinHash && verified.current?.hash !== item.pinHash) {
      setDeleting(false);
      setChallenge('edit');
      setPage('manage');
    }
  }, [profiles, page, challenge, item, flight, store, activeProfile]);
  useEffect(() => {
    if (screen === 'home') setStarted(true);
  }, [screen]);
  const finish = useCallback(() => {
    if (!live.current) return;
    busy.current = false;
    setFlight(undefined);
    setIsolatedId(undefined);
    setPage('home');
  }, []);

  const pickerOpen = !profilesUnavailable && (screen === 'picker' || screen === 'manage');
  const showPicker = visible && pickerOpen;
  React.useLayoutEffect(() => {
    if (!showPicker || reduced || Platform.isTV) { entrance.setValue(1); return; }
    entrance.setValue(0);
    const enter = Animated.timing(entrance, {...nativeMotion, toValue: 1, duration: 240});
    enter.start();
    return () => enter.stop();
  }, [showPicker, entrance, reduced]);

  function clearEditor() {
    verified.current = null;
    setError('');
    setChallenge(null);
    setDeleting(false);
  }
  function goHome() {
    clearEditor();
    setStarted(true);
    closeHub.current?.();
    closeHub.current = undefined;
    finish();
  }

  async function activate(p: Profile, pin?: string) {
    if (busy.current) return false;
    busy.current = true;
    try {
      const source = origin.current;
      const animate = !reduced && !Platform.isTV && source;
      // The store verifies and commits a protected selection atomically.
      // Never begin a flight (or mount Home) before it accepts the PIN.
      if (pin || !animate) await store.switchActiveProfile(p.id, pin);
      if (!live.current) return false;
      if (pin) onyxHaptics.confirm();
      if (animate) {
        setChallenge(null);
        dock.setValue(0);
        setFlight({profile: p, source, unlocked: !!pin});
      } else goHome();
      return true;
    } catch (e) {
      busy.current = false;
      if (e instanceof Error && e.message === 'Incorrect profile PIN.') return false;
      throw e;
    }
  }

  async function prepareHome() {
    if (!flight) return false;
    try {
      if (!flight.unlocked) await store.switchActiveProfile(flight.profile.id);
      if (!live.current) return false;
      closeHub.current?.();
      closeHub.current = undefined;
      setStarted(true);
      setPage('home');
      return true;
    } catch (e) {
      if (!live.current) return false;
      closeHub.current?.();
      closeHub.current = undefined;
      busy.current = false;
      setFlight(undefined);
      setIsolatedId(undefined);
      setError(e instanceof Error ? e.message : 'Could not switch profiles.');
      setPage('picker');
      return false;
    }
  }
  function openProfiles(manage: boolean) {
    closeHub.current = undefined;
    clearEditor();
    canReturn.current = !!store.getSnapshot().activeProfile;
    setPage(manage ? 'manage' : 'picker');
  }
  function back() {
    if (busy.current) return;
    if (challenge) {
      setChallenge(null);
      return;
    }
    if (deleting) {
      setDeleting(false);
      return;
    }
    clearEditor();
    if (screen === 'edit' || screen === 'add') setPage(previous.current);
    else if (screen === 'manage') setPage('picker');
    else if (canReturn.current && activeProfile) setPage('home');
    else BackHandler.exitApp();
  }
  function choose(p: Profile, source: AvatarRef, dismissHub?: () => void) {
    if (busy.current || challenge) return;
    origin.current = source;
    closeHub.current = dismissHub;
    onyxHaptics.tick();
    clearEditor();
    setTarget(p.id);
    if (p.pinHash) {
      setChallenge(screen === 'manage' ? 'edit' : 'switch');
      return;
    }
    if (screen === 'manage') {
      previous.current = 'manage';
      setPage('edit');
    } else void activate(p).catch(e => setError(String(e.message || e)));
  }
  async function save(input: ProfileInput) {
    if (busy.current) return;
    busy.current = true;
    Keyboard.dismiss();
    try {
      let id: string;
      let unlockPin = input.pin;
      if (screen === 'edit') {
        if (!item) throw new Error('This profile no longer exists.');
        const current = store.getSnapshot().profiles.find(p => p.id === item.id);
        if (
          !current ||
          (current.pinHash && (verified.current?.id !== current.id || verified.current.hash !== current.pinHash))
        )
          throw new Error('Verify the current PIN first.');
        const old = verified.current?.pin ?? '';
        if (current.pinHash && !input.lock) await store.removeProfilePin(item.id, old);
        else if (current.pinHash && input.pin) await store.changeProfilePin(item.id, old, input.pin);
        else if (!current.pinHash && input.lock) await store.setProfilePin(item.id, input.pin);
        else if (current.pinHash) unlockPin = old;
        await store.updateProfile(item.id, { name: input.name, avatarId: input.avatarId });
        id = item.id;
      } else id = await store.createProfile(input.name, input.avatarId, input.lock ? input.pin : undefined);
      await store.switchActiveProfile(id, input.lock ? unlockPin : undefined);
      if (!live.current) return;
      const selected = store.getSnapshot().activeProfile;
      if (!selected) throw new Error('Select the profile to continue.');
      onyxHaptics.confirm();
      goHome();
    } catch (e) {
      busy.current = false;
      throw e;
    }
  }
  async function remove() {
    if (!item || busy.current) return;
    const current = store.getSnapshot().profiles.find(p => p.id === item.id);
    if (
      !current ||
      (current.pinHash && (verified.current?.id !== current.id || current.pinHash !== verified.current.hash))
    ) {
      back();
      return;
    }
    busy.current = true;
    try {
      await store.deleteProfile(item.id);
      clearEditor();
      setPage('manage');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete profile.');
      setDeleting(false);
    } finally {
      busy.current = false;
    }
  }
  const homeMounted = started || screen === 'home';
  // At launch the measured, inert brand is the only thing behind the picker.
  // Keep the canvas behind that target, but always cover a mounted catalog.
  const launchPicker = pickerOpen && !homeMounted;
  return (
    <HomeLogoDestination.Provider value={{target: outer?.target ?? localTarget, hidden: !!outer?.hidden || (visible && covered && !launchPicker),
      contentOpacity: covered ? 0 : outer?.contentOpacity}}>
      {!homeMounted && <View pointerEvents="none" style={[s.page, styles.dockedHeader]}>
        <OnyxHeaderBrand revealed={false}/>
      </View>}
      {homeMounted && <View style={{flex: 1}} pointerEvents={covered || flight ? 'none' : 'auto'}
        importantForAccessibility={covered || flight ? 'no-hide-descendants' : 'auto'}>
        {children({ covered, revealingHome: !!flight && !covered, openProfiles, avatarTarget, isolatedId,
          avatarOpacity: flight ? dock.interpolate({inputRange: [0, .93, 1], outputRange: [0, 0, 1]}) : 1,
          switchProfile: choose, addProfile: () => {
            openProfiles(false);
            previous.current = 'picker';
            setPage('add');
          } })}
      </View>}
      {visible && covered && (
        <ProfileOverlay underSystemBars close={back}>
          <SafeAreaProvider
            style={{ flex: 1 }}
            initialMetrics={
              initialWindowMetrics ?? {
                frame: { x: 0, y: 0, ...Dimensions.get('window') },
                insets: { top: 0, bottom: 0, left: 0, right: 0 },
              }
            }
          >
            <Animated.View
              pointerEvents={flight ? 'none' : 'auto'}
              importantForAccessibility={flight || challenge ? 'no-hide-descendants' : 'auto'}
              testID="profile-page"
              style={[s.page, launchPicker && {backgroundColor: 'transparent'}]}
            >
              <SafeAreaView style={{ flex: 1 }} edges={editorOpen ? [] : undefined}>
                <View pointerEvents="none" style={s.aura} />
                {profilesUnavailable ? (
                  <View style={styles.spotlight}>
                    <Text style={s.heading}>Profiles unavailable</Text>
                    <Text style={s.label}>Check your connection to load your profiles.</Text>
                    <Action
                      label="Retry"
                      preferred
                      disabled={retrying}
                      press={() => {
                        setRetrying(true);
                        void store.hydrateProfilesFromCloud().finally(() => setRetrying(false));
                      }}
                    />
                  </View>
                ) : editorOpen ? (
                  <ProfileEditor
                    key={screen + target}
                    profile={screen === 'edit' ? item : undefined}
                    first={screen === 'first'}
                    reduced={reduced}
                    removable={profiles.length > 1}
                    save={save}
                    cancel={screen === 'first' ? undefined : back}
                    remove={() => setDeleting(true)}
                  />
                ) : (
                  <Animated.View testID="profile-picker-overlay" style={{flex: 1, opacity: entrance,
                    transform: [{translateY: entrance.interpolate({inputRange: [0, 1], outputRange: [10, 0]})}]}}>
                  <ProfilePicker
                    profiles={profiles} hiddenId={isolatedId}
                    reduced={reduced}
                    manage={screen === 'manage'}
                    choose={choose}
                    toggle={() => {
                      onyxHaptics.impact();
                      setPage(screen === 'manage' ? 'picker' : 'manage');
                    }}
                    add={() => {
                      previous.current = screen === 'manage' ? 'manage' : 'picker';
                      setPage('add');
                    }}
                    cancel={canReturn.current && activeProfile ? back : undefined}
                  />
                  </Animated.View>
                )}
                {!!error && (
                  <Text accessibilityLiveRegion="polite" style={s.error}>
                    {error}
                  </Text>
                )}
              </SafeAreaView>
            </Animated.View>
          </SafeAreaProvider>
          {item && challenge && (
            <ProfilePinPad
              key={item.id}
              profile={item}
              lockedUntil={store.pinLockedUntil}
              reduced={reduced}
              cancel={() => setChallenge(null)}
              check={async pin => {
                if (challenge === 'switch') return activate(item, pin);
                const hash = await store.verifiedPinHash(item.id, pin);
                if (
                  !hash ||
                  !live.current ||
                  store.getSnapshot().profiles.find(p => p.id === item.id)?.pinHash !== hash
                )
                  return false;
                verified.current = { id: item.id, pin, hash };
                onyxHaptics.confirm();
                previous.current = 'manage';
                setChallenge(null);
                setPage('edit');
                return true;
              }}
            />
          )}
          {deleting && item && (
            <Modal visible transparent statusBarTranslucent={!Platform.isTV} navigationBarTranslucent={!Platform.isTV} onRequestClose={back} animationType="none">
              <SafeAreaView style={styles.scrim} edges={Platform.isTV ? [] : undefined}>
                <ScrollView contentContainerStyle={styles.confirmCenter}>
                <View style={styles.confirm}>
                  <Text style={s.heading}>Delete {item.name}?</Text>
                  <Text style={s.label}>This removes this profile’s My List and Continue Watching.</Text>
                  <Action preferred label="Cancel" press={back} />
                  <Action destructive label="Delete" press={remove} />
                </View>
                </ScrollView>
              </SafeAreaView>
            </Modal>
          )}
        </ProfileOverlay>
      )}
      {visible && !covered && item && challenge === 'switch' && (
        <ProfilePinPad key={item.id} profile={item} reduced={reduced} cancel={() => setChallenge(null)}
          check={pin => activate(item, pin)}/>
      )}
      {flight && <ProfileSwitchTransition avatarId={flight.profile.avatarId} source={flight.source}
        destination={avatarTarget} dock={dock} isolate={() => setIsolatedId(flight.profile.id)} prepare={prepareHome} finish={finish}/>}
    </HomeLogoDestination.Provider>
  );
}
const styles = StyleSheet.create({
  dockedHeader: {paddingTop: homeHeaderTop, paddingHorizontal: homeHeaderInset, alignItems: 'flex-start'},
  spotlight: { flex: 1, padding: 24, justifyContent: 'center', alignItems: 'center', gap: 16 },
  scrim: { flex: 1, backgroundColor: 'rgba(2,2,5,.78)' },
  confirmCenter: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  confirm: {
    width: '100%',
    maxWidth: 360,
    padding: 22,
    gap: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#FFFFFF36',
    borderRadius: 22,
    backgroundColor: '#141419',
  },
});
