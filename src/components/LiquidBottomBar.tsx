import React, {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {glass, GlassPressable, nativeMotion, useReducedMotion, type CatalogButton} from './OnyxGlass';
import {onyxFoley} from '../utils/onyxFoley';

const tabs = [
  {id: 'all', label: 'Home', icon: 'home'},
  {id: 'movies', label: 'Movies', icon: 'movie'},
  {id: 'series', label: 'Series', icon: 'live-tv'},
  {id: 'watchlist', label: 'My List', icon: 'favorite-border'},
];
export const dockHeight = 58;
export const dockGap = 12;
type Slot = {x: number; width: number};

export const LiquidBottomBar = React.memo(function LiquidBottomBar({category, select, inset, Button, filtered, openFilters}: {
  category: string; select: (category: string) => void; inset: number; Button: CatalogButton; filtered: boolean; openFilters: () => void;
}) {
  const reduced = useReducedMotion();
  const [slots, setSlots] = useState<Record<string, Slot>>({});
  const slot = slots[category];
  const lead = useRef(new Animated.Value(0)).current;
  const trail = useRef(new Animated.Value(0)).current;
  const placed = useRef(false);
  // Two springs follow the same destination. Their separation stretches the lens during travel.
  const velocity = useMemo(() => Animated.subtract(lead, trail), [lead, trail]);
  useLayoutEffect(() => {
    if (!slot) { placed.current = false; return; }
    const toValue = slot.x + 2;
    if (!placed.current || reduced) {
      lead.setValue(toValue); trail.setValue(toValue); placed.current = true; return;
    }
    const slide = Animated.parallel([Animated.spring(lead, {...nativeMotion, toValue, stiffness: 240, damping: 21, mass: 1}),
      Animated.spring(trail, {...nativeMotion, toValue, stiffness: 165, damping: 21, mass: 1})]);
    slide.start();
    return () => slide.stop();
  }, [slot, lead, trail, reduced]);
  return <>
    <View testID="dock-scrim" pointerEvents="none" style={[s.scrim, {height: inset + dockGap + dockHeight + 32}]}/>
    <View pointerEvents="box-none" style={[s.anchor, {bottom: inset + dockGap}]}>
      <View style={s.group} pointerEvents="box-none">
        <View style={s.dock} testID="liquid-bottom-bar">
          <View style={glass.glint} pointerEvents="none"/>
          <View style={s.track}>
            {slot && <Animated.View testID="dock-lens" pointerEvents="none" style={[s.lens, {width: Math.max(0, slot.width - 4), transform: [
              {translateX: lead}, {scaleX: velocity.interpolate({inputRange: [-42, 0, 42], outputRange: [1.12, 1, 1.12], extrapolate: 'clamp'})},
              {scaleY: velocity.interpolate({inputRange: [-42, 0, 42], outputRange: [.91, 1, .91], extrapolate: 'clamp'})}]}]}>
              <View style={s.caustic}/>
            </Animated.View>}
            {tabs.map(({id, label, icon}, index) => {
              const selected = id === category;
              const color = selected ? '#FFFFFF' : '#8A94A8';
              return <View key={id} style={s.slot} onLayout={({nativeEvent: {layout: {x, width}}}) => {
                setSlots(old => old[id]?.x === x && old[id]?.width === width ? old : {...old, [id]: {x, width}});
              }}>
                <Button catalog Component={GlassPressable} focusId={'dock_' + id} accessibilityRole="tab" accessibilityLabel={label}
                  accessibilityState={{selected}} focusedStyle={glass.focus} style={s.button} onPress={() => {
                    if (!selected) { onyxFoley.playPop(480 + index * 90); select(id); }
                  }}>
                  <Icon name={icon} size={19} color={color}/><Text numberOfLines={1} style={[s.label, {color}]}>{label}</Text>
                </Button>
              </View>;
            })}
          </View>
        </View>
        <Button catalog Component={GlassPressable} focusId="dock_filter" accessibilityRole="button" accessibilityLabel="Filter and sort"
          accessibilityHint={filtered ? 'Custom filters or sort active' : undefined}
          focusedStyle={glass.focus} style={s.orb} onPress={() => { onyxFoley.playClick(1450); openFilters(); }}>
          <Icon name="tune" color="#F5F5FB" size={22}/>
          {filtered && <View pointerEvents="none" testID="filter-active-dot" style={s.indicator}/>}
        </Button>
      </View>
    </View>
  </>;
});

const surface = 'linear-gradient(165deg, rgba(20,22,30,0.96), rgba(12,13,19,0.96))';
const s = StyleSheet.create({
  scrim: {position: 'absolute', left: 0, right: 0, bottom: 0, backgroundImage: 'linear-gradient(180deg, transparent, rgba(0,0,0,0.68))'},
  group: {width: '100%', maxWidth: 448, flexDirection: 'row', alignItems: 'center', gap: 8},
  orb: {width: 48, height: 48, borderRadius: 24, borderWidth: 1, borderColor: '#FFFFFF24', borderTopColor: '#FFFFFF42',
    backgroundImage: surface, alignItems: 'center', justifyContent: 'center'},
  indicator: {position: 'absolute', right: 3, top: 3, width: 8, height: 8, borderRadius: 4, backgroundColor: '#E11D48'},
  anchor: {position: 'absolute', left: 12, right: 12, alignItems: 'center'},
  dock: {flex: 1, height: dockHeight, justifyContent: 'center', paddingHorizontal: 5,
    borderRadius: 32, borderWidth: 1, borderTopColor: '#FFFFFF38', borderColor: '#FFFFFF15',
    backgroundImage: surface, boxShadow: '0 5px 12px rgba(0,0,0,0.44)'},
  track: {height: 48, flexDirection: 'row'}, slot: {flex: 1}, button: {flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 24, gap: 1},
  label: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 11},
  lens: {position: 'absolute', left: 0, top: 1, bottom: 1, borderRadius: 24, borderWidth: 1, borderColor: '#FFFFFF30',
    backgroundImage: 'linear-gradient(165deg, #464753, #2C2B34 52%, #35303B)'},
  caustic: {position: 'absolute', bottom: 0, height: 2, left: '22%', right: '22%', borderRadius: 2,
    backgroundImage: 'linear-gradient(90deg, transparent, #B66580, #E4D7DE, transparent)'},
});
