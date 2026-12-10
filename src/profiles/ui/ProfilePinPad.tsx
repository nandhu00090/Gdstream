import React, { useEffect, useRef, useState } from 'react';
import { Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { nativeMotion } from '../../components/OnyxGlass';
import { onyxHaptics } from '../../utils/onyxHaptics';
import type { Profile } from '../profileModel';
import { Portrait, s, theme } from './ProfileControls';

function Dot({ filled, reduced }: { filled: boolean; reduced: boolean }) {
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!filled || reduced) {
      scale.setValue(1);
      return;
    }
    scale.setValue(0.72);
    const pop = Animated.spring(scale, { ...nativeMotion, toValue: 1, damping: 10, stiffness: 360 });
    pop.start();
    return () => pop.stop();
  }, [scale, filled, reduced]);
  return <Animated.View style={[styles.dot, filled && styles.filled, { transform: [{ scale }] }]} />;
}
export function ProfilePinPad({
  profile,
  check,
  cancel,
  reduced,
}: {
  profile: Profile;
  check: (pin: string) => Promise<boolean>;
  cancel: () => void;
  reduced: boolean;
}) {
  const [digits, setDigits] = useState('');
  const value = useRef('');
  const [error, setError] = useState('');
  const [focus, setFocus] = useState('');
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  const shake = useRef(new Animated.Value(0)).current;
  const flash = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      clearTimeout(flash.current);
      shake.stopAnimation();
    };
  }, [shake]);
  async function input(key: string) {
    if (value.current.length === 4) return;
    if (key === 'Cancel') {
      cancel();
      return;
    }
    onyxHaptics.tick();
    value.current = key === 'Backspace' ? value.current.slice(0, -1) : value.current + key;
    setDigits(value.current);
    setError('');
    setInvalid(false);
    if (value.current.length !== 4) return;
    setBusy(true);
    try {
      if (await check(value.current)) return;
      if (live.current) setError('Incorrect PIN');
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : 'Could not verify PIN. Try again.');
    }
    if (!live.current) return;
    value.current = '';
    setDigits('');
    setBusy(false);
    setInvalid(true);
    onyxHaptics.impact();
    clearTimeout(flash.current);
    flash.current = setTimeout(() => setInvalid(false), 500);
    if (!reduced) {
      shake.setValue(8);
      Animated.spring(shake, { ...nativeMotion, toValue: 0, stiffness: 720, damping: 8 }).start();
    }
  }
  return (
    <Modal
      visible
      transparent
      animationType="none"
      onRequestClose={() => {
        if (!busy) cancel();
      }}
    >
      <ScrollView style={styles.scrim} contentContainerStyle={styles.center} keyboardShouldPersistTaps="handled">
        <Animated.View
          accessibilityViewIsModal
          style={[styles.panel, invalid && { borderColor: '#DE627F' }, { transform: [{ translateX: shake }] }]}
        >
          <Portrait id={profile.avatarId} size={56} />
          <Text style={styles.title}>{profile.name}</Text>
          <Text style={s.label}>Enter your PIN</Text>
          <View style={styles.dots} accessible accessibilityLabel={digits.length + ' of 4 digits entered'}>
            {[0, 1, 2, 3].map(i => (
              <Dot key={i} filled={i < digits.length} reduced={reduced} />
            ))}
          </View>
          {!!error && (
            <Text accessibilityLiveRegion="polite" style={s.error}>
              {error}
            </Text>
          )}
          <View style={styles.keys}>
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Cancel', '0', 'Backspace'].map(key => (
              <Pressable
                key={key}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={key}
                focusable={!busy}
                hasTVPreferredFocus={key === '1' && Platform.isTV}
                onFocus={() => setFocus(key)}
                onBlur={() => setFocus('')}
                onPress={() => void input(key)}
                style={({ pressed }) => [styles.key, focus === key && s.focus, pressed && { opacity: 0.65 }]}
              >
                {key === 'Backspace' ? (
                  <Icon name="backspace" size={20} color="#FFF" />
                ) : (
                  <Text style={[styles.number, key === 'Cancel' && { fontSize: 13 }]}>{key}</Text>
                )}
              </Pressable>
            ))}
          </View>
        </Animated.View>
      </ScrollView>
    </Modal>
  );
}
const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(3,3,7,.8)' },
  center: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 16 },
  panel: {
    width: '100%',
    maxWidth: 310,
    padding: 18,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 24,
    backgroundColor: '#15151D',
    alignItems: 'center',
    gap: 7,
  },
  title: { color: '#FFF', fontSize: 19, fontFamily: theme.bold },
  dots: { flexDirection: 'row', gap: 12, paddingVertical: 9 },
  dot: {
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#8C818E',
    backgroundColor: '#292831',
  },
  filled: { backgroundColor: '#F6D6DE', borderColor: '#F29BAE' },
  keys: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  key: {
    width: '30%',
    minHeight: 42,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: '#22212C',
  },
  number: { color: '#FFF', fontFamily: theme.bold, fontVariant: ['tabular-nums'], fontSize: 19 },
});
