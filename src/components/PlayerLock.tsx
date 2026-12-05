import React, {forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState} from 'react';
import {Animated, AppState, DeviceEventEmitter, Easing, Platform, Pressable, StyleSheet, Text, Vibration, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';

type Mode = 'confirmation' | 'hidden' | 'prompt' | 'unlocked';
export type PlayerLockHandle = {wake: () => void};
const HOLD_MS = 450;

function useReveal(visible: boolean) {
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const motion = visible
      ? Animated.spring(value, {toValue: 1, speed: 22, bounciness: 4, useNativeDriver: true})
      : Animated.timing(value, {toValue: 0, duration: 150, useNativeDriver: true});
    motion.start();
    return () => motion.stop();
  }, [value, visible]);
  return {opacity: value, transform: [
    {translateY: value.interpolate({inputRange: [0, 1], outputRange: [6, 0]})},
    {scale: value.interpolate({inputRange: [0, 1], outputRange: [0.94, 1]})},
  ]};
}

export const PlayerLock = forwardRef<PlayerLockHandle, {bottomInset: number; onUnlock: () => void}>(
  function PlayerLock({bottomInset, onUnlock}, ref) {
    const [mode, setMode] = useState<Mode>('confirmation');
    const modeRef = useRef<Mode>('confirmation');
    const change = useCallback((next: Mode) => { modeRef.current = next; setMode(next); }, []);
    const [width, setWidth] = useState(200);
    const [focused, setFocused] = useState(false);
    const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const finish = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const keyDown = useRef(false);
    const progress = useRef(new Animated.Value(0)).current;
    const scale = useRef(new Animated.Value(1)).current;
    const confirmation = useReveal(mode === 'confirmation');
    const prompt = useReveal(mode === 'prompt');

    const hideAfter = useCallback((duration: number) => {
      clearTimeout(idle.current);
      idle.current = setTimeout(() => change('hidden'), duration);
    }, [change]);
    const wake = useCallback(() => {
      if (hold.current !== undefined || modeRef.current === 'unlocked') return;
      change('prompt');
      hideAfter(3000);
    }, [change, hideAfter]);
    useImperativeHandle(ref, () => ({wake}), [wake]);

    const cancelHold = useCallback(() => {
      if (hold.current === undefined) return;
      clearTimeout(hold.current);
      hold.current = undefined;
      Animated.spring(progress, {toValue: 0, speed: 28, bounciness: 0, useNativeDriver: true}).start();
      Animated.spring(scale, {toValue: 1, useNativeDriver: true}).start();
      hideAfter(3000);
    }, [hideAfter, progress, scale]);
    const beginHold = useCallback(() => {
      if (modeRef.current !== 'prompt' || hold.current !== undefined) return;
      clearTimeout(idle.current);
      progress.setValue(0);
      Animated.timing(progress, {toValue: 1, duration: HOLD_MS, easing: Easing.linear, useNativeDriver: true}).start();
      Animated.spring(scale, {toValue: 0.96, speed: 28, bounciness: 0, useNativeDriver: true}).start();
      hold.current = setTimeout(() => {
        hold.current = undefined;
        change('unlocked');
        try { Vibration.vibrate(15); } catch {}
        Animated.spring(scale, {toValue: 1.08, speed: 32, useNativeDriver: true}).start();
        finish.current = setTimeout(onUnlock, 150);
      }, HOLD_MS);
    }, [change, onUnlock, progress, scale]);

    useEffect(() => {
      hideAfter(1800);
      const interrupt = () => { keyDown.current = false; cancelHold(); };
      const app = AppState.addEventListener('change', state => { if (state !== 'active') interrupt(); });
      const blur = Platform.OS === 'android' ? AppState.addEventListener('blur', interrupt) : undefined;
      return () => {
        clearTimeout(idle.current);
        clearTimeout(hold.current);
        clearTimeout(finish.current);
        hold.current = undefined;
        progress.stopAnimation();
        scale.stopAnimation();
        app.remove();
        blur?.remove();
      };
    }, [hideAfter, cancelHold, progress, scale]);
    useEffect(() => {
      if (!Platform.isTV) return;
      // The app's remote shortcut event only carries key-down. React Native also reports Select-up.
      const sub = DeviceEventEmitter.addListener('onHWKeyEvent', ({eventType, eventKeyAction}) => {
        if (eventType !== 'select') return;
        if (eventKeyAction === 1) {
          keyDown.current = false;
          cancelHold();
        } else if (eventKeyAction === 0 && !keyDown.current) {
          keyDown.current = true;
          if (modeRef.current === 'prompt') beginHold();
          else wake();
        }
      });
      return () => sub.remove();
    }, [beginHold, cancelHold, wake]);

    const enabled = mode === 'prompt';
    return <View testID="player-lock-layer" style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Pressable testID="lock-wake" style={StyleSheet.absoluteFill} focusable={false}
        accessible={!enabled} accessibilityRole="button" accessibilityLabel="Show unlock control" onPress={wake} />
      <View pointerEvents="box-none" style={[s.dock, {bottom: Math.max(16, bottomInset + 10)}]}>
        <Animated.View pointerEvents="none" accessibilityLiveRegion="polite"
          importantForAccessibility={mode === 'confirmation' ? 'yes' : 'no-hide-descendants'}
          style={[s.confirmation, confirmation]}>
          <Icon name="lock" size={15} color="white" /><Text style={s.label}>Screen Locked</Text>
        </Animated.View>
        <Animated.View pointerEvents={enabled ? 'auto' : 'none'}
          importantForAccessibility={enabled ? 'auto' : 'no-hide-descendants'} style={prompt}>
          <Animated.View style={{transform: [{scale}]}}>
            <Pressable testID="lock-hold" nativeID="player_unlock" disabled={!enabled} focusable={enabled}
              hasTVPreferredFocus={!!Platform.isTV && enabled} accessibilityRole="button" accessibilityLabel="Hold to Unlock"
              onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); cancelHold(); }}
              onPressIn={Platform.isTV ? undefined : beginHold} onPressOut={Platform.isTV ? undefined : cancelHold}
              onTouchCancel={cancelHold} onLayout={e => setWidth(e.nativeEvent.layout.width)}
              style={[s.pill, focused && s.focused]}>
              <Animated.View pointerEvents="none" style={[s.fill, {transform: [{translateX: progress.interpolate({
                inputRange: [0, 1], outputRange: [-width, 0], extrapolate: 'clamp',
              })}]}]} />
              <Animated.View pointerEvents="none" style={[s.glow, {opacity: progress}]} />
              <Icon name={mode === 'unlocked' ? 'lock-open' : 'lock-outline'} size={19} color="white" />
              <Text style={s.label}>{mode === 'unlocked' ? 'Unlocked' : 'Hold to Unlock'}</Text>
            </Pressable>
          </Animated.View>
        </Animated.View>
      </View>
    </View>;
  });

const s = StyleSheet.create({
  dock: {position: 'absolute', left: 0, right: 0, alignItems: 'center', justifyContent: 'center'},
  confirmation: {position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 15,
    paddingVertical: 8, borderRadius: 24, backgroundColor: 'rgba(7,8,12,0.84)', borderColor: 'rgba(255,255,255,0.16)', borderWidth: 1},
  pill: {minWidth: 166, minHeight: 46, overflow: 'hidden', borderRadius: 28, paddingHorizontal: 18, paddingVertical: 8,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, backgroundColor: 'rgba(13,14,20,0.90)',
    borderColor: 'rgba(255,255,255,0.24)', borderWidth: 1},
  fill: {...StyleSheet.absoluteFill, backgroundImage: 'linear-gradient(95deg, #78213B 0%, #A53551 76%, #EDACB9 100%)'},
  glow: {...StyleSheet.absoluteFill, borderRadius: 28, borderWidth: 1, borderColor: 'rgba(255,235,240,0.90)'},
  focused: {borderColor: '#FFFFFF'},
  label: {color: '#FFFFFF', fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 14},
});
