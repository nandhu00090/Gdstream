import React, {useCallback, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, Platform, StyleSheet, Text, View, type LayoutChangeEvent} from 'react-native';
import {initialWindowMetrics, type SafeAreaListenerProps} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {glass, GlassPressable, nativeMotion, useReducedMotion, type CatalogButton} from './OnyxGlass';
import {onyxHaptics} from '../utils/onyxHaptics';

const tabs = [
  {id: 'all', label: 'Home', icon: 'home'},
  {id: 'movies', label: 'Movies', icon: 'movie'},
  {id: 'series', label: 'Series', icon: 'live-tv'},
  {id: 'watchlist', label: 'My List', icon: 'favorite-border'},
];
export const dockHeight = 60;
const orbSize = 48;
const orbGap = 12;
export const dockClearance = dockHeight + orbGap + orbSize + 12;

type Insets = {left: number; right: number; bottom: number};

export function useHomeDockInsets(active: boolean) {
  const [measured, setMeasured] = useState<Insets>(() => initialWindowMetrics?.insets ?? {left: 0, right: 0, bottom: 0});
  const [insets, setInsets] = useState(measured);
  const onChange = useCallback<SafeAreaListenerProps['onChange']>(({frame, insets: next}) => {
    if (frame.width <= 0 || frame.height <= 0) return;
    setMeasured(prev => prev.left === next.left && prev.right === next.right && prev.bottom === next.bottom ? prev : next);
  }, []);
  useLayoutEffect(() => {
    if (!active || insets === measured) return;
    // Android can briefly withdraw a cutout or navigation inset as the window reattaches.
    if (Platform.OS === 'android' && ((insets.bottom > 0 && measured.bottom === 0) ||
      (insets.left > 0 && measured.left === 0) || (insets.right > 0 && measured.right === 0))) {
      const timer = setTimeout(() => setInsets(measured), 150);
      return () => clearTimeout(timer);
    }
    setInsets(measured);
  }, [active, insets, measured]);
  return [insets, onChange] as const;
}

export const LiquidBottomBar = React.memo(function LiquidBottomBar({category, select, insets, Button, filtered, openFilters}: {
  category: string; select: (category: string) => void; insets: Insets; Button: CatalogButton; filtered: boolean; openFilters: () => void;
}) {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const index = tabs.findIndex(tab => tab.id === category);
  const slot = width / tabs.length;
  const glowWidth = Math.min(slot, 110);
  const target = slot * (index + 0.5) - glowWidth / 2;
  const lead = useRef(new Animated.Value(0)).current;
  const trail = useRef(new Animated.Value(0)).current;
  const previous = useRef({width, index});
  const measureTrack = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next > 0) setWidth(next);
  }, []);
  const stretch = useMemo(() => Animated.subtract(lead, trail).interpolate({
    inputRange: [-42, 0, 42], outputRange: [1.12, 1, 1.12], extrapolate: 'clamp',
  }), [lead, trail]);

  useLayoutEffect(() => {
    if (width <= 0 || index < 0) return;
    const changedTab = previous.current.width === width && previous.current.index !== index;
    previous.current = {width, index};
    if (reduced || !changedTab) {
      lead.setValue(target);
      trail.setValue(target);
      return;
    }
    const glide = Animated.parallel([
      Animated.spring(lead, {...nativeMotion, toValue: target, stiffness: 240, damping: 22, mass: 1}),
      Animated.spring(trail, {...nativeMotion, toValue: target, stiffness: 165, damping: 22, mass: 1}),
    ]);
    glide.start();
    return () => glide.stop();
  }, [width, index, target, reduced, lead, trail]);

  return <View testID="home-navigation" pointerEvents="box-none" style={s.anchor}>
    <View testID="dock-scrim" pointerEvents="none" style={s.scrim}/>
    <View testID="dock-orb-row" pointerEvents="box-none" style={[s.orbRow, {paddingRight: insets.right + 16}]}>
      <Button catalog Component={GlassPressable} focusId="dock_filter" accessibilityRole="button" accessibilityLabel="Filter and sort"
        accessibilityHint={filtered ? 'Custom filters or sort active' : undefined}
        focusedStyle={glass.focus} style={s.orb} onPress={() => { onyxHaptics.tick(); openFilters(); }}>
        <Icon name="tune" color="#F5F5FB" size={22}/>
        {filtered && <View pointerEvents="none" testID="filter-active-dot" style={s.indicator}/>}
      </Button>
    </View>
    <View testID="liquid-bottom-bar" style={[s.bar, {paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right}]}>
      <View testID="dock-tabs" style={s.track} onLayout={measureTrack}>
        {width > 0 && index >= 0 && <Animated.View testID="dock-spotlight" pointerEvents="none"
          style={[s.spotlight, {width: glowWidth, transform: [{translateX: lead}, {scaleX: stretch}]}]}>
          <View style={s.rimLight}/>
        </Animated.View>}
        {tabs.map(({id, label, icon}) => {
          const selected = id === category;
          return <View key={id} style={s.slot}>
            <Button catalog Component={GlassPressable} focusId={'dock_' + id} accessibilityRole="tab" accessibilityLabel={label}
              accessibilityState={{selected}} focusedStyle={glass.focus} style={s.button} onPress={() => {
                if (!selected) { onyxHaptics.impact(); select(id); }
              }}>
              <Icon name={icon} size={22} color={selected ? '#FFFFFF' : '#8A94A8'}/>
              {selected && <Text numberOfLines={1} style={s.label}>{label}</Text>}
            </Button>
          </View>;
        })}
      </View>
    </View>
  </View>;
});

const s = StyleSheet.create({
  anchor: {position: 'absolute', left: 0, right: 0, bottom: 0},
  scrim: {position: 'absolute', left: 0, right: 0, bottom: 0, top: -12,
    backgroundImage: 'linear-gradient(180deg, rgba(8,8,11,0), rgba(8,8,11,0.45) 42px, #08080B 72px, #08080B)'},
  orbRow: {alignItems: 'flex-end', marginBottom: orbGap},
  orb: {height: orbSize, width: orbSize, borderRadius: orbSize / 2, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: '#FFFFFF24', borderTopColor: '#FFFFFF48', backgroundColor: '#101117',
    backgroundImage: 'linear-gradient(155deg, #22242D, #101117 80%)'},
  indicator: {position: 'absolute', right: 3, top: 3, width: 8, height: 8, borderRadius: 4, backgroundColor: '#E11D48'},
  bar: {borderTopLeftRadius: 20, borderTopRightRadius: 20, overflow: 'hidden',
    backgroundColor: 'rgba(10,11,16,0.97)', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.12)'},
  track: {height: dockHeight - 1, flexDirection: 'row', alignItems: 'center'},
  spotlight: {position: 'absolute', top: 0, bottom: 0, left: 0,
    backgroundImage: 'radial-gradient(ellipse at 50% 0%, rgba(232,220,230,0.30), rgba(140,49,78,0.24) 42%, rgba(78,29,50,0) 80%)'},
  rimLight: {alignSelf: 'center', width: '74%', height: 2, borderRadius: 1,
    backgroundImage: 'linear-gradient(90deg, transparent, #A85F77 25%, #F3E3EB 51%, #A85F77 75%, transparent)'},
  slot: {flex: 1, paddingHorizontal: 3, paddingVertical: 3, alignSelf: 'stretch'},
  button: {flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 16, gap: 2},
  label: {color: '#FFFFFF', fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 11},
});
