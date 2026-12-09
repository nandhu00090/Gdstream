import React, {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {glass, glassGradient, GlassPressable, nativeMotion, useReducedMotion, type CatalogButton} from './OnyxGlass';

const tabs = [
  {id: 'all', label: 'Home', icon: 'home'},
  {id: 'movies', label: 'Movies', icon: 'movie'},
  {id: 'series', label: 'Series', icon: 'live-tv'},
  {id: 'watchlist', label: 'My List', icon: 'favorite-border'},
];
export const dockHeight = 58;
export const dockGap = 10;
type Slot = {x: number; width: number};

export const LiquidBottomBar = React.memo(function LiquidBottomBar({category, select, inset, Button}: {
  category: string; select: (category: string) => void; inset: number; Button: CatalogButton;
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
  return <View pointerEvents="box-none" style={[s.anchor, {bottom: inset + dockGap}]}>
    <View style={s.dock} testID="liquid-bottom-bar">
      <View style={glass.glint} pointerEvents="none"/>
      <View style={s.track}>
        {slot && <Animated.View testID="dock-lens" pointerEvents="none" style={[s.lens, {width: Math.max(0, slot.width - 4), transform: [
          {translateX: lead}, {scaleX: velocity.interpolate({inputRange: [-42, 0, 42], outputRange: [1.12, 1, 1.12], extrapolate: 'clamp'})},
          {scaleY: velocity.interpolate({inputRange: [-42, 0, 42], outputRange: [.91, 1, .91], extrapolate: 'clamp'})}]}]}>
          <View style={s.caustic}/>
        </Animated.View>}
        {tabs.map(({id, label, icon}) => {
          const selected = id === category;
          const color = selected ? '#FFFFFF' : '#8A94A8';
          return <View key={id} style={s.slot} onLayout={({nativeEvent: {layout: {x, width}}}) => {
            setSlots(old => old[id]?.x === x && old[id]?.width === width ? old : {...old, [id]: {x, width}});
          }}>
            <Button catalog Component={GlassPressable} focusId={'dock_' + id} accessibilityRole="tab" accessibilityLabel={label}
              accessibilityState={{selected}} focusedStyle={glass.focus} style={s.button} onPress={() => select(id)}>
              <Icon name={icon} size={19} color={color}/><Text numberOfLines={1} style={[s.label, {color}]}>{label}</Text>
            </Button>
          </View>;
        })}
      </View>
    </View>
  </View>;
});

const s = StyleSheet.create({
  anchor: {position: 'absolute', left: 12, right: 12, alignItems: 'center'},
  dock: {width: '100%', maxWidth: 384, height: dockHeight, justifyContent: 'center', paddingHorizontal: 5,
    borderRadius: 32, borderWidth: 1, borderTopColor: '#FFFFFF38', borderColor: '#FFFFFF15',
    backgroundImage: glassGradient, boxShadow: '0 5px 12px rgba(0,0,0,0.44)'},
  track: {height: 48, flexDirection: 'row'}, slot: {flex: 1}, button: {flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 24, gap: 1},
  label: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 11},
  lens: {position: 'absolute', left: 0, top: 1, bottom: 1, borderRadius: 24, borderWidth: 1, borderColor: '#FFFFFF30',
    backgroundImage: 'linear-gradient(165deg, #464753, #2C2B34 52%, #35303B)'},
  caustic: {position: 'absolute', bottom: 0, height: 2, left: '22%', right: '22%', borderRadius: 2,
    backgroundImage: 'linear-gradient(90deg, transparent, #B66580, #E4D7DE, transparent)'},
});
