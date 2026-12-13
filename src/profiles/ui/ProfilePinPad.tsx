import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { nativeMotion } from '../../components/OnyxGlass';
import { onyxHaptics } from '../../utils/onyxHaptics';
import type { Profile } from '../profileModel';
import { ProfileOverlay, usesActivityWindow } from './ProfileOverlay';
import { Portrait, s, theme } from './ProfileControls';

type PinPrompt = { reduced: boolean; cancel: () => void; lockedUntil?: (id: string) => Promise<number> } & (
  | { profile: Profile; check: (pin: string) => Promise<boolean>; onCreated?: never }
  | { profile?: never; check?: never; onCreated: (pin: string) => void }
);
const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Cancel', '0', 'Backspace'];
// Measure the stationary viewport, never the scroll view that receives the lift.
function usePinKeyboard() {
  const phone = usesActivityWindow();
  const viewport = useRef<React.ComponentRef<typeof View>>(null);
  const [ime, setIme] = useState(() => (phone ? Keyboard.metrics() : undefined));
  const [frame, setFrame] = useState({ width: 0, height: 0, restingHeight: 0, bottom: 0 });

  useLayoutEffect(() => {
    if (!phone) return;
    const show = Keyboard.addListener('keyboardDidShow', e => setIme(e.endCoordinates));
    const hide = Keyboard.addListener('keyboardDidHide', () => setIme(undefined));
    setIme(Keyboard.metrics());
    return () => {
      show.remove();
      hide.remove();
    };
  }, [phone]);

  function measure(e: LayoutChangeEvent) {
    const { width, height } = e.nativeEvent.layout;
    if (!width || !height) return;
    const rect = viewport.current?.getBoundingClientRect?.();
    const bottom = rect?.bottom || 0;
    const isHidden = !Keyboard.isVisible();
    setFrame(previous => ({
      width,
      height,
      bottom,
      // Android can deliver the smaller layout before keyboardDidShow.
      restingHeight: Math.max(previous.width === width ? previous.restingHeight : 0, isHidden ? height : 0),
    }));
  }

  const resizedBy = Math.max(0, frame.restingHeight - frame.height);
  // The screen coordinate also accounts for system bars and an already-open IME
  // when there was no keyboard-free layout for this prompt.
  const hasPosition = frame.bottom > 0 && ime != null && Number.isFinite(ime.screenY);
  const lift = ime
    ? Math.max(
        0,
        hasPosition ? frame.bottom - ime.screenY : 0,
        frame.restingHeight || !hasPosition ? ime.height - resizedBy : 0,
      )
    : 0;
  return { viewport, onLayout: phone ? measure : undefined, lift, keyboardShown: !!ime };
}

export function ProfilePinPad(props: PinPrompt) {
  const { reduced, cancel, profile } = props;
  const [deadline, setDeadline] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const { lockedUntil } = props;
  useEffect(() => {
    if (!profile || !lockedUntil) return;
    let mounted = true;
    void lockedUntil(profile.id).then(until => {
      if (mounted) setDeadline(until);
    }).catch(() => {
      if (mounted) setError('Could not check PIN attempts. Try again.');
    });
    return () => { mounted = false; };
  }, [profile?.id, lockedUntil]);
  useEffect(() => {
    if (!deadline) return;
    const update = () => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemaining(seconds);
      if (!seconds) setDeadline(0);
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  const [digits, setDigits] = useState('');
  const [firstPin, setFirstPin] = useState('');
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [focus, setFocus] = useState('');
  const keyboard = useRef<React.ComponentRef<typeof TextInput>>(null);
  const value = useRef('');
  const checking = useRef(false);
  const live = useRef(true);
  const shake = useRef(new Animated.Value(0)).current;
  const entrance = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const flash = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const tv = Platform.isTV;
  const { viewport, onLayout, lift, keyboardShown } = usePinKeyboard();
  const title = profile ? 'Enter PIN' : firstPin ? 'Confirm PIN' : 'Create PIN';
  const subtitle = profile
    ? 'Enter 4-digit PIN for ' + profile.name
    : firstPin
    ? 'Enter your new PIN again'
    : 'Use this 4-digit PIN to lock this profile';

  useEffect(() => {
    live.current = true;
    if (reduced) entrance.setValue(1);
    else Animated.timing(entrance, { ...nativeMotion, toValue: 1, duration: 180 }).start();
    return () => {
      live.current = false;
      clearTimeout(flash.current);
      shake.stopAnimation();
      entrance.stopAnimation();
    };
  }, [reduced, shake, entrance]);

  function close() {
    if (checking.current) return;
    if (!tv) Keyboard.dismiss();
    cancel();
  }
  function replace(next: string) {
    value.current = next;
    setDigits(next);
  }
  async function enter(text: string) {
    const next = text.replace(/[^0-9]/g, '').slice(0, 4);
    if (checking.current || deadline > Date.now() || next === value.current) return;
    if (tv) onyxHaptics.tick();
    replace(next);
    setError('');
    setInvalid(false);
    if (next.length !== 4) return;
    if (!profile && !firstPin) {
      setFirstPin(next);
      replace('');
      return;
    }
    checking.current = true;
    try {
      if (profile ? await props.check(next) : firstPin === next) {
        if (!tv) Keyboard.dismiss();
        props.onCreated?.(next);
        return;
      }
      const until = profile && lockedUntil ? await lockedUntil(profile.id) : 0;
      if (live.current) {
        if (until > Date.now()) setDeadline(until);
        else setError(profile ? 'Incorrect PIN' : 'The PINs don’t match.');
      }
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : 'Could not verify PIN. Try again.');
    } finally {
      checking.current = false;
    }
    if (!live.current) return;
    replace('');
    setInvalid(true);
    onyxHaptics.impact();
    clearTimeout(flash.current);
    flash.current = setTimeout(() => setInvalid(false), 500);
    if (!reduced) {
      shake.setValue(8);
      Animated.spring(shake, { ...nativeMotion, toValue: 0, stiffness: 720, damping: 8 }).start();
    }
    if (!tv) keyboard.current?.focus();
  }

  const AvailableSpace = usesActivityWindow() ? SafeAreaView : KeyboardAvoidingView;
  return (
    <ProfileOverlay
      close={() => {
        if (usesActivityWindow() && Keyboard.isVisible()) Keyboard.dismiss();
        else close();
      }}
      onShow={() => {
        if (!tv) keyboard.current?.focus();
      }}
    >
      <View ref={viewport} testID="pin-viewport" collapsable={false} onLayout={onLayout} style={styles.scrim}>
        <AvailableSpace
          style={[styles.keyboardViewport, { marginBottom: lift }]}
          testID="pin-available-space"
          {...(usesActivityWindow()
            ? { edges: keyboardShown ? (['top', 'left', 'right'] as const) : undefined }
            : { behavior: Platform.OS === 'ios' ? ('padding' as const) : undefined })}
        >
          <ScrollView
            keyboardShouldPersistTaps="always"
            contentContainerStyle={[styles.bottom, tv && styles.tvCenter]}
          >
            <Animated.View
              accessibilityViewIsModal
              testID="profile-pin-sheet"
              style={[
                styles.sheet,
                tv && styles.tvSheet,
                {
                  opacity: entrance,
                  transform: [{ translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [32, 0] }) }],
                },
              ]}
            >
              <View style={styles.header}>
                {profile ? (
                  <Portrait id={profile.avatarId} size={48} />
                ) : (
                  <View style={styles.shield}>
                    <Icon name="lock-outline" size={24} color="#F7CAD6" />
                  </View>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close PIN"
                  onPress={close}
                  focusable
                  onFocus={() => setFocus('close')}
                  onBlur={() => setFocus('')}
                  style={[styles.close, focus === 'close' && s.focus]}
                >
                  <Icon name="close" size={22} color={theme.silver} />
                </Pressable>
              </View>
              <Text accessibilityRole="header" style={styles.title}>
                {title}
              </Text>
              <Text style={s.label}>{subtitle}</Text>
              <Animated.View style={[styles.boxes, { transform: [{ translateX: shake }] }]}>
                <View
                  pointerEvents="none"
                  accessible={tv}
                  accessibilityLabel={digits.length + ' of 4 digits entered'}
                  style={styles.row}
                >
                  {[0, 1, 2, 3].map(i => (
                    <View
                      testID={'pin-box-' + i}
                      key={i}
                      style={[styles.box, i === digits.length && styles.current, invalid && styles.invalid]}
                    >
                      {i < digits.length && <View style={styles.dot} />}
                    </View>
                  ))}
                </View>
                {!tv && (
                  <TextInput
                    ref={keyboard}
                    autoFocus
                    accessibilityLabel={title}
                    accessibilityValue={{ text: digits.length + ' of 4 digits entered' }}
                    secureTextEntry
                    caretHidden
                    cursorColor="transparent"
                    selectionColor="transparent"
                    underlineColorAndroid="transparent"
                    keyboardType="number-pad"
                    maxLength={4}
                    autoCorrect={false}
                    autoComplete="off"
                    importantForAutofill="no"
                    value={digits}
                    onPressIn={() => {
                      const input = keyboard.current;
                      if (!usesActivityWindow() || !input) return;
                      // Back can hide the IME without clearing native input focus.
                      if (!Keyboard.isVisible() && input.isFocused()) input.blur();
                      input.focus();
                    }}
                    onChangeText={enter}
                    style={styles.capture}
                  />
                )}
              </Animated.View>
              {remaining > 0 ? (
                <Text testID="pin-cooldown" style={s.label}>Try again in {remaining}s</Text>
              ) : !!error && (
                <Text accessibilityLiveRegion="polite" style={s.error}>
                  {error}
                </Text>
              )}
              {tv && (
                <View testID="profile-tv-keypad" style={styles.keys}>
                  {keys.map(key => (
                    <Pressable
                      key={key}
                      accessibilityRole="button"
                      accessibilityLabel={key}
                      focusable
                      hasTVPreferredFocus={key === '1'}
                      onFocus={() => setFocus(key)}
                      onBlur={() => setFocus('')}
                      onPress={() =>
                        key === 'Cancel'
                          ? close()
                          : enter(key === 'Backspace' ? value.current.slice(0, -1) : value.current + key)
                      }
                      style={({ pressed }) => [
                        styles.key,
                        focus === key && s.focus,
                        pressed && { opacity: 0.65 },
                      ]}
                    >
                      {key === 'Backspace' ? (
                        <Icon name="backspace" size={19} color="#FFF" />
                      ) : (
                        <Text style={[styles.number, key === 'Cancel' && { fontSize: 13 }]}>{key}</Text>
                      )}
                    </Pressable>
                  ))}
                </View>
              )}
            </Animated.View>
          </ScrollView>
        </AvailableSpace>
      </View>
    </ProfileOverlay>
  );
}
const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(3,3,7,.7)' },
  keyboardViewport: { flex: 1 },
  bottom: { flexGrow: 1, justifyContent: 'flex-end' },
  tvCenter: { alignItems: 'center', justifyContent: 'center', padding: 12 },
  sheet: {
    width: '100%',
    alignSelf: 'center',
    maxWidth: 552,
    padding: 22,
    gap: 8,
    borderTopWidth: 1,
    borderColor: theme.line,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: 'rgba(14,15,22,.96)',
  },
  tvSheet: { maxWidth: 360, borderWidth: 1, borderRadius: 24, padding: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 },
  shield: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#351725',
    alignItems: 'center',
    justifyContent: 'center',
  },
  close: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: theme.line,
  },
  title: { color: theme.silver, fontSize: 24, fontFamily: theme.bold },
  boxes: { alignSelf: 'center', width: '100%', maxWidth: 282, marginVertical: 10 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 14 },
  box: {
    flex: 1,
    maxWidth: 60,
    aspectRatio: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FFFFFF29',
    backgroundColor: '#1C1C26',
    alignItems: 'center',
    justifyContent: 'center',
  },
  current: { borderColor: '#FFF' },
  invalid: { borderColor: '#E57791' },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: theme.silver },
  capture: { ...StyleSheet.absoluteFill, padding: 0, color: 'transparent', backgroundColor: 'transparent' },
  keys: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  key: {
    width: '30%',
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: '#22212C',
  },
  number: { color: '#FFF', fontFamily: theme.bold, fontVariant: ['tabular-nums'], fontSize: 19 },
});
