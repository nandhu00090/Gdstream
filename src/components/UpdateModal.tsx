import React, {useEffect, useMemo, useRef, useState} from 'react';
import {SafeAreaView} from 'react-native-safe-area-context';
import {Animated, Easing, Modal, Platform, Pressable, ScrollView,
  StatusBar, StyleSheet, Text, View} from 'react-native';
import {useDismissDrag} from './useDismissDrag';
import {OnyxLogo, brandType} from './OnyxLogo';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {changelogSections} from '../updates/release';
import type {AppUpdates} from '../updates/useAppUpdates';

function useEntrance(visible: boolean) {
  const [mounted, setMounted] = useState(visible);
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (visible) setMounted(true);
    const motion = visible ? Animated.spring(value, {toValue: 1, damping: 21, stiffness: 210, mass: 0.9, useNativeDriver: true}) :
      Animated.timing(value, {toValue: 0, duration: 165, useNativeDriver: true});
    motion.start(({finished}) => { if (finished && !visible) setMounted(false); });
    return () => motion.stop();
  }, [visible, value]);
  return {mounted, value};
}

function Action({label, onPress, primary = false, enabled = true, nativeID, onFocus, accessibilityLabel}: {
  label: string; onPress: () => void; primary?: boolean; enabled?: boolean; nativeID?: string; onFocus?: () => void; accessibilityLabel?: string;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const [focus, setFocus] = useState(false);
  const press = (toValue: number) => Animated.spring(scale, {toValue, damping: 16, stiffness: 320, useNativeDriver: true}).start();
  return <Animated.View style={{transform: [{scale}]}}>
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} nativeID={nativeID} disabled={!enabled} focusable={enabled} onFocus={() => { setFocus(true); onFocus?.(); }} onBlur={() => setFocus(false)}
      onPressIn={() => press(0.95)} onPressOut={() => press(1)} onPress={onPress}
      style={[s.action, primary && s.primary, focus && s.focus]}>
      <Text style={[s.actionText, primary && {color: '#111218'}]}>{label}</Text>
    </Pressable>
  </Animated.View>;
}

function Sweep() {
  const [width, setWidth] = useState(0);
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(phase, {toValue: 1, duration: 3200,
      easing: Easing.linear, useNativeDriver: true, isInteraction: false}));
    loop.start(); return () => loop.stop();
  }, [phase]);
  return <View pointerEvents="none" style={s.clip} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
    <Animated.View style={[s.sweep, {transform: [{translateX: phase.interpolate({inputRange: [0, 0.54, 1], outputRange: [-55, width + 50, width + 50]})}, {rotate: '15deg'}]}]} />
  </View>;
}

function Beacon() {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(phase, {toValue: 1, duration: 1700, easing: Easing.linear,
      useNativeDriver: true, isInteraction: false}));
    loop.start(); return () => loop.stop();
  }, [phase]);
  return <View style={s.logo}><OnyxLogo size={30} wordmark={false} /><Animated.View style={[s.dot,
    {opacity: phase.interpolate({inputRange: [0, 0.5, 1], outputRange: [0.45, 1, 0.45]})}]} /></View>;
}

const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1);

function ModalGem() {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const pulse = Animated.loop(Animated.timing(phase, {toValue: 1, duration: 2400,
      easing: Easing.linear, useNativeDriver: true, isInteraction: false}));
    pulse.start();
    return () => pulse.stop();
  }, [phase]);
  const inputRange = [0, 0.5, 1];
  return <Animated.View style={{opacity: phase.interpolate({inputRange, outputRange: [0.82, 1, 0.82]}),
    transform: [{scale: phase.interpolate({inputRange, outputRange: [0.96, 1.03, 0.96]})}]}}>
    <OnyxLogo size={38} wordmark={false} />
  </Animated.View>;
}

function PlatinumLoader({label, percent}: {label: string; percent?: number}) {
  const phase = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  const beam = width * 0.32;
  useEffect(() => {
    const indeterminate = percent === undefined;
    if (indeterminate) phase.setValue(0);
    const motion = indeterminate
      ? Animated.loop(Animated.timing(phase, {toValue: 1, duration: 1350, easing: Easing.inOut(Easing.sin),
        useNativeDriver: true, isInteraction: false}))
      : Animated.timing(phase, {toValue: Math.min(100, Math.max(0, percent)) / 100, duration: 165,
        easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false});
    motion.start();
    return () => motion.stop();
  }, [phase, percent]);
  return <View testID="ota-progress" accessible accessibilityRole="progressbar" accessibilityLabel={label}
    accessibilityValue={percent === undefined ? undefined : {min: 0, max: 100, now: percent}}
    style={s.track} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
    {width > 0 && (percent === undefined
      ? <Animated.View testID="ota-sweep" style={[s.beam, {width: beam, transform: [{translateX: phase.interpolate({
        inputRange: [0, 1], outputRange: [-beam, width]})}]}]} />
      : <Animated.View testID="ota-fill" style={[s.fill, {transform: [{translateX: phase.interpolate({
        inputRange: [0, 1], outputRange: [-width, 0]})}]}]} />)}
  </View>;
}

export function UpdateModal({updates, atHome, onBannerFocus}: {
  updates: AppUpdates; atHome: boolean; onBannerFocus?: (id: string) => void;
}) {
  const {model, dismiss} = updates;
  const bannerVisible = atHome && model.banner && !model.modal;
  const banner = useEntrance(bannerVisible);
  const modal = useEntrance(model.modal);
  const [closeFocused, setCloseFocused] = useState(false);
  const swipe = useDismissDrag(-1, bannerVisible, dismiss);
  const [height, setHeight] = useState(68);
  const bannerMotion = useMemo(() => {
    const extent = height + (StatusBar.currentHeight || 18) + 12;
    const revealed = Animated.multiply(banner.value, swipe.distance.interpolate({
      inputRange: [0, Math.max(1, height)], outputRange: [1, 0], extrapolate: 'clamp'}));
    return {opacity: revealed, transform: [
      {translateY: revealed.interpolate({inputRange: [0, 1], outputRange: [-extent, 0]})},
      {scale: revealed.interpolate({inputRange: [0, 1], outputRange: [0.965, 1]})},
    ]};
  }, [banner.value, swipe.distance, height]);
  const release = model.release;
  const downloading = model.phase === 'downloading';
  const available = !!release?.updateAvailable && model.phase !== 'checking';
  const sections = useMemo(() => changelogSections(release?.releaseNotes || ''), [release?.releaseNotes]);
  const installing = model.phase === 'installing';
  const checking = model.phase === 'checking';
  return <>
    {banner.mounted && release && <Animated.View testID="ota-banner" {...swipe.gestures.header}
      onLayout={event => { const h = event.nativeEvent.layout.height; if (h > 0) { setHeight(h); swipe.height.current = h; } }}
      pointerEvents={bannerVisible ? 'auto' : 'none'} importantForAccessibility={bannerVisible ? 'auto' : 'no-hide-descendants'}
      style={[s.banner, bannerMotion]}>
      <Sweep />
      <Pressable accessible={false} focusable={false} disabled={!bannerVisible} style={s.bannerBody} onPress={updates.open}>
        <Beacon /><View style={s.copy}><Text numberOfLines={1} style={[s.bannerTitle, brandType.bold]}>Onyx v{release.latestVersion} Ready</Text>
          <Text numberOfLines={1} style={s.sub}>{model.phase === 'ready' ? 'Your download is ready to install.' :
            sections[0]?.items[0] || 'A new release is ready to install.'}</Text></View>
      </Pressable>
      <Action label="Update" accessibilityLabel={'Open Onyx v' + release.latestVersion + ' update'} primary enabled={bannerVisible} nativeID="update_banner_open"
        onFocus={() => onBannerFocus?.('update_banner_open')} onPress={updates.open} />
      <Pressable nativeID="update_banner_dismiss" disabled={!bannerVisible} focusable={bannerVisible}
        accessibilityRole="button" accessibilityLabel="Dismiss update" hitSlop={4} onPress={dismiss}
        onFocus={() => { setCloseFocused(true); onBannerFocus?.('update_banner_dismiss'); }} onBlur={() => setCloseFocused(false)}
        style={({pressed}) => [s.close, (pressed || closeFocused) && s.focus]}><Icon name="close" size={18} color="#CED0D9" /></Pressable>
    </Animated.View>}
    {modal.mounted && <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent={!Platform.isTV} onRequestClose={dismiss}>
      <SafeAreaView style={s.center} edges={Platform.isTV ? [] : undefined}>
        <Animated.View style={[s.back, {opacity: modal.value}]} pointerEvents="none" />
        <Pressable accessible={false} focusable={false} style={StyleSheet.absoluteFill} onPress={downloading ? undefined : dismiss} />
        <Animated.View style={[s.card, {opacity: modal.value, transform: [{scale: modal.value.interpolate({inputRange: [0, 1], outputRange: [0.96, 1]})}]}]}>
          <View style={s.heading}><ModalGem /><View style={s.copy}>
            <Text accessibilityRole="header" style={[s.title, brandType.bold]}>{installing ? 'Installing update…' : available ? 'Update Available' : 'Onyx Update'}</Text>
            {model.current !== '' && <View style={s.versionPill}>
              <Text style={[s.version, brandType.semibold]}>{'v' + model.current}{available &&
                <Text style={s.targetVersion}>{' → v' + release.latestVersion}</Text>}</Text>
            </View>}
          </View></View>
          {checking || installing ? <View style={s.progressGroup}>
            {checking && <Text style={s.sub}>Checking for updates…</Text>}
            <PlatinumLoader label={checking ? 'Checking for updates' : 'Installing update'} />
          </View>
            : downloading ? <View style={s.progressGroup}>
              <View style={s.stats}><Text style={s.stat}>{model.percent === 100 ? 'Verifying APK' : 'Downloading'}</Text>
                {model.total > 0 && <Text style={s.stat}>{model.percent}%</Text>}</View>
              <PlatinumLoader label="Downloading update" percent={model.total > 0 ? model.percent : undefined} />
              <Text style={s.sub}>{mb(model.bytes)} MB{model.total > 0 && ' / ' + mb(model.total) + ' MB'} · {mb(model.speed)} MB/s</Text>
            </View>
            : model.phase === 'current' ? <Text style={s.note}>You’re running the latest version.</Text>
            : available && <>
              <Text style={[s.title, brandType.bold]}>What's New</Text>
              <ScrollView showsVerticalScrollIndicator={false} style={s.notes}>{sections.map((section, i) =>
                <View key={i}><Text style={s.category}>{section.title}</Text>
                  {section.items.map((item, j) => <Text key={j} style={s.note}>•  {item}</Text>)}
                </View>)}</ScrollView>
              <Text style={s.sub}>{mb(release.apkSizeBytes)} MB · Android APK</Text>
            </>}
          {!!model.message && <Text accessibilityLiveRegion="polite" style={s.error}>{model.message}</Text>}
          <View style={s.actions}>
            {installing ? null : downloading ? <Action label="Cancel download" onPress={updates.cancel} /> : <>
              <Action label={model.phase === 'current' ? 'Done' : 'Later'} onPress={dismiss} />
              {['available', 'ready', 'permission', 'error'].includes(model.phase) && <Action primary
                label={model.phase === 'ready' ? 'Install Now' : model.phase === 'error' ? 'Try again' : model.phase === 'permission' ? 'Open Settings' : 'Update Now'} onPress={updates.submit} />}
            </>}
          </View>
        </Animated.View>
      </SafeAreaView>
    </Modal>}
  </>;
}

const s = StyleSheet.create({
  banner: {position: 'absolute', alignSelf: 'center', top: (StatusBar.currentHeight || 18) + 8, width: '94%', maxWidth: 570, zIndex: 200,
    flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, backgroundColor: 'rgba(14,15,21,0.97)', borderRadius: 20,
    borderWidth: 1, borderColor: 'rgba(191,155,174,0.38)', elevation: 9, overflow: 'hidden'},
  bannerBody: {flexDirection: 'row', gap: 10, alignItems: 'center', flex: 1}, copy: {flex: 1, gap: 4},
  logo: {width: 40, height: 40, borderRadius: 13, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', backgroundColor: '#171820', alignItems: 'center', justifyContent: 'center'},
  dot: {position: 'absolute', right: -2, bottom: -2, backgroundColor: '#FF536A', borderColor: '#22101A', borderWidth: 2, height: 11, width: 11, borderRadius: 6},
  bannerTitle: {fontSize: 14, fontWeight: '800', color: 'white'}, sub: {color: '#B1B5C3', fontSize: 12},
  close: {width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: 'transparent'},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 18},
  back: {...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.65)'},
  card: {width: '100%', maxWidth: 458, maxHeight: '94%', backgroundColor: 'rgba(14,15,20,0.96)', borderColor: 'rgba(255,255,255,0.10)', borderTopColor: 'rgba(255,255,255,0.18)',
    borderWidth: 1, borderRadius: 22, padding: 22, gap: 16}, heading: {flexDirection: 'row', alignItems: 'center', gap: 12},
  title: {fontSize: 22, color: '#FAFAFC'},
  versionPill: {alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)', paddingVertical: 3, paddingHorizontal: 10, borderRadius: 10},
  version: {fontSize: 12, color: '#C5C7CF', fontVariant: ['tabular-nums']}, targetVersion: {color: '#FFFFFF'},
  notes: {flexShrink: 1, maxHeight: 240}, note: {color: '#E0E1E7', lineHeight: 21, fontSize: 14, marginBottom: 4},
  actions: {flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8},
  action: {paddingHorizontal: 16, paddingVertical: 9, borderRadius: 99, borderWidth: 1, borderColor: '#424552', backgroundColor: '#272A34'},
  category: {alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.07)', color: '#E9EAF0', fontSize: 11, paddingHorizontal: 9, paddingVertical: 3, marginVertical: 6, borderRadius: 8},
  primary: {backgroundColor: 'white', borderColor: 'white'}, focus: {borderColor: '#FFFFFF', boxShadow: '0 0 0 2px #777982'}, actionText: {fontSize: 13, fontWeight: '800', color: 'white'},
  stats: {flexDirection: 'row', justifyContent: 'space-between'}, stat: {fontSize: 14, ...brandType.semibold, fontVariant: ['tabular-nums'], color: 'white'},
  progressGroup: {gap: 9},
  track: {height: 3, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.10)', overflow: 'hidden'},
  beam: {height: 3, backgroundImage: 'linear-gradient(90deg, transparent, #FFFFFF, transparent)' },
  fill: {...StyleSheet.absoluteFill, backgroundColor: '#FFFFFF', borderRadius: 999}, error: {color: '#FFABB5'},
  clip: {...StyleSheet.absoluteFill, overflow: 'hidden'}, sweep: {position: 'absolute', top: -12, bottom: -12, width: 32, backgroundColor: 'rgba(255,255,255,0.08)'},
});
