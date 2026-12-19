import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, PanResponder, Pressable, StyleSheet, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {miniDestination, type watchBounds, type WatchMode} from '../../watchPresentation';
import type {PlayerValue} from '../player/playerValue';

type Bounds = ReturnType<typeof watchBounds>;

// Keep the HDR surface at its portrait layout. Only its compositor transform
// moves, including during the drag and the reverse trip from either corner.
export function useFloatingPlayer(mode: WatchMode, session: object | null, reduced: boolean,
  width: number, height: number, bounds: Bounds) {
  const phase = useRef(new Animated.Value(0)).current;
  const x = useRef(new Animated.Value(0)).current;
  const y = useRef(new Animated.Value(0)).current;
  const left = useRef(false);
  const moving = useRef(false);
  const lastDock = useRef<number | null>(null);
  const distance = height - bounds.dock - bounds.miniHeight / 2 - bounds.below + bounds.height / 2;
  const animate = useCallback((to: number, done?: () => void) => {
    phase.stopAnimation();
    if (reduced) { phase.setValue(to); done?.(); return; }
    Animated.timing(phase, {toValue: to, duration: 245, easing: Easing.out(Easing.cubic),
      useNativeDriver: true}).start(({finished}) => { if (finished) done?.(); });
  }, [phase, reduced]);
  useLayoutEffect(() => {
    left.current = false;
    lastDock.current = null;
    x.setValue(0);
    y.setValue(0);
    return () => { phase.stopAnimation(); x.stopAnimation(); y.stopAnimation(); };
  }, [session, phase, x, y]);
  useLayoutEffect(() => {
    moving.current = false;
    if (mode === 'portrait' && session) animate(0);
    else phase.setValue(mode === 'mini' ? 1 : 0);
  }, [mode, session, phase, animate]);
  useLayoutEffect(() => {
    x.setValue(left.current ? -bounds.travel : 0);
    y.setValue(0);
  }, [bounds.travel, mode, x, y]);
  useLayoutEffect(() => {
    // A different Details page can hide the navigation bar. Start expansion
    // where the floating picture actually was, even if the bar returns.
    const previous = lastDock.current;
    lastDock.current = mode === 'mini' ? distance : null;
    if (mode === 'portrait' && previous !== null && previous !== distance && !reduced) {
      y.setValue(previous - distance);
      Animated.timing(y, {toValue: 0, duration: 245, easing: Easing.out(Easing.cubic),
        useNativeDriver: true}).start();
    }
  }, [mode, distance, reduced, y]);

  const collapse = (finish: () => void, immediate: boolean) => {
    if (moving.current && !immediate) return;
    moving.current = true;
    if (immediate) { phase.setValue(1); finish(); }
    else animate(1, finish);
  };
  const drag = (dy: number) => {
    if (!moving.current && !reduced) phase.setValue(Math.min(1, Math.max(0, dy / Math.max(1, distance))));
  };
  const cancel = () => { if (!moving.current) animate(0); };

  const visual = useMemo(() => {
    const scale = bounds.picture / width;
    const shift = bounds.x + (bounds.picture - width) / 2;
    const transform = [
      {translateX: Animated.multiply(phase, Animated.add(x, shift))},
      {translateY: Animated.add(Animated.multiply(phase, distance), y)},
      {scale: phase.interpolate({inputRange: [0, 1], outputRange: [1, scale]})},
    ];
    const opacity = phase.interpolate({inputRange: [0, 0.75], outputRange: [1, 0], extrapolate: 'clamp'});
    return {transform, opacity, radius: 12 / scale};
  }, [phase, width, bounds.picture, bounds.x, x, y, distance]);

  const snap = useCallback((side: 'left' | 'right') => {
    left.current = side === 'left';
    const target = left.current ? -bounds.travel : 0;
    if (reduced) { x.setValue(target); y.setValue(0); return; }
    const config = {speed: 26, bounciness: 0, useNativeDriver: true};
    Animated.parallel([Animated.spring(x, {...config, toValue: target}),
      Animated.spring(y, {...config, toValue: 0})]).start();
  }, [bounds.travel, reduced, x, y]);
  return {...visual, drag, cancel, collapse, x, y, snap, left};
}

function MiniProgress({clock, duration}: {clock: PlayerValue<number>; duration: number}) {
  const time = React.useSyncExternalStore(clock.subscribe, clock.snapshot);
  const fraction = duration > 0 ? Math.max(0, Math.min(1, time / duration)) : 0;
  return <View pointerEvents="none" style={styles.track}>
    <View testID="mini-progress" style={{width: `${fraction * 100}%`, height: 2, backgroundColor: '#E11D48'}}/>
  </View>;
}

export function FloatingControls({motion, bounds, clock, duration, paused, toggle, close, expand, Button}: {
  motion: ReturnType<typeof useFloatingPlayer>; bounds: Bounds; clock: PlayerValue<number>; duration: number;
  paused: boolean; toggle: () => void; close: () => void; expand: () => void; Button: React.ComponentType<any>;
}) {
  const {x, y, snap, left} = motion;
  const {travel, miniHeight} = bounds;
  const [visible, setVisible] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const reveal = () => {
    clearTimeout(timer.current);
    setVisible(true);
    timer.current = setTimeout(() => setVisible(false), 2800);
  };
  const dismiss = useRef(close);
  useLayoutEffect(() => { dismiss.current = close; }, [close]);
  const pan = useMemo(() => {
    let start = 0;
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => g.numberActiveTouches === 1 && (Math.abs(g.dx) > 8 || g.dy > 8),
      onPanResponderGrant: () => {
        start = left.current ? -travel : 0;
        x.stopAnimation(value => { start = value; });
        y.stopAnimation();
        setVisible(false);
      },
      onPanResponderMove: (_, g) => {
        x.setValue(Math.max(-travel, Math.min(0, start + g.dx)));
        y.setValue(Math.max(0, g.dy));
      },
      onPanResponderRelease: (_, g) => {
        const target = miniDestination(start + g.dx, g.dy, g.vx, g.vy, travel, miniHeight);
        if (target === 'dismiss') dismiss.current();
        else snap(target);
      },
      onPanResponderTerminate: () => snap(left.current ? 'left' : 'right'),
    });
  }, [left, travel, miniHeight, x, y, snap]);
  const control = (id: string, label: string, icon: string, press: () => void) =>
    <Button catalog touchScaleOnly focusId={id} accessibilityRole="button" accessibilityLabel={label}
      style={styles.button} onPress={press}><Icon name={icon} size={22} color="#FFFFFF"/></Button>;
  return <Animated.View testID="miniplayer" {...pan.panHandlers} style={[styles.card,
    {left: bounds.x, bottom: bounds.dock, width: bounds.picture, transform: [{translateX: x}, {translateY: y}]}]}>
    <Pressable testID="mini-toggle" accessibilityLabel="Miniplayer controls" accessibilityRole="button"
      accessibilityState={{expanded: visible}} style={StyleSheet.absoluteFill}
      onPress={() => visible ? setVisible(false) : reveal()}/>
    {visible && <View pointerEvents="box-none" style={styles.overlay}>
      <View style={styles.expand}>{control('mini_expand', 'Expand player', 'fullscreen', expand)}</View>
      {control('mini_pause', paused ? 'Play' : 'Pause', paused ? 'play-arrow' : 'pause', () => { reveal(); toggle(); })}
      <View style={styles.close}>{control('mini_close', 'Close player', 'close', close)}</View>
    </View>}
    <MiniProgress clock={clock} duration={duration}/>
  </Animated.View>;
}

const styles = StyleSheet.create({
  card: {position: 'absolute', aspectRatio: 16 / 9, borderRadius: 12, overflow: 'hidden', zIndex: 121, elevation: 9},
  overlay: {...StyleSheet.absoluteFill, backgroundColor: 'rgba(7,8,12,0.36)', alignItems: 'center', justifyContent: 'center'},
  button: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: 'rgba(7,8,12,0.48)'},
  expand: {position: 'absolute', top: 2, left: 2},
  close: {position: 'absolute', top: 2, right: 2},
  track: {position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(255,255,255,0.3)'},
});
