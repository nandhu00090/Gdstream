import React, {useEffect, useRef, useState} from 'react';
import {Animated, Platform, StyleSheet, Text, View, requireNativeComponent, type ViewProps} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {SpinningIcon} from './OnyxHeaderBrand';

// The Android trailer dialog and the React Native player instantiate the same arc view.
const Arc = Platform.OS === 'android' ? requireNativeComponent<ViewProps>('OnyxStudioArc') : null;
export function StudioSpinner({caption}: {caption?: string}) {
  return <View testID="studio-spinner" accessible accessibilityRole="progressbar" accessibilityLabel={caption || 'Buffering'}
    pointerEvents="none" style={styles.loader}>
    {Arc ? <Arc style={styles.arc} /> : <SpinningIcon active><View style={[styles.arc, styles.arcFallback]} /></SpinningIcon>}
    {caption && <Text style={styles.caption}>{caption}</Text>}
  </View>;
}

export function StudioHud({visible, compact, children}: React.PropsWithChildren<{visible: boolean; compact: boolean}>) {
  const phase = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(visible);
  useEffect(() => {
    if (visible) setMounted(true);
    const motion = Animated.timing(phase, {toValue: visible ? 1 : 0, duration: visible ? 180 : 140, useNativeDriver: true});
    motion.start(({finished}) => { if (finished && !visible) setMounted(false); });
    return () => motion.stop();
  }, [visible, phase]);
  if (!visible && !mounted) return null;
  return <View collapsable={false} testID="player-hud" pointerEvents={visible ? 'box-none' : 'none'}
    importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'} style={styles.viewport}>
    <Animated.View testID="hud-scrim" pointerEvents="none" style={[styles.viewport, styles.scrim, {opacity: phase}]} />
    <SafeAreaView testID="hud-safe-area" mode="padding" edges={['left', 'right', 'top', 'bottom']} pointerEvents="box-none" style={styles.viewport}>
      <Animated.View testID="hud-controls" pointerEvents="box-none" style={[styles.controls, {paddingHorizontal: compact ? 12 : 22, opacity: phase}]}>{children}</Animated.View>
    </SafeAreaView>
  </View>;
}

export const studioTabs = {tracks: 'Audio & Subtitles', sound: 'Sound & Sync', speed: 'Playback Speed'} as const;
export type StudioTab = keyof typeof studioTabs;

export function StudioSettings({tab, select, closing, dismiss, closed, Button, children}: React.PropsWithChildren<{
  tab: StudioTab; select: (tab: StudioTab) => void; closing: boolean; dismiss: () => void; closed: () => void;
  Button: React.ComponentType<any>;
}>) {
  const phase = useRef(new Animated.Value(0)).current;
  const indicator = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  const tabs = Object.keys(studioTabs) as StudioTab[];
  useEffect(() => {
    const motion = Animated.timing(phase, {toValue: closing ? 0 : 1, duration: closing ? 135 : 180, useNativeDriver: true});
    motion.start(({finished}) => { if (closing && finished) closed(); });
    return () => motion.stop();
  }, [closing, closed, phase]);
  useEffect(() => {
    const motion = Animated.timing(indicator, {toValue: Object.keys(studioTabs).indexOf(tab) * width / 3,
      duration: 160, useNativeDriver: true});
    motion.start();
    return () => motion.stop();
  }, [tab, indicator, width]);
  return <Animated.View testID="studio-settings" accessibilityViewIsModal style={[styles.sheet, {opacity: phase,
    transform: [{translateY: phase.interpolate({inputRange: [0, 1], outputRange: [12, 0]})}]}]}>
    <View style={styles.heading}>
      <View accessibilityRole="tablist" style={styles.tabs} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
        {tabs.map(key => <Button catalog touchScaleOnly key={key} focusId={'studio_tab_' + key} accessibilityRole="tab"
          accessibilityState={{selected: tab === key}} onPress={() => select(key)} style={styles.tab}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.tabText, tab === key && {color: '#FFFFFF'}]}>{studioTabs[key]}</Text>
        </Button>)}
        <Animated.View testID="settings-tab-indicator" pointerEvents="none" style={[styles.underline, {width: width / 3, transform: [{translateX: indicator}]}]} />
      </View>
      <Button catalog touchScaleOnly focusId="player_panel_close" accessibilityLabel="Close settings" onPress={dismiss} style={styles.close}>
        <Icon name="close" size={22} color="white" /></Button>
    </View>
    {children}
  </Animated.View>;
}
const styles = StyleSheet.create({
  viewport: {...StyleSheet.absoluteFill, width: '100%', height: '100%'},
  scrim: {backgroundImage: 'linear-gradient(180deg, rgba(0,0,0,0.86), transparent 38%, transparent 56%, rgba(0,0,0,0.9))'},
  controls: {flex: 1, justifyContent: 'space-between'},
  loader: {alignItems: 'center', justifyContent: 'center', gap: 10},
  arc: {width: 30, height: 30},
  arcFallback: {borderWidth: 2, borderColor: 'transparent', borderTopColor: '#E11D48', borderRightColor: '#FFFFFF', borderRadius: 15},
  caption: {fontFamily: 'PlusJakartaSans-Medium', fontSize: 13, color: '#C8CCD5'},
  sheet: {...StyleSheet.absoluteFill, zIndex: 155, paddingHorizontal: 20, paddingVertical: 12, backgroundColor: 'rgba(8,9,13,0.94)'},
  heading: {flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)', marginBottom: 10},
  tabs: {flex: 1, maxWidth: 570, flexDirection: 'row'},
  tab: {flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44},
  tabText: {fontFamily: 'PlusJakartaSans-SemiBold', color: 'rgba(255,255,255,0.52)', fontSize: 14},
  underline: {position: 'absolute', bottom: 0, height: 2, backgroundColor: '#FFFFFF'},
  close: {marginLeft: 'auto', padding: 10, borderRadius: 24},
});
