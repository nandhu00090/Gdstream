import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Animated, AppState, DeviceEventEmitter, Easing, Platform, StyleSheet, View,
  requireNativeComponent, type ViewProps, type GestureResponderEvent, type GestureResponderHandlers} from 'react-native';

type Point = {x: number; y: number};
type Aura = Point & {phase: 'charging' | 'cancelled' | 'pulse'};
const HOLD = 500, AURA_DELAY = 140, SLOP = 12;

function TouchAura({aura, done}: {aura: Aura; done: (aura: Aura) => void}) {
  const scale = useRef(new Animated.Value(1)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const charging = aura.phase === 'charging';
    const pulse = aura.phase === 'pulse';
    if (charging || pulse) {
      scale.setValue(charging ? 1.12 : 0.66);
      opacity.setValue(charging ? 0 : 0.95);
    }
    const motion = Animated.parallel([
      Animated.timing(opacity, {toValue: charging ? 0.92 : 0, duration: charging ? 110 : pulse ? 340 : 115,
        useNativeDriver: true, isInteraction: false}),
      Animated.timing(scale, {toValue: charging ? 0.66 : pulse ? 1.9 : 1.04, duration: charging ? HOLD - AURA_DELAY : pulse ? 340 : 115,
        easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false}),
    ]);
    motion.start(({finished}) => { if (finished && !charging) done(aura); });
    return () => motion.stop();
  }, [aura, done, opacity, scale]);
  return <Animated.View testID={'lock-aura-' + aura.phase} pointerEvents="none" accessible={false}
    style={[s.aura, {left: aura.x - 32, top: aura.y - 32, opacity, transform: [{scale}]}]}>
    <View style={s.innerRing} />
  </Animated.View>;
}

type NativeDrag = {topTravel: number; shrink: number; nativeDrag: ReturnType<typeof Animated.event>};
// A direct native event updates the Animated graph on the Android UI thread.
// JS still owns tap/hold arbitration and commits navigation only on release.
const TouchPlane = Platform.OS === 'android' ? Animated.createAnimatedComponent(
  requireNativeComponent<ViewProps & {topTravel?: number; shrink?: number; onWatchDrag?: NativeDrag['nativeDrag']}>('OnyxPortraitDrag')
) : View;

type Props = {
  nativeDrag?: NativeDrag;
  enabled: boolean; locked: boolean; controlsVisible: boolean; viewport: {width: number; height: number};
  panHandlers: GestureResponderHandlers; onLock: () => void; onTap: (forward: boolean) => void;
  showControls: () => void; selectOrb: (down: boolean) => void;
};

export function LockGestureSurface(props: Props) {
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; });
  const contact = useRef<Point | null>(null);
  const reveal = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const commit = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const remote = useRef<'display' | 'orb' | 'control' | null>(null);
  const [aura, setAura] = useState<Aura | null>(null);
  const done = useCallback((finished: Aura) => setAura(current => current === finished ? null : current), []);
  const clear = useCallback(() => {
    clearTimeout(reveal.current);
    clearTimeout(commit.current);
    contact.current = null;
  }, []);
  const cancel = useCallback(() => {
    clear();
    setAura(current => current?.phase === 'charging' ? {...current, phase: 'cancelled'} : current);
  }, [clear]);
  const begin = useCallback((point: Point) => {
    if (!latest.current.enabled) return;
    clear();
    contact.current = point;
    reveal.current = setTimeout(() => setAura({...point, phase: 'charging'}), AURA_DELAY);
    commit.current = setTimeout(() => {
      clear();
      if (!latest.current.enabled) return;
      setAura({...point, phase: 'pulse'});
      latest.current.onLock();
    }, HOLD);
  }, [clear]);

  useLayoutEffect(() => {
    if (!props.enabled || (remote.current === 'display' && props.controlsVisible)) cancel();
  }, [props.enabled, props.controlsVisible, cancel]);
  useEffect(() => {
    const interrupt = () => { remote.current = null; cancel(); };
    const app = AppState.addEventListener('change', state => { if (state !== 'active') interrupt(); });
    const blur = Platform.OS === 'android' ? AppState.addEventListener('blur', interrupt) : undefined;
    // The native shortcut bridge only emits key-down. Pair RN Select events so the key
    // that completes a hold cannot activate the newly focused orb on its release.
    const keys = Platform.isTV ? DeviceEventEmitter.addListener('onHWKeyEvent', ({eventType, eventKeyAction}) => {
      if (eventType !== 'select') return;
      const {enabled, locked, controlsVisible, viewport, selectOrb, showControls} = latest.current;
      if (eventKeyAction === 0 && !remote.current) {
        remote.current = locked ? 'orb' : enabled && !controlsVisible ? 'display' : 'control';
        if (remote.current === 'orb') selectOrb(true);
        if (remote.current === 'display') begin({x: viewport.width / 2, y: viewport.height / 2});
      } else if (eventKeyAction === 1) {
        const owner = remote.current;
        remote.current = null;
        if (owner === 'orb' && locked) selectOrb(false);
        if (owner === 'display' && contact.current) {
          cancel();
          if (enabled) showControls();
        }
      }
    }) : undefined;
    return () => { clear(); app.remove(); blur?.remove(); keys?.remove(); };
  }, [begin, cancel, clear]);

  const moved = (event: GestureResponderEvent) => {
    const start = contact.current;
    if (!start) return;
    const {touches, locationX, locationY} = event.nativeEvent;
    if (touches.length !== 1 || Math.hypot(locationX - start.x, locationY - start.y) > SLOP) cancel();
  };
  return <View style={StyleSheet.absoluteFill} pointerEvents="box-none" {...props.panHandlers}>
    {Platform.isTV && props.enabled && !props.controlsVisible && <View focusable hasTVPreferredFocus
      accessibilityLabel="Video display" style={StyleSheet.absoluteFill} />}
    {!Platform.isTV && <TouchPlane {...(Platform.OS === 'android' ? {topTravel: props.nativeDrag?.topTravel ?? 0,
      shrink: props.nativeDrag?.shrink ?? 0, onWatchDrag: props.nativeDrag?.nativeDrag} : {})}
      testID="player-gesture-surface" accessible={false} style={StyleSheet.absoluteFill}
      onStartShouldSetResponder={() => latest.current.enabled}
      onResponderGrant={event => {
        const {touches, locationX, locationY} = event.nativeEvent;
        if (touches.length === 1) begin({x: locationX, y: locationY});
      }}
      onResponderStart={moved} onResponderMove={moved} onResponderTerminationRequest={() => true}
      onResponderTerminate={cancel} onTouchCancel={cancel}
      onResponderRelease={event => {
        const start = contact.current;
        cancel();
        const {locationX, locationY} = event.nativeEvent;
        if (start && latest.current.enabled && Math.hypot(locationX - start.x, locationY - start.y) <= SLOP) {
          latest.current.onTap(locationX >= latest.current.viewport.width / 2);
        }
      }} />}
    {aura && <TouchAura aura={aura} done={done} />}
  </View>;
}

const s = StyleSheet.create({
  aura: {position: 'absolute', width: 64, height: 64, borderRadius: 32, borderWidth: 1.5,
    borderColor: '#F47B95', backgroundColor: 'rgba(188,33,71,0.13)', padding: 4},
  innerRing: {flex: 1, borderRadius: 28, borderWidth: 1, borderColor: 'rgba(253,154,172,0.43)'},
});
