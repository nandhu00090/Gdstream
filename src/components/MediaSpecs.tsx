import {useCatalogWindow} from './CatalogWindow';
import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Animated, Easing, LayoutAnimation, Platform, StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import {ChoiceModal} from './ChoiceModal';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {MetallicSweep, useIsAppActive} from '../../LoadingAnimations';

const coldReveal = {tileStep: 60, duration: 220, trackStep: 35};
const cachedReveal = {tileStep: 30, duration: 155, trackStep: 25};
type Cadence = typeof coldReveal;
type Status = 'lookup' | 'scanning' | 'ready' | 'unavailable';

export function SpecReveal({tile = false, delayMs, durationMs = 180, style, children}: React.PropsWithChildren<{
  tile?: boolean; delayMs: number; durationMs?: number; style?: StyleProp<ViewStyle>;
}>) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const motion = Animated.timing(phase, {toValue: 1, delay: delayMs, duration: durationMs,
      easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false});
    motion.start();
    return () => motion.stop();
  }, [phase, delayMs, durationMs]);
  const translateY = phase.interpolate({inputRange: [0, 1], outputRange: [tile ? 12 : 8, 0]});
  const transform = tile ? [{translateY}, {scale: phase.interpolate({inputRange: [0, 1], outputRange: [0.96, 1]})}] : [{translateY}];
  return <Animated.View style={[tile && specStyles.tile, style, {opacity: phase, transform}]}>
    {tile && <View pointerEvents="none" style={styles.rim} />}
    {children}
  </Animated.View>;
}

function ScanBadge({visible, pulse}: {visible: boolean; pulse: Animated.AnimatedInterpolation<number>}) {
  const [mounted, setMounted] = useState(visible);
  const opacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  useEffect(() => {
    if (visible) setMounted(true);
    const fade = Animated.timing(opacity, {toValue: visible ? 1 : 0, duration: 160, useNativeDriver: true, isInteraction: false});
    fade.start(({finished}) => { if (finished && !visible) setMounted(false); });
    return () => fade.stop();
  }, [visible, opacity]);
  if (!visible && !mounted) return null;
  return <Animated.View accessibilityLiveRegion="polite" importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
    style={[styles.badge, {opacity}]}>
    <Animated.View style={[styles.dot, {opacity: pulse}]} />
    <Text style={styles.badgeText}>Scanning streams...</Text>
  </Animated.View>;
}

function SpecsSkeleton({instant, pulse}: {instant?: boolean; pulse: Animated.AnimatedInterpolation<number>}) {
  return <Animated.View pointerEvents="none" importantForAccessibility="no-hide-descendants"
    style={[styles.skeleton, {opacity: pulse}]}>
    <View style={specStyles.grid}>
      {(['62%', '52%', '44%', '36%'] as const).map(width => <View key={width} style={[specStyles.tile, styles.placeholderTile]}>
        <View style={styles.labelLine} /><View style={[styles.valueLine, {width}]} />
        <View style={styles.detailLine} />
      </View>)}
    </View>
    <View style={styles.placeholderTracks}>
      {[84, 66, 78].map(width => <View key={width} style={[styles.placeholderPill, {width}]} />)}
    </View>
    {!instant && <MetallicSweep continuous />}
  </Animated.View>;
}

export function MediaSpecsCard({instant, control, closeButton, title, status, filename, children}: {
  instant?: boolean; control: React.ComponentProps<typeof ChoiceModal>['control']; closeButton: React.ReactElement;
  title: string; status: Status; filename: string;
  children: (cadence: Cadence) => React.ReactNode;
}) {
  const {height} = useCatalogWindow();
  // Keep dense track groups off the native slide's critical path.
  const [presented, setPresented] = useState(!!instant);
  const entered = React.useCallback(() => setPresented(true), []);
  const [cadence, setCadence] = useState<Cadence | null>(status === 'ready' ? cachedReveal : null);
  const sawScan = useRef(false);
  const loading = status === 'scanning' || status === 'lookup';
  const pulse = useRef(new Animated.Value(0)).current;
  const active = useIsAppActive();
  useEffect(() => {
    if (!active || !loading || instant) return;
    const loop = Animated.loop(Animated.timing(pulse, {toValue: 1, duration: 2100,
      easing: Easing.linear, useNativeDriver: true, isInteraction: false}));
    loop.start();
    return () => loop.stop();
  }, [active, loading, pulse, instant]);
  // Schedule layout before swapping the placeholder for potentially taller track rows.
  useLayoutEffect(() => {
    if (status === 'scanning') sawScan.current = true;
    if (status === 'ready' && !cadence) {
      if (!instant) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setCadence(sawScan.current ? coldReveal : cachedReveal);
    } else if (status !== 'ready' && cadence) {
      setCadence(null);
    }
  }, [status, cadence, instant]);
  const breath = pulse.interpolate({inputRange: [0, 0.5, 1], outputRange: [0.62, 1, 0.62]});
  // Keep the header stationary when the placeholder gives way to measured rows.
  return <ChoiceModal cardStyle={styles.surface} onLightweightEntry={entered} compactBottom instant={instant} control={control} sheet staticContent
    scrollProps={{style: {flexGrow: 0, maxHeight: Math.min(height * 0.68, 510)}}} dragHeader={<>
    <View style={styles.handle} />
    <View style={styles.header}>
      <Icon name="tune" size={17} color="#BFC2CE" />
      <View style={styles.headerCopy}>
        <Text accessibilityRole="header" style={styles.headerTitle}>{title}</Text>
        <ScanBadge visible={loading} pulse={breath} />
      </View>
      {closeButton}
    </View>
  </>}>
    {status === 'ready' && cadence && presented ? children(cadence) : status !== 'unavailable' &&
      <SpecsSkeleton instant={!presented || instant} pulse={breath} />}
    <View testID="spec-source-file" style={styles.source}>
      <Text style={specStyles.label}>SOURCE FILE</Text>
      <Text style={styles.filename} selectable>{filename}</Text>
    </View>
  </ChoiceModal>;
}

export const specStyles = StyleSheet.create({
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  tile: {flexBasis: '46%', flexGrow: 1, minWidth: 0, minHeight: 92, padding: 12, borderRadius: 13,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', backgroundColor: 'rgba(255,255,255,0.035)'},
  label: {fontSize: 10, fontWeight: '700', letterSpacing: 1.1, color: '#B0B5C3', marginBottom: 6},
  value: {fontSize: 17, fontWeight: '800', color: '#F8FAFC', fontVariant: ['tabular-nums']},
  secondary: {fontSize: 11, fontWeight: '500', lineHeight: 16, color: '#9DA7B8', marginTop: 3},
});
const styles = StyleSheet.create({
  surface: {backgroundColor: '#12141B'},
  source: {marginTop: 14, padding: 11, borderRadius: 10, backgroundColor: '#0D1018',
    borderWidth: 1, borderColor: '#1F2636'},
  filename: {color: '#A3B0C4', fontSize: 11.5, lineHeight: 16, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace'},
  handle: {width: 32, height: 3, borderRadius: 2, alignSelf: 'center', backgroundColor: '#71727B'},
  header: {flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 52},
  headerCopy: {flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7},
  headerTitle: {flexGrow: 1, flexBasis: 148, fontSize: 11, fontWeight: '800', letterSpacing: 1.1, color: '#D0D3DD'},
  badge: {flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, paddingVertical: 4,
    backgroundColor: 'rgba(168,45,68,0.13)', borderColor: 'rgba(220,115,136,0.23)', borderWidth: 1, borderRadius: 14},
  dot: {width: 5, height: 5, borderRadius: 3, backgroundColor: '#F16A81'},
  badgeText: {fontSize: 10, fontWeight: '600', color: '#E7C3CB'},
  rim: {position: 'absolute', left: 12, right: 12, top: 0, height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(227,230,244,0.18)'},
  skeleton: {marginTop: 10, gap: 12, borderRadius: 13, overflow: 'hidden'},
  placeholderTile: {gap: 9, backgroundColor: 'rgba(255,255,255,0.03)', borderColor: 'rgba(255,255,255,0.06)'},
  labelLine: {width: '48%', height: 7, borderRadius: 4, backgroundColor: '#353541'},
  valueLine: {height: 14, borderRadius: 5, backgroundColor: '#454451'},
  detailLine: {width: '58%', height: 6, borderRadius: 3, backgroundColor: '#30313B'},
  placeholderTracks: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  placeholderPill: {height: 23, borderRadius: 12, borderWidth: 1, backgroundColor: 'rgba(255,255,255,0.03)', borderColor: 'rgba(255,255,255,0.06)'},
});
