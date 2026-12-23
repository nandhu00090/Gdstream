import {navigationHaptics} from '../utils/navigationHaptics';
import {useReducedMotion, nativeMotion} from './OnyxGlass';
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, Platform, StyleSheet, Text, TextInput, View, requireNativeComponent, type ViewProps} from 'react-native';
import Motion, {withTiming, useAnimatedProps, useAnimatedStyle, type SharedValue} from 'react-native-reanimated';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {SpinningIcon} from './OnyxHeaderBrand';

// The Android trailer dialog and the React Native player instantiate the same arc view.
const Arc = Platform.OS === 'android' ? requireNativeComponent<ViewProps>('OnyxStudioArc') : null;
export const StudioSpinner = React.memo(function StudioSpinner({caption, centered = false}: {caption?: string; centered?: boolean}) {
  return <View testID="studio-spinner" accessible accessibilityRole="progressbar" accessibilityLabel={caption || 'Buffering'}
    pointerEvents="none" style={[styles.loader, centered && styles.centeredLoader]}>
    {Arc ? <Arc style={styles.arc} /> : <SpinningIcon active><View style={[styles.arc, styles.arcFallback]} /></SpinningIcon>}
    {caption && <Text style={[styles.caption, centered && styles.centeredCaption]}>{caption}</Text>}
  </View>;
});

const HudPhase = React.createContext<Animated.Value | null>(null);

export function HudPlayGlyph({paused, reduced}: {paused: boolean; reduced: boolean}) {
  const phase = React.useContext(HudPhase);
  const scale = !reduced && phase ? phase.interpolate({
    inputRange: [0, 140 / 220], outputRange: [.92, 1], extrapolate: 'clamp',
  }) : 1;
  return <Animated.View pointerEvents="none" style={{transform: [{scale}]}}>
    <Icon name={paused ? 'play-arrow' : 'pause'} size={40} color="white" />
  </Animated.View>;
}

export function SpeedReadout({selected, instant, children}: React.PropsWithChildren<{selected: boolean; instant: boolean}>) {
  const phase = useRef(new Animated.Value(selected ? 1 : 0)).current;
  useEffect(() => {
    if (instant) { phase.setValue(selected ? 1 : 0); return; }
    const highlight = Animated.timing(phase, {...nativeMotion, toValue: selected ? 1 : 0, duration: 120});
    highlight.start();
    return () => highlight.stop();
  }, [instant, phase, selected]);
  return <>
    <Animated.View pointerEvents="none" style={{flex: 1, opacity: phase.interpolate({inputRange: [0, 1], outputRange: [.76, 1]}),
      transform: [{translateX: phase.interpolate({inputRange: [0, 1], outputRange: [0, 4]})}]}}>{children}</Animated.View>
    <Animated.View pointerEvents="none" style={{opacity: phase}}><Icon name="check" size={20} color="white"/></Animated.View>
  </>;
}

export function StudioHud({visible, interactive, trayPhase, loading, children}: React.PropsWithChildren<{
  visible: boolean; interactive: boolean; trayPhase: SharedValue<number>; loading: boolean;
}>) {
  const phase = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(visible);
  const trayFade = useAnimatedStyle(() => ({opacity: Math.max(0, 1 - trayPhase.value / 0.85)}));
  useEffect(() => {
    if (visible) setMounted(true);
    const motion = Animated.timing(phase, {toValue: visible ? 1 : 0, duration: 220,
      easing: Easing.inOut(Easing.cubic), useNativeDriver: true});
    motion.start(({finished}) => { if (finished && !visible) setMounted(false); });
    return () => motion.stop();
  }, [visible, phase]);
  if (!visible && !mounted) return null;
  const enabled = visible && interactive;
  return <Animated.View collapsable={false} testID="player-hud" pointerEvents={enabled ? 'box-none' : 'none'}
    importantForAccessibility={enabled ? 'auto' : 'no-hide-descendants'} style={[styles.viewport, {opacity: phase}]}>
    <Motion.View pointerEvents="box-none" style={[styles.viewport, trayFade]}>
      {!loading && <View testID="hud-scrim" pointerEvents="none" style={[styles.viewport, styles.scrim]} />}
      <View testID="hud-controls" pointerEvents="box-none" style={[styles.viewport, styles.controls]}><HudPhase.Provider value={phase}>{children}</HudPhase.Provider></View>
    </Motion.View>
  </Animated.View>;
}

const MeterText = Motion.createAnimatedComponent(TextInput);

export function PlayerLevelIndicator({visible, type, value, meter, leftInset, rightInset}: {
  meter: SharedValue<number>; visible: boolean; type: 'brightness' | 'volume'; value: number; leftInset: number; rightInset: number;
}) {
  const percentage = useAnimatedProps(() => {
    const text = Math.round(meter.value * 100) + '%';
    return {text, defaultValue: text};
  });
  const volume = type === 'volume';
  const fill = useAnimatedStyle(() => ({
    transform: [{scaleY: volume ? meter.value / 2 : meter.value}],
    backgroundColor: volume && meter.value > 1 ? '#F5C518' : '#FFFFFF',
  }));
  const boost = useAnimatedStyle(() => ({
    opacity: withTiming(volume && meter.value > 1 ? 1 : 0, {duration: 100}),
  }));
  const opacity = useRef(new Animated.Value(0)).current;
  const color = '#FFFFFF';
  useEffect(() => {
    const motion = Animated.timing(opacity, {toValue: visible ? 1 : 0, duration: visible ? 110 : 160,
      easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false});
    motion.start();
    return () => motion.stop();
  }, [opacity, visible]);
  return <View testID="player-level-osd" pointerEvents="none" importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
    style={[styles.levelLayer, {alignItems: volume ? 'flex-end' : 'flex-start', paddingLeft: leftInset, paddingRight: rightInset}]}>
    <Animated.View accessible={visible} accessibilityRole="progressbar" accessibilityLabel={volume ? 'Volume' : 'Brightness'}
      accessibilityValue={{min: 0, max: volume ? 200 : 100, now: Math.round(value * 100)}} style={[styles.levelPill, {opacity}]}>
      <Icon name={volume ? (value === 0 ? 'volume-off' : 'volume-up') : 'wb-sunny'} size={22} color={color} />
      <View style={styles.levelTrack}>
        <Motion.View testID="player-level-fill" style={[styles.levelFill, fill]} />
      </View>
      <MeterText accessible={false} editable={false} focusable={false} underlineColorAndroid="transparent"
        animatedProps={percentage} style={styles.levelText} />
      {volume && <Motion.Text testID="player-level-boost" style={[styles.boost, boost]}>BOOST</Motion.Text>}
    </Animated.View>
  </View>;
}

export function SeekThumb({percent, scrubbing}: {percent: number; scrubbing: boolean}) {
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const spring = Animated.spring(scale, {toValue: scrubbing ? 1.6 : 1, damping: 19, stiffness: 320,
      useNativeDriver: true});
    spring.start();
    return () => spring.stop();
  }, [scale, scrubbing]);
  return <Animated.View pointerEvents="none" style={[styles.thumb, {left: `${percent}%`, transform: [{scale}]}]} />;
}

export const studioTabs = {tracks: 'Audio & Subtitles', sound: 'Sound & Sync', speed: 'Playback Speed'} as const;
const compactTabs = {audio: 'Audio', subtitles: 'Subtitles', sound: 'Sound & Sync', speed: 'Speed'} as const;
export type StudioTab = keyof typeof studioTabs | keyof typeof compactTabs;

export function StudioSettings({onListLayout, portrait, tab, select, closing, dismiss, closed, Button, children}: React.PropsWithChildren<{
  onListLayout?: ViewProps['onLayout']; portrait?: boolean; tab: StudioTab; select: (tab: StudioTab) => void; closing: boolean; dismiss: () => void; closed: () => void;
  Button: React.ComponentType<any>;
}>) {
  const phase = useRef(new Animated.Value(0)).current;
  const indicator = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  const tabs = Object.entries(portrait ? compactTabs : studioTabs) as [StudioTab, string][];
  useEffect(() => {
    const motion = Animated.timing(phase, {toValue: closing ? 0 : 1, duration: closing ? 135 : 180, useNativeDriver: true});
    motion.start(({finished}) => { if (closing && finished) closed(); });
    return () => motion.stop();
  }, [closing, closed, phase]);
  const tabWidth = width / tabs.length;
  const tabIndex = tabs.findIndex(([key]) => key === tab);
  const tabOffset = tabIndex * tabWidth;
  const reduced = useReducedMotion();
  const previousTab = useRef(tabIndex);
  const entry = useRef(new Animated.Value(0)).current;
  React.useLayoutEffect(() => {
    const direction = Math.sign(tabIndex - previousTab.current);
    previousTab.current = tabIndex;
    if (!portrait || reduced || !direction) { entry.setValue(0); return; }
    entry.setValue(direction * 8);
    const slide = Animated.timing(entry, {...nativeMotion, toValue: 0, duration: 160});
    slide.start();
    return () => slide.stop();
  }, [portrait, reduced, entry, tabIndex]);
  useEffect(() => {
    if (portrait && reduced) { indicator.setValue(tabOffset); return; }
    const motion = Animated.timing(indicator, {toValue: tabOffset, duration: 160, useNativeDriver: true});
    motion.start();
    return () => motion.stop();
  }, [indicator, tabOffset, portrait, reduced]);
  const tabBar = <View accessibilityRole="tablist" style={portrait ? styles.portraitTabs : styles.tabs}
    onLayout={e => setWidth(e.nativeEvent.layout.width)}>
    {tabs.map(([key, label]) => <Button catalog touchScaleOnly key={key} focusId={'studio_tab_' + key} accessibilityRole="tab"
      accessibilityState={{selected: tab === key}} onPress={() => { if (portrait && key !== tab) navigationHaptics.selection(); select(key); }} style={styles.tab}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.tabText, portrait && {fontSize: 13}, tab === key && {color: '#FFFFFF'}]}>{label}</Text>
    </Button>)}
    <Animated.View testID="settings-tab-indicator" pointerEvents="none" style={[styles.underline, {width: tabWidth, transform: [{translateX: indicator}]}]} />
  </View>;
  const close = <Button catalog touchScaleOnly focusId="player_panel_close" accessibilityLabel="Close settings" onPress={dismiss} style={styles.close}>
    <Icon name="close" size={22} color="white" /></Button>;
  return <Animated.View testID="studio-settings" accessibilityViewIsModal style={[styles.sheet, portrait && styles.compact, {opacity: phase,
    transform: [{translateY: phase.interpolate({inputRange: [0, 1], outputRange: [portrait ? 40 : 12, 0]})}]}]}>
    {portrait ? <>
      <View testID="settings-handle" pointerEvents="none" style={styles.handle}/>
      <View style={styles.titleBar}>
        <Text accessibilityRole="header" style={styles.title}>Settings</Text>
        {close}
      </View>
      {tabBar}
    </> : <View style={styles.heading}>{tabBar}{close}</View>}
    {portrait ? <Animated.View onLayout={onListLayout} style={{flex: 1, transform: [{translateX: entry}],
      opacity: entry.interpolate({inputRange: [-8, 0, 8], outputRange: [0, 1, 0]})}}>
      {children}
    </Animated.View> : children}
  </Animated.View>;
}
const styles = StyleSheet.create({
  viewport: {...StyleSheet.absoluteFill, width: '100%', height: '100%'},
  scrim: {backgroundImage: 'linear-gradient(180deg, rgba(7,8,12,0.82) 0%, rgba(7,8,12,0.44) 14%, rgba(7,8,12,0) 36%, rgba(7,8,12,0) 56%, rgba(7,8,12,0.36) 76%, rgba(7,8,12,0.88) 100%)'},
  controls: { justifyContent: 'space-between'},
  loader: {alignItems: 'center', justifyContent: 'center', gap: 10},
  centeredLoader: {width: '100%', height: 30},
  centeredCaption: {position: 'absolute', top: 40, textAlign: 'center'},
  thumb: {position: 'absolute', top: 8, width: 12, height: 12, marginLeft: -6, borderRadius: 6, backgroundColor: '#FFFFFF'},
  levelLayer: {...StyleSheet.absoluteFill, justifyContent: 'center'},
  levelPill: {width: 60, paddingTop: 14, paddingBottom: 20, borderRadius: 30, alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(7,8,12,0.80)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.16)'},
  levelTrack: {width: 7, height: 104, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.2)'},
  levelFill: {...StyleSheet.absoluteFill, borderRadius: 4, transformOrigin: 'center bottom'},
  boost: {position: 'absolute', bottom: 5, color: '#F5C518', fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 9},
  levelText: {textAlign: 'center', padding: 0, width: 52, fontFamily: 'PlusJakartaSans-SemiBold', fontVariant: ['tabular-nums'], color: '#FFFFFF', fontSize: 12},
  arc: {width: 30, height: 30},
  arcFallback: {borderWidth: 2, borderColor: 'transparent', borderTopColor: '#E11D48', borderRightColor: '#FFFFFF', borderRadius: 15},
  caption: {fontFamily: 'PlusJakartaSans-Medium', fontSize: 13, color: '#C8CCD5'},
  sheet: {...StyleSheet.absoluteFill, zIndex: 155, paddingHorizontal: 20, paddingVertical: 12, backgroundColor: 'rgba(8,9,13,0.94)'},
  heading: {flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)', marginBottom: 10},
  tabs: {flex: 1, maxWidth: 570, flexDirection: 'row'},
  compact: {paddingHorizontal: 12, paddingTop: 6, paddingBottom: 0, backgroundColor: '#14161D'},
  handle: {alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: '#FFFFFF50'},
  titleBar: {flexDirection: 'row', alignItems: 'center', paddingLeft: 6},
  title: {fontFamily: 'PlusJakartaSans-Bold', color: '#FFFFFF', fontSize: 18},
  portraitTabs: {flexDirection: 'row', flexWrap: 'nowrap', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#FFFFFF30'},
  tab: {flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44},
  tabText: {fontFamily: 'PlusJakartaSans-SemiBold', color: 'rgba(255,255,255,0.52)', fontSize: 14},
  underline: {position: 'absolute', bottom: 0, height: 2, backgroundColor: '#FFFFFF'},
  close: {marginLeft: 'auto', padding: 10, borderRadius: 24},
});
