import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, PanResponder, Platform, StyleSheet, Text, View, type LayoutChangeEvent} from 'react-native';
import {initialWindowMetrics} from 'react-native-safe-area-context';
import {useCatalogInsets} from './CatalogWindow';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {glass, GlassPressable, nativeMotion, useReducedMotion, type CatalogButton} from './OnyxGlass';
import {navigationHaptics} from '../utils/navigationHaptics';

import {GlassSurface} from './GlassSurface';
import {TactileSpringPressable} from '../../LoadingAnimations';

const tabs = [
  {id: 'all', label: 'Home', icon: 'home'},
  {id: 'movies', label: 'Movies', icon: 'movie'},
  {id: 'series', label: 'Series', icon: 'live-tv'},
  {id: 'watchlist', label: 'My List', icon: 'favorite-border'},
];
export const dockHeight = 60;
const orbSize = 48;
const orbGap = 12;
export const dockClearance = dockHeight + (Platform.isTV ? orbGap + orbSize : 0) + 12;

type Insets = {left: number; right: number; bottom: number};

export function useHomeDockInsets(active: boolean) {
  const [measured, onChange] = useCatalogInsets(active, initialWindowMetrics?.insets ?? {top: 0, left: 0, right: 0, bottom: 0});
  const [insets, setInsets] = useState(measured);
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

type DockProps = {
  backgroundColor?: string; savePulse?: Animated.Value;
  category: string; select: (category: string) => void; insets: Insets; Button: CatalogButton;
  filtered: boolean; openFilters: () => void; sheetVisible?: boolean; blurActive?: boolean;
};

export const LiquidBottomBar = React.memo(function LiquidBottomBar(props: DockProps) {
  return Platform.isTV ? <TvDock {...props}/> : <MobileDock {...props}/>;
});

function TvDock({category, select, insets, Button, filtered, openFilters}: DockProps) {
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
        focusedStyle={glass.focus} style={s.orb} onPress={() => { navigationHaptics.selection(); openFilters(); }}>
        <Icon name="tune" color="#F5F5FB" size={22}/>
        {filtered && <View pointerEvents="none" testID="filter-active-dot" style={s.indicator}/>}
      </Button>
    </View>
    <View testID="liquid-bottom-bar" style={[s.bar, {paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right}]}>
      <GlassSurface/>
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
                if (!selected) { navigationHaptics.impactLight(); select(id); }
              }}>
              <Icon name={icon} size={22} color={selected ? '#FFFFFF' : '#8A94A8'}/>
              {selected && <Text numberOfLines={1} style={s.label}>{label}</Text>}
            </Button>
          </View>;
        })}
      </View>
    </View>
  </View>;
}

const mutedSlate = '#8A94A6';

// Normalize the existing pill spring, even for non-adjacent and reverse jumps.
// Only the departing and arriving tabs participate, never a crossed tab.
export function dockTransfer(selection: Animated.Value, from: number, to: number) {
  if (from === to || from < 0 || to < 0) return;
  const phase = selection.interpolate({
    inputRange: [Math.min(from, to), Math.max(from, to)], outputRange: from < to ? [0, 1] : [1, 0], extrapolate: 'clamp',
  });
  return {
    out: phase.interpolate({inputRange: [0, .58], outputRange: [1, 0], extrapolate: 'clamp'}),
    incoming: phase.interpolate({inputRange: [.58, .985], outputRange: [0, 1], extrapolate: 'clamp'}),
    emphasis: phase.interpolate({inputRange: [0, .76, 1], outputRange: [1, 1.06, 1]}),
  };
}

function MobileDockItem({icon, label, active, dot = false, opacity, emphasis, pulse}: {
  icon: string; label?: string; active: boolean; dot?: boolean;
  opacity?: Animated.AnimatedInterpolation<number>; emphasis?: Animated.AnimatedInterpolation<number>; pulse?: Animated.Value;
}) {
  const offset = opacity?.interpolate({inputRange: [0, 1], outputRange: [0, -8]}) ?? (label ? -8 : 0);
  return <>
    <Animated.View style={{transform: [{translateY: offset}, {scale: emphasis ?? 1}, {scale: pulse ?? 1}]}}>
      <Icon name={icon} size={22} color={active ? '#FFFFFF' : mutedSlate}/>
      {dot && <View pointerEvents="none" testID="filter-active-dot" style={s.activeDot}/>}
    </Animated.View>
    {label && <Animated.View pointerEvents="none" style={[s.tabCaption, {opacity: opacity ?? 1}]}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[s.label, !active && !opacity && s.mutedLabel]}>{label}</Text>
    </Animated.View>}
  </>;
}

const dockSpring = {...nativeMotion, stiffness: 320, damping: 28, mass: 0.82, overshootClamping: true};

function MobileDock({savePulse, category, select, insets, Button, filtered, openFilters, sheetVisible = false, blurActive = true, backgroundColor}: DockProps) {
  const reduced = useReducedMotion();
  const index = tabs.findIndex(tab => tab.id === category);
  const [width, setWidth] = useState(0);
  const filterSlot = width > 0 ? width / (tabs.length + 1) : 56;
  const [peek, setPeek] = useState<'closed' | 'swipe' | 'reset'>('closed');
  const wasFiltered = useRef(filtered);
  const revealingSwipe = useRef(false);
  const shown = filtered || sheetVisible || peek !== 'closed';
  useLayoutEffect(() => {
    if (wasFiltered.current && !filtered) setPeek('reset');
    wasFiltered.current = filtered;
  }, [filtered]);
  useEffect(() => {
    if (filtered || sheetVisible || peek === 'closed') return;
    const timer = setTimeout(() => setPeek('closed'), peek === 'reset' ? 2500 : 3500);
    return () => clearTimeout(timer);
  }, [peek, filtered, sheetVisible]);

  const swipeState = useRef({width, left: insets.left, pinned: filtered || sheetVisible, shown});
  useLayoutEffect(() => {
    swipeState.current = {width, left: insets.left, pinned: filtered || sheetVisible, shown};
  }, [width, insets.left, filtered, sheetVisible, shown]);
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, {dx, dy, moveX, numberActiveTouches}) => {
      const dock = swipeState.current;
      const startX = moveX - dx - dock.left - 12;
      if (numberActiveTouches !== 1 || startX < 20 || startX > dock.width - 20 ||
          Math.abs(dx) <= 24 || Math.abs(dx) <= Math.abs(dy) || dock.pinned) return false;
      revealingSwipe.current = dx > 0;
      return revealingSwipe.current !== dock.shown;
    },
    onPanResponderGrant: () => {
      navigationHaptics.impactLight();
      setPeek(revealingSwipe.current ? 'swipe' : 'closed');
    },
  }), []);

  const [slide] = useState(() => new Animated.Value(shown ? 1 : 0));
  const [selection] = useState(() => new Animated.Value(Math.max(0, index)));
  const [origin, setOrigin] = useState(index);
  const transfer = useMemo(() => reduced ? undefined : dockTransfer(selection, origin, index),
    [selection, origin, index, reduced]);
  useLayoutEffect(() => {
    const target = shown ? 1 : 0;
    if (reduced) { slide.setValue(target); return; }
    const animation = Animated.spring(slide, {...dockSpring, toValue: target});
    animation.start();
    return () => animation.stop();
  }, [slide, shown, reduced]);
  useLayoutEffect(() => {
    if (index < 0) return;
    if (reduced) { selection.setValue(index); setOrigin(index); return; }
    const animation = Animated.spring(selection, {...dockSpring, toValue: index});
    animation.start(({finished}) => { if (finished) setOrigin(index); });
    return () => animation.stop();
  }, [index, reduced, selection]);

  const measure = useCallback(({nativeEvent: {layout}}: LayoutChangeEvent) => {
    if (layout.width > 0) setWidth(layout.width);
  }, []);
  const motion = useMemo(() => {
    const full = width / tabs.length;
    const compression = filterSlot / tabs.length;
    const innerWidth = width - (shown ? filterSlot : 0);
    const slotWidth = innerWidth / tabs.length;
    const slidingWidth = Animated.subtract(full, Animated.multiply(slide, compression));
    const pillWidth = Math.max(1, Math.min(112, full - 8));
    const compactWidth = Math.max(1, Math.min(112, full - compression - 8));
    return {
      slotWidth, pillWidth, pillX: Animated.multiply(selection, slidingWidth),
      pillScale: slide.interpolate({inputRange: [0, 1], outputRange: [1, compactWidth / pillWidth]}),
      filterX: slide.interpolate({inputRange: [0, 1], outputRange: [filterSlot, 0]}),
      // Layout establishes the final hit areas. Translate their centers for the duration of the spring.
      tabX: tabs.map((_, i) => Animated.multiply(Animated.subtract(shown ? 1 : 0, slide), compression * (i + 0.5))),
    };
  }, [width, selection, slide, shown, filterSlot]);

  const open = () => {
    if (!shown) setPeek('swipe');
    navigationHaptics.impactLight();
    openFilters();
  };
  return <>
    <View testID="dock-scrim" pointerEvents="none" style={[s.mobileScrim, {height: insets.bottom + 48}]}/>
    <View testID="home-navigation" pointerEvents="box-none" style={[s.anchor, {bottom: insets.bottom + 8,
    left: insets.left + 12, right: insets.right + 12}]}>
    <View testID="liquid-bottom-bar" style={[s.mobileBar, {backgroundColor}]}>
      <GlassSurface radius={dockHeight / 2} active={blurActive}/>
      <View testID="dock-tabs" onLayout={measure} {...pan.panHandlers} style={[s.track, s.clip, {paddingRight: shown ? filterSlot : 0}]}>
        {width > 0 && index >= 0 && <Animated.View pointerEvents="none" testID="dock-pill"
          style={[s.pillSlot, {width: motion.slotWidth, transform: [{translateX: motion.pillX}]}]}>
          {/* Center the inset glass inside the moving slot. During Filter reveal
              its center follows the same half-slot correction as the first icon. */}
          <Animated.View testID="dock-pill-glass" style={[s.pill, {
            left: (motion.slotWidth - motion.pillWidth) / 2, width: motion.pillWidth,
            transform: [{translateX: motion.tabX[0]}, {scaleX: motion.pillScale}],
          }]}>
            <View style={s.pillSheen}/>
          </Animated.View>
        </Animated.View>}
        {tabs.map(({id, label, icon}, i) => {
          const selected = id === category;
          return <Animated.View key={id} testID={'dock-slot-' + id} style={[s.tabSlot, {transform: [{translateX: motion.tabX[i]}]}]}>
            <Button catalog Component={TactileSpringPressable} scaleOnly activeScale={reduced ? 1 : 0.94} focusId={'dock_' + id} accessibilityRole="tab" accessibilityLabel={label}
              accessibilityState={{selected}} accessibilityActions={selected ? [{name: 'filters', label: 'Filter and sort'}] : undefined}
              onAccessibilityAction={(event: {nativeEvent: {actionName: string}}) => { if (event.nativeEvent.actionName === 'filters') open(); }}
              style={[s.button, s.tabButton]} focusedStyle={glass.focus} onPress={() => { if (!selected) { navigationHaptics.selection(); select(id); } }}>
              <MobileDockItem icon={icon} active={selected} label={selected || (transfer && i === origin) ? label : undefined}
                opacity={selected ? transfer?.incoming : i === origin ? transfer?.out : undefined}
                emphasis={selected ? transfer?.emphasis : undefined} pulse={id === 'watchlist' && !reduced ? savePulse : undefined}/>
            </Button>
          </Animated.View>;
        })}
        <Animated.View testID="dock-filter-slot" pointerEvents={shown ? 'auto' : 'none'} accessibilityElementsHidden={!shown}
          importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
          style={[s.inlineFilter, {width: filterSlot, opacity: slide, transform: [{translateX: motion.filterX}]}]}>
          <View pointerEvents="none" testID="dock-filter-divider" style={s.filterDivider}/>
          {filtered && width > 0 && <Animated.View pointerEvents="none" testID="dock-filter-pill" style={[s.pill, {
            left: (filterSlot - motion.pillWidth) / 2, width: motion.pillWidth, transform: [{scaleX: motion.pillScale}],
          }]}>
            <View style={s.pillSheen}/>
          </Animated.View>}
          <Button catalog Component={GlassPressable} focusId="dock_filter" disabled={!shown} accessibilityRole="button"
            accessibilityLabel="Filter and sort" accessibilityHint={filtered ? 'Custom filters or sort active' : undefined}
            focusedStyle={glass.focus} style={s.filterButton} onPress={open}>
            {({pressed}: {pressed: boolean}) => <View testID="dock-filter-content" style={[s.filterContent, pressed && s.pressed]}>
              <MobileDockItem icon="tune" active={filtered} dot={filtered}/>
              <Text numberOfLines={1} adjustsFontSizeToFit style={[s.label, !filtered && s.mutedLabel]}>Filter</Text>
            </View>}
          </Button>
        </Animated.View>
      </View>
    </View>
    </View>
  </>;
}

const s = StyleSheet.create({
  mobileScrim: {position: 'absolute', bottom: 0, left: 0, right: 0,
    backgroundImage: 'linear-gradient(180deg, rgba(5,6,10,0), rgba(5,6,10,0.92) 40px, #05060A 48px)'},
  anchor: {position: 'absolute', left: 0, right: 0, bottom: 0},
  scrim: {position: 'absolute', left: 0, right: 0, bottom: 0, top: -12,
    backgroundImage: 'linear-gradient(180deg, rgba(8,8,11,0), rgba(8,8,11,0.24) 42px, rgba(8,8,11,0.48))'},
  orbRow: {alignItems: 'flex-end', marginBottom: orbGap},
  orb: {height: orbSize, width: orbSize, borderRadius: orbSize / 2, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: '#FFFFFF24', borderTopColor: '#FFFFFF48', backgroundColor: '#101117',
    backgroundImage: 'linear-gradient(155deg, #22242D, #101117 80%)'},
  indicator: {position: 'absolute', right: 3, top: 3, width: 8, height: 8, borderRadius: 4, backgroundColor: '#E11D48'},
  bar: {borderTopLeftRadius: 20, borderTopRightRadius: 20, overflow: 'hidden',
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.12)'},
  mobileBar: {height: dockHeight, borderRadius: dockHeight / 2, overflow: 'hidden', justifyContent: 'center'},
  track: {height: dockHeight - 1, flexDirection: 'row', alignItems: 'center'},
  clip: {overflow: 'hidden'},
  pillSlot: {position: 'absolute', left: 0, top: 0, bottom: 0},
  tabSlot: {flex: 1, flexBasis: 0, minWidth: 0, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center'},
  tabButton: {minWidth: 0, alignSelf: 'stretch', margin: 3},
  tabCaption: {position: 'absolute', bottom: 9, left: 0, right: 0, paddingHorizontal: 2, alignItems: 'center'},
  pill: {position: 'absolute', top: 5, bottom: 5, left: 0, borderRadius: 24, borderWidth: 1,
    backgroundColor: 'rgba(96, 145, 220, 0.22)', borderColor: 'rgba(165, 200, 255, 0.24)',
    borderTopColor: 'rgba(189, 218, 255, 0.40)'},
  pillSheen: {position: 'absolute', top: 0, left: '21%', right: '21%', height: 1,
    backgroundImage: 'linear-gradient(90deg, transparent, rgba(211, 231, 255, 0.44), transparent)'},
  inlineFilter: {position: 'absolute', right: 0, top: 0, bottom: 0, justifyContent: 'center'},
  filterDivider: {position: 'absolute', left: 0, width: 1, height: 24, backgroundColor: 'rgba(148, 184, 255, 0.16)'},
  filterButton: {flex: 1, margin: 3, justifyContent: 'center', alignItems: 'center'},
  filterContent: {flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, maxHeight: '100%'},
  pressed: {opacity: 0.7},
  mutedLabel: {color: mutedSlate},
  activeDot: {position: 'absolute', right: -2, top: 0, width: 5, height: 5, borderRadius: 3,
    backgroundColor: '#A9E9FF', boxShadow: '0px 0px 4px rgba(120, 213, 255, 0.7)'},
  spotlight: {position: 'absolute', top: 0, bottom: 0, left: 0,
    backgroundImage: 'radial-gradient(ellipse at 50% 0%, rgba(232,220,230,0.30), rgba(140,49,78,0.24) 42%, rgba(78,29,50,0) 80%)'},
  rimLight: {alignSelf: 'center', width: '74%', height: 2, borderRadius: 1,
    backgroundImage: 'linear-gradient(90deg, transparent, #A85F77 25%, #F3E3EB 51%, #A85F77 75%, transparent)'},
  slot: {flex: 1, paddingHorizontal: 3, paddingVertical: 3, alignSelf: 'stretch'},
  button: {flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 16, gap: 2},
  label: {color: '#FFFFFF', fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 11},
});
