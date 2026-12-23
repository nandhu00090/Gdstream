import React, {createContext, useContext, useEffect, useMemo, useState} from 'react';
import {Animated, Easing, Platform, StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';
import {useReducedMotion} from './OnyxGlass';

function shimmerClock() {
  const phase = new Animated.Value(0);
  let users = 0;
  let loop: Animated.CompositeAnimation;
  return {phase, subscribe() {
    if (++users === 1) {
      phase.setValue(0);
      loop = Animated.loop(Animated.timing(phase, {toValue: 1, duration: 1600,
        easing: Easing.linear, isInteraction: false, useNativeDriver: true}));
      loop.start();
    }
    return () => { if (--users === 0) loop.stop(); };
  }};
}

const sharedClock = shimmerClock();
const still = new Animated.Value(0);

export function useShimmerClock(active: boolean) {
  useEffect(() => active ? sharedClock.subscribe() : undefined, [active]);
  return active ? sharedClock.phase : still;
}

const Motion = createContext<ReturnType<typeof shimmerClock> | null>(null);
export const useCatalogMotion = () => useContext(Motion) !== null;

export function CatalogArtMotion({active, children}: React.PropsWithChildren<{active: boolean}>) {
  const reduced = useReducedMotion();

  return <Motion.Provider value={active && !reduced && !Platform.isTV ? sharedClock : null}>{children}</Motion.Provider>;
}

export const ObsidianShimmer = React.memo(function ObsidianShimmer({hero = false, sweep = true}: {hero?: boolean; sweep?: boolean}) {
  const clock = useContext(Motion);
  const [width, setWidth] = useState(0);
  const travel = useMemo(() => clock && width > 0 && sweep ? clock.phase.interpolate({
    inputRange: [0, 1], outputRange: [-width, width],
  }) : null, [clock, width, sweep]);
  useEffect(() => { if (travel) return clock?.subscribe(); }, [travel, clock]);
  const breath = useMemo(() => travel && clock ? clock.phase.interpolate({
    inputRange: [0, .5, 1], outputRange: [.62, 1, .62],
  }) : 1, [clock, travel]);
  return <View testID="obsidian-shimmer" pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants"
    onLayout={clock && sweep ? e => setWidth(e.nativeEvent.layout.width) : undefined} style={s.surface}>
    {travel && <Animated.View testID="obsidian-sweep" style={[s.sheen, {opacity: breath, transform: [{translateX: travel}]}]}/>}
    {hero && <View style={s.copy}><View style={s.title}/><View style={s.pill}/></View>}
  </View>;
});

// Clip the shared native sweep to each reserved slot, including round portraits.
export function ShimmerBlock({style, testID}: {style: StyleProp<ViewStyle>; testID?: string}) {
  return <View testID={testID} style={[s.block, style]} pointerEvents="none" importantForAccessibility="no-hide-descendants">
    <ObsidianShimmer/>
  </View>;
}

const s = StyleSheet.create({
  block: {overflow: 'hidden', borderRadius: 8},
  surface: {...StyleSheet.absoluteFill, overflow: 'hidden', backgroundColor: '#0D1018',
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.05)'},
  sheen: {...StyleSheet.absoluteFill, backgroundImage: 'linear-gradient(105deg, transparent 18%, rgba(255,255,255,0.075) 50%, transparent 82%)'},
  copy: {position: 'absolute', left: 16, right: 16, bottom: 12, gap: 8},
  title: {width: '37%', height: 13, borderRadius: 7, backgroundColor: '#202330'},
  pill: {width: 56, height: 8, borderRadius: 4, backgroundColor: '#191C27'},
});
