import React, {forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState} from 'react';
import {Animated, Easing, Platform, Pressable, StyleSheet, Vibration, View} from 'react-native';

type Phase = 'idle' | 'snapping' | 'awake' | 'hidden' | 'opening';
export type PlayerLockHandle = {wake: () => void; select: (down: boolean) => void};
type Props = {locked: boolean; height: number; insets: {top: number; right: number; bottom: number}; onUnlock: () => void};
const SIZE = 46;

export function pulseLockHaptic() {
  try { Vibration.vibrate(15); } catch {}
}

export const PlayerLock = forwardRef<PlayerLockHandle, Props>(function PlayerLock({locked, height, insets, onUnlock}, ref) {
  const [phase, setPhase] = useState<Phase>('idle');
  const current = useRef<Phase>('idle');
  const [focused, setFocused] = useState(false);
  const selectStartedOnOrb = useRef(false);
  const wakeTouch = useRef<{x: number; y: number} | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const slide = useRef(new Animated.Value(0)).current;
  const shackle = useRef(new Animated.Value(0)).current;
  const breath = useRef(new Animated.Value(0)).current;
  const exit = useRef(new Animated.Value(0)).current;
  const change = useCallback((next: Phase) => { current.current = next; setPhase(next); }, []);
  const hideAfter = useCallback((ms: number) => {
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => change('hidden'), ms);
  }, [change]);

  const wake = useCallback(() => {
    if (!locked || current.current === 'opening') return;
    change('awake');
    hideAfter(2500);
  }, [change, hideAfter, locked]);
  const unlock = useCallback(() => {
    if (!locked || current.current !== 'awake') return;
    clearTimeout(idleTimer.current);
    change('opening');
    pulseLockHaptic();
    onUnlock();
  }, [change, locked, onUnlock]);
  useImperativeHandle(ref, () => ({wake, select(down) {
    if (down) {
      selectStartedOnOrb.current = current.current === 'awake';
      wake();
    } else if (selectStartedOnOrb.current) {
      selectStartedOnOrb.current = false;
      unlock();
    }
  }}), [wake, unlock]);

  useLayoutEffect(() => {
    if (locked) {
      slide.setValue(0);
      exit.setValue(0);
      shackle.setValue(0);
      change('snapping');
      hideAfter(1200);
      const snap = Animated.spring(shackle, {toValue: 1, tension: 215, friction: 6, useNativeDriver: true});
      snap.start();
      return () => { clearTimeout(idleTimer.current); snap.stop(); };
    }
    if (current.current !== 'opening') change('idle');
  }, [locked, change, hideAfter, exit, slide, shackle]);

  useEffect(() => {
    if (phase === 'idle') return;
    if (phase === 'opening') {
      const open = Animated.parallel([
        Animated.spring(shackle, {toValue: 0, speed: 28, bounciness: 6, useNativeDriver: true}),
        Animated.timing(exit, {toValue: 1, duration: 285, easing: Easing.inOut(Easing.cubic), useNativeDriver: true}),
      ], {stopTogether: false});
      open.start(({finished}) => { if (finished && current.current === 'opening') change('idle'); });
      return () => open.stop();
    }
    if (phase === 'snapping') return;
    const motion = phase === 'hidden'
      ? Animated.timing(slide, {toValue: 0, duration: 210, easing: Easing.in(Easing.cubic), useNativeDriver: true})
      : Animated.spring(slide, {toValue: 1, speed: 21, bounciness: 5, useNativeDriver: true});
    motion.start();
    return () => motion.stop();
  }, [phase, slide, exit, shackle, change]);

  useEffect(() => {
    if (phase !== 'awake') return;
    breath.setValue(0);
    const glow = Animated.loop(Animated.timing(breath, {toValue: 1, duration: 1320, easing: Easing.linear, useNativeDriver: true, isInteraction: false}));
    glow.start();
    return () => glow.stop();
  }, [breath, phase]);

  if (phase === 'idle' && !locked) return null;
  const awake = locked && phase === 'awake';
  const right = insets.right + 22;
  const top = Math.max(insets.top, Math.min(height - insets.bottom - SIZE,
    insets.top + (height - insets.top - insets.bottom) * 0.5 - SIZE / 2));
  const glyph = <>
    <Animated.View style={[s.shackle, {transform: [
      {translateY: shackle.interpolate({inputRange: [0, 1], outputRange: [-7, 0]})},
      {rotate: shackle.interpolate({inputRange: [0, 1], outputRange: ['-15deg', '0deg']})},
    ]}]} />
    <View style={s.body}><View style={s.keyhole} /><View style={s.keyStem} /></View>
    <Animated.View style={[s.keyPulse, {opacity: shackle.interpolate({
      inputRange: [0, 0.78, 1, 1.15], outputRange: [0, 0, 0.32, 0.92], extrapolate: 'clamp',
    }), transform: [{scale: shackle}]}]} />
  </>;
  const buttonProps = {
    testID: 'lock-orb', nativeID: 'player_unlock', accessible: awake, accessibilityRole: 'button' as const,
    accessibilityLabel: 'Unlock screen', focusable: awake, hasTVPreferredFocus: !!Platform.isTV && awake,
    onFocus: () => setFocused(true), onBlur: () => setFocused(false),
    style: [s.orb, focused && awake && s.focused],
  };
  return <View testID="player-lock-layer" pointerEvents={locked ? 'box-none' : 'none'} style={s.layer}>
    {locked && <Pressable testID="lock-wake" accessible={!awake} accessibilityRole="button"
      accessibilityLabel="Show unlock control" focusable={!!Platform.isTV && !awake}
      hasTVPreferredFocus={!!Platform.isTV && !awake} style={StyleSheet.absoluteFill}
      onTouchStart={({nativeEvent: e}) => { wakeTouch.current = e.touches.length === 1 ? {x: e.pageX, y: e.pageY} : null; }}
      onTouchMove={({nativeEvent: e}) => {
        const start = wakeTouch.current;
        if (start && (e.touches.length !== 1 || Math.hypot(e.pageX - start.x, e.pageY - start.y) > 12)) wakeTouch.current = null;
      }}
      onTouchCancel={() => { wakeTouch.current = null; }}
      onAccessibilityTap={wake} onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'activate') wake(); }}
      accessibilityActions={[{name: 'activate'}]} onPress={() => {
        if (wakeTouch.current) wake();
        wakeTouch.current = null;
      }} />}
    {phase === 'snapping' && <LockConfirmation>{glyph}</LockConfirmation>}
    <Animated.View testID="lock-orb-dock" pointerEvents={awake ? 'auto' : 'none'}
      importantForAccessibility={awake ? 'auto' : 'no-hide-descendants'}
      style={[s.dock, {right, top, opacity: slide.interpolate({inputRange: [0, 0.65, 1], outputRange: [0, 0.88, 1], extrapolate: 'clamp'}),
        transform: [{translateX: slide.interpolate({inputRange: [0, 1], outputRange: [right + SIZE + 12, 0]})}]}]}>
      <Animated.View pointerEvents="none" style={[s.burst, {opacity: exit.interpolate({
        inputRange: [0, 0.18, 1], outputRange: [0, 0.9, 0]}), transform: [{scale: exit.interpolate({
        inputRange: [0, 1], outputRange: [0.88, 1.7]})}]}]} />
      <Animated.View style={{opacity: exit.interpolate({inputRange: [0, 0.55, 1], outputRange: [1, 1, 0]}),
        transform: [{scale: exit.interpolate({inputRange: [0, 0.42, 1], outputRange: [1, 1.15, 0]})}]}}>
        {Platform.isTV
          ? <View {...buttonProps} accessibilityActions={[{name: 'activate'}]}
              onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'activate') unlock(); }}>{glyph}</View>
          : <Pressable {...buttonProps} disabled={!awake} onPressIn={() => clearTimeout(idleTimer.current)}
              onPressOut={() => { if (current.current === 'awake') hideAfter(2500); }}
              onPress={unlock}>{glyph}</Pressable>}
        <Animated.View pointerEvents="none" style={[s.rim, {opacity: breath.interpolate({
          inputRange: [0, 0.5, 1], outputRange: [0.22, 0.74, 0.22]})}]} />
        <Animated.View pointerEvents="none" style={[s.rim, s.silver, {opacity: exit.interpolate({
          inputRange: [0, 0.18, 1], outputRange: [0, 1, 0]})}]} />
      </Animated.View>
    </Animated.View>
  </View>;
});

function LockConfirmation({children}: React.PropsWithChildren) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const motion = Animated.timing(phase, {toValue: 1, duration: 1100, easing: Easing.linear,
      useNativeDriver: true, isInteraction: false});
    motion.start();
    return () => motion.stop();
  }, [phase]);
  return <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" testID="lock-confirmation" style={s.center}>
    <Animated.View style={[s.orb, {opacity: phase.interpolate({inputRange: [0, 0.12, 0.7, 1], outputRange: [0, 1, 1, 0]}),
      transform: [{scale: phase.interpolate({inputRange: [0, 0.14, 0.24, 0.7, 1], outputRange: [0.8, 1.08, 1, 1, 0.95]})}]}]}>
      {children}
    </Animated.View>
  </View>;
}

const s = StyleSheet.create({
  center: {...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center'},
  layer: {...StyleSheet.absoluteFill, zIndex: 180},
  dock: {position: 'absolute', width: SIZE, height: SIZE},
  orb: {width: SIZE, height: SIZE, borderRadius: SIZE / 2, borderWidth: 1, borderColor: 'rgba(232,233,241,0.42)',
    backgroundColor: 'rgba(7,8,12,0.88)', backgroundImage: 'linear-gradient(145deg, rgba(255,255,255,0.10), rgba(255,255,255,0.03) 52%, rgba(169,46,76,0.14))',
    alignItems: 'center', justifyContent: 'center'},
  focused: {borderWidth: 2, borderColor: '#FFFFFF'},
  rim: {...StyleSheet.absoluteFill, borderRadius: SIZE / 2, borderWidth: 1, borderColor: '#B9A1A9'},
  silver: {borderColor: '#FFFFFF', borderWidth: 2},
  burst: {...StyleSheet.absoluteFill, borderRadius: SIZE / 2, borderWidth: 1, borderColor: '#F2F4FF'},
  shackle: {position: 'absolute', top: 10, width: 15, height: 15, borderWidth: 2.5, borderBottomWidth: 0,
    borderTopLeftRadius: 9, borderTopRightRadius: 9, borderColor: '#F4F5FA'},
  body: {position: 'absolute', top: 21, width: 21, height: 15, borderRadius: 4, alignItems: 'center',
    justifyContent: 'center', backgroundColor: '#EBEDF4'},
  keyhole: {width: 5, height: 5, borderRadius: 3, backgroundColor: '#561729'},
  keyStem: {width: 2, height: 4, marginTop: -1, backgroundColor: '#561729'},
  keyPulse: {position: 'absolute', top: 25, width: 8, height: 8, borderRadius: 4, backgroundColor: '#E5426A'},
});
