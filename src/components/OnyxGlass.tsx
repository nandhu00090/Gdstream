import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View, type PressableProps} from 'react-native';

export const nativeMotion = {useNativeDriver: true, isInteraction: false};
export const glassGradient = 'linear-gradient(165deg, rgba(20,22,30,0.94), rgba(12,13,19,0.94))';
export type CatalogButton = React.ComponentType<any>;

// The catalog focus manager supplies the ref, enabled state and focus callbacks.
export function GlassPressable({innerRef, style, children, onPress, onLongPress, onFocus, onBlur,
  onPressIn, onPressOut, nativeID, disabled, accessible, focusable, accessibilityLabel, accessibilityHint,
  accessibilityRole, accessibilityState, accessibilityActions, onAccessibilityAction, testID}: PressableProps & {innerRef?: React.Ref<React.ComponentRef<typeof View>>}) {
  return <Pressable android_disableSound ref={innerRef} {...{style, children, onPress, onLongPress, onFocus, onBlur, onPressIn, onPressOut,
    nativeID, disabled, accessible, focusable, accessibilityLabel, accessibilityHint, accessibilityRole, accessibilityState, accessibilityActions, onAccessibilityAction, testID}}/>;
}

export function useReducedMotion() {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    let pending = true;
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', value => { pending = false; setReduced(value); });
    AccessibilityInfo.isReduceMotionEnabled().then(value => { if (pending) setReduced(value); }).catch(() => {});
    return () => { pending = false; sub.remove(); };
  }, []);
  return reduced;
}

export function useGlassFeedback(reduced: boolean) {
  const scale = useRef(new Animated.Value(1)).current;
  const crystals = useRef(new Animated.Value(0)).current;
  const bumping = useRef(false);
  useEffect(() => {
    bumping.current = false;
    scale.setValue(1);
    crystals.setValue(0);
    return () => { scale.stopAnimation(); crystals.stopAnimation(); };
  }, [reduced, scale, crystals]);
  const spring = useCallback((toValue: number) => {
    return Animated.spring(scale, {...nativeMotion, stiffness: 300, damping: 20, mass: 0.7, toValue});
  }, [scale]);
  const celebrate = useCallback(() => {
    if (reduced) return;
    crystals.setValue(0);
    Animated.timing(crystals, {...nativeMotion, toValue: 1, duration: 590, easing: Easing.out(Easing.quad)}).start();
    scale.setValue(0.94);
    bumping.current = true;
    Animated.sequence([spring(1.06), spring(1)]).start(() => { bumping.current = false; });
  }, [reduced, crystals, scale, spring]);
  return {scale, crystals, celebrate, press: () => { bumping.current = false; if (!reduced) spring(0.96).start(); },
    release: () => { if (!reduced && !bumping.current) spring(1).start(); }};
}

export function GlassFinish({active, gradient, reduced}: {active: boolean; gradient: string; reduced: boolean}) {
  const opacity = useRef(new Animated.Value(active ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) { opacity.setValue(active ? 1 : 0); return; }
    const fade = Animated.timing(opacity, {...nativeMotion, toValue: active ? 1 : 0, duration: 180});
    fade.start();
    return () => fade.stop();
  }, [active, reduced, opacity]);
  return <>
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {borderRadius: 17, opacity, backgroundImage: gradient}]}/>
    <View pointerEvents="none" style={glass.glint}/>
  </>;
}

const shards = [{x: -22, y: -19, size: 4}, {x: -9, y: -30, size: 5}, {x: 10, y: -26, size: 4}, {x: 23, y: -17, size: 3}];
export function CrystalSparkles({phase}: {phase: Animated.Value}) {
  return <View pointerEvents="none" style={glass.shards}>
    {shards.map(({x, y, size}, i) => <Animated.View key={i} style={{position: 'absolute', width: size, height: size,
      borderRadius: 1, backgroundColor: i % 2 ? '#FFFFFF' : '#E8CBDD',
      opacity: phase.interpolate({inputRange: [0, 0.14, 0.55, 1], outputRange: [0, 1, 0.9, 0]}),
      transform: [{translateX: phase.interpolate({inputRange: [0, 1], outputRange: [x / 3, x]})},
        {translateY: phase.interpolate({inputRange: [0, 1], outputRange: [5, y]})}, {rotate: '45deg'}]}}/>)}
  </View>;
}

export const glass = StyleSheet.create({
  slot: {flex: 1, minWidth: 0},
  tile: {flexGrow: 1, minHeight: 55, alignItems: 'center', justifyContent: 'center', gap: 3,
    backgroundColor: '#12131A', backgroundImage: glassGradient, borderRadius: 18,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderTopColor: 'rgba(255,255,255,0.22)'},
  glint: {position: 'absolute', top: 1, left: '24%', right: '24%', height: 1, backgroundColor: '#FFFFFF18'},
  focus: {outlineWidth: 2, outlineColor: '#FFFFFF', outlineOffset: 1},
  label: {fontFamily: 'PlusJakartaSans-SemiBold', color: '#F1EFF4', fontSize: 12},
  shards: {position: 'absolute', left: '50%', top: 3, alignItems: 'center'},
});
