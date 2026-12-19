import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, PanResponder, Platform, Pressable, StyleSheet, View} from 'react-native';
import Icon from 'react-native-vector-icons/Feather';
import {clamp, miniDestination, watchBounds, type WatchWindow, type WatchMode} from '../../watchPresentation';
import type {PlayerValue} from '../player/playerValue';

const settle = {stiffness: 390, damping: 37, mass: 1, overshootClamping: true, useNativeDriver: true};

// The live HDR surface keeps its portrait layout. The picture and hit targets
// share the same position and size values, including while switching sizes.
export function useFloatingPlayer(mode: WatchMode, session: object | null, reduced: boolean, window: WatchWindow) {
  const {width, height, top, bottom, navigation, header, left, right} = window;
  const [large, setLarge] = useState(false);
  const bounds = useMemo(() => watchBounds({width, height, top, bottom, navigation, header, left, right}, large),
    [width, height, top, bottom, navigation, header, left, right, large]);
  const [phase] = useState(() => new Animated.Value(0));
  const [x] = useState(() => new Animated.Value(bounds.maxX));
  const [y] = useState(() => new Animated.Value(bounds.maxY));
  const [size] = useState(() => new Animated.Value(bounds.picture));
  const position = useRef({left: false, y: bounds.maxY});
  const moving = useRef(false);
  const previousSize = useRef(large);
  const topTravel = bounds.maxY - top;
  const shrink = 1 - bounds.picture / width;
  const nativeDrag = useMemo(() => Animated.event([{nativeEvent: {progress: phase}}], {useNativeDriver: true}), [phase]);

  const animate = useCallback((to: number, done?: () => void) => {
    phase.stopAnimation();
    if (reduced) { phase.setValue(to); done?.(); return; }
    Animated.spring(phase, {...settle, toValue: to}).start(({finished}) => { if (finished) done?.(); });
  }, [phase, reduced]);

  useLayoutEffect(() => {
    position.current = {left: false, y: Infinity};
    setLarge(false);
    return () => { phase.stopAnimation(); x.stopAnimation(); y.stopAnimation(); size.stopAnimation(); };
  }, [session, phase, x, y, size]);

  useLayoutEffect(() => {
    const resize = previousSize.current !== large;
    previousSize.current = large;
    const targetX = position.current.left ? bounds.minX : bounds.maxX;
    const targetY = clamp(position.current.y, bounds.minY, bounds.maxY);
    position.current.y = targetY;
    if (resize && !reduced && mode === 'mini') {
      // Identical non-overshooting curves keep both edges in bounds throughout.
      const config = {duration: 210, easing: Easing.out(Easing.cubic), useNativeDriver: true};
      Animated.parallel([Animated.timing(size, {...config, toValue: bounds.picture}),
        Animated.timing(x, {...config, toValue: targetX}), Animated.timing(y, {...config, toValue: targetY})]).start();
    } else {
      size.setValue(bounds.picture);
      x.setValue(targetX);
      y.setValue(targetY);
    }
  }, [bounds, large, reduced, session, x, y, size]);

  useLayoutEffect(() => {
    moving.current = false;
    if (mode === 'portrait' && session) {
      // Reverse from the actual side and height. Once fully expanded, the
      // next downward pull always has the full distance to the safe bottom.
      animate(0, () => { position.current.y = bounds.maxY; y.setValue(bounds.maxY); });
    } else phase.setValue(mode === 'mini' ? 1 : 0);
  }, [mode, session, phase, animate, bounds.maxY, y]);

  const collapse = (finish: () => void, immediate: boolean) => {
    if (moving.current && !immediate) return;
    moving.current = true;
    if (immediate) { phase.setValue(1); finish(); }
    else animate(1, finish);
  };
  const drag = (progress: number) => {
    if (Platform.OS !== 'android' && !moving.current && !reduced) phase.setValue(progress);
  };
  const cancel = () => { if (!moving.current) animate(0); };

  const visual = useMemo(() => {
    const half = Animated.multiply(size, 0.5);
    const centerX = Animated.add(x, half);
    const centerY = Animated.add(y, Animated.multiply(half, 9 / 16));
    const scale = Animated.add(1, Animated.multiply(phase, Animated.subtract(Animated.divide(size, width), 1)));
    const transform = [
      {translateX: Animated.multiply(phase, Animated.subtract(centerX, width / 2))},
      {translateY: Animated.multiply(phase, Animated.subtract(centerY, top + bounds.height / 2))},
      {scale},
    ];
    const cardTransform = [
      {translateX: Animated.subtract(centerX, bounds.picture / 2)},
      {translateY: Animated.subtract(centerY, bounds.miniHeight / 2)},
      {scale: Animated.divide(size, bounds.picture)},
    ];
    // Fade only the part dragged beyond the right edge. During resize the
    // right edge stays stationary even though both x and size change.
    const fade = Animated.add(x, size).interpolate({
      inputRange: [bounds.maxX + bounds.picture, width + bounds.picture], outputRange: [1, 0], extrapolate: 'clamp',
    });
    const opacity = Animated.subtract(1, phase);
    const radius = Animated.divide(Animated.multiply(phase, 12), scale);
    return {transform, cardTransform, opacity, radius, fade};
  }, [phase, bounds, width, top, x, y, size]);

  return {...visual, bounds, drag, cancel, collapse, x, y, size, position, width, reduced, large, setLarge,
    nativeDrag, topTravel, shrink};
}

function MiniProgress({clock, duration}: {clock: PlayerValue<number>; duration: number}) {
  const time = React.useSyncExternalStore(clock.subscribe, clock.snapshot);
  const fraction = duration > 0 ? clamp(time / duration, 0, 1) : 0;
  return <View pointerEvents="none" style={styles.track}>
    <View testID="mini-progress" style={{width: `${fraction * 100}%`, height: 2, backgroundColor: '#E11D48'}}/>
  </View>;
}

export function FloatingControls({motion, clock, duration, close, expand, Button}: {
  motion: ReturnType<typeof useFloatingPlayer>; clock: PlayerValue<number>; duration: number;
  close: () => void; expand: () => void; Button: React.ComponentType<any>;
}) {
  const {x, y, size, position, bounds, width, reduced, large, setLarge} = motion;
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
    let startX = 0, startY = 0;
    const land = (dx: number, dy: number, vx: number) => {
      const target = miniDestination(bounds, startX + dx, startY + dy, dx, vx);
      if (target.dismiss) {
        const finish = dismiss.current;
        if (reduced) return finish();
        Animated.timing(x, {toValue: width, duration: 160, useNativeDriver: true,
          easing: Easing.out(Easing.cubic)}).start(({finished}) => { if (finished) finish(); });
        return;
      }
      position.current = target;
      y.setValue(target.y);
      const toValue = target.left ? bounds.minX : bounds.maxX;
      if (reduced) x.setValue(toValue);
      else Animated.spring(x, {...settle, toValue}).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => g.numberActiveTouches === 1 && (Math.abs(g.dx) > 8 || Math.abs(g.dy) > 8),
      onPanResponderGrant: () => {
        startX = position.current.left ? bounds.minX : bounds.maxX;
        startY = position.current.y;
        x.stopAnimation(value => { startX = value; });
        // Finish an interrupted resize at its safe target before dragging.
        y.setValue(startY);
        size.setValue(bounds.picture);
        setVisible(false);
      },
      onPanResponderMove: (_, g) => {
        x.setValue(clamp(startX + g.dx, bounds.minX, width));
        y.setValue(clamp(startY + g.dy, bounds.minY, bounds.maxY));
      },
      onPanResponderRelease: (_, g) => land(g.dx, g.dy, g.vx),
      onPanResponderTerminate: () => land(0, 0, 0),
    });
  }, [bounds, position, width, reduced, x, y, size]);
  const control = (id: string, label: string, icon: string, press: () => void) =>
    <Button catalog touchScaleOnly focusId={id} accessibilityRole="button" accessibilityLabel={label}
      style={styles.button} onPress={press}><Icon name={icon} size={20} color="#FFFFFF"/></Button>;
  return <Animated.View testID="miniplayer" {...pan.panHandlers} style={[styles.card,
    {width: bounds.picture, transform: motion.cardTransform, opacity: motion.fade}]}>
    <Pressable testID="mini-toggle" accessibilityLabel="Miniplayer controls" accessibilityRole="button"
      accessibilityState={{expanded: visible}} style={StyleSheet.absoluteFill}
      onPress={() => visible ? setVisible(false) : reveal()}/>
    {visible && <View pointerEvents="box-none" style={styles.overlay}>
      {control('mini_resize', large ? 'Shrink player' : 'Enlarge player', large ? 'minimize-2' : 'maximize-2',
        () => { reveal(); setLarge(!large); })}
      {control('mini_expand', 'Expand player', 'maximize', expand)}
      {control('mini_close', 'Close player', 'x', close)}
    </View>}
    <MiniProgress clock={clock} duration={duration}/>
  </Animated.View>;
}

const styles = StyleSheet.create({
  card: {position: 'absolute', top: 0, left: 0, aspectRatio: 16 / 9, borderRadius: 12, overflow: 'hidden', zIndex: 121, elevation: 9},
  overlay: {...StyleSheet.absoluteFill, backgroundColor: 'rgba(7,8,12,0.34)', flexDirection: 'row', justifyContent: 'space-between', padding: 2},
  button: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: 'rgba(7,8,12,0.34)'},
  track: {position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(255,255,255,0.3)'},
});
