import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, Animated, Easing, Modal, PanResponder, Pressable, ScrollView,
  StatusBar, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {releaseHighlights} from '../updates/release';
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

function Action({label, onPress, primary = false}: {label: string; onPress: () => void; primary?: boolean}) {
  const scale = useRef(new Animated.Value(1)).current;
  const [focus, setFocus] = useState(false);
  const press = (toValue: number) => Animated.spring(scale, {toValue, damping: 16, stiffness: 320, useNativeDriver: true}).start();
  return <Animated.View style={{transform: [{scale}]}}>
    <Pressable accessibilityRole="button" focusable onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
      onPressIn={() => press(0.95)} onPressOut={() => press(1)} onPress={onPress}
      style={[s.action, primary && s.primary, focus && s.focus]}>
      <Text style={s.actionText}>{label}</Text>
    </Pressable>
  </Animated.View>;
}

function Sweep() {
  const [width, setWidth] = useState(0);
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(phase, {toValue: 1, duration: 1700, easing: Easing.inOut(Easing.sin), useNativeDriver: true, isInteraction: false}),
      Animated.delay(1500),
    ]));
    loop.start(); return () => loop.stop();
  }, [phase]);
  return <View pointerEvents="none" style={s.clip} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
    <Animated.View style={[s.sweep, {transform: [{translateX: phase.interpolate({inputRange: [0, 1], outputRange: [-55, width + 50]})}, {rotate: '15deg'}]}]} />
  </View>;
}

function Beacon() {
  const opacity = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    const step = (toValue: number) => Animated.timing(opacity, {toValue, duration: 850, useNativeDriver: true, isInteraction: false});
    const loop = Animated.loop(Animated.sequence([step(1), step(0.45)]));
    loop.start(); return () => loop.stop();
  }, [opacity]);
  return <View style={s.logo}><Icon name="play-arrow" size={25} color="white" /><Animated.View style={[s.dot, {opacity}]} /></View>;
}

const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1);

function Progress({percent, bytes, total}: {percent: number; bytes: number; total: number}) {
  const level = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  const enter = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const fade = Animated.timing(enter, {toValue: 1, duration: 180, useNativeDriver: true});
    fade.start(); return () => fade.stop();
  }, [enter]);
  useEffect(() => {
    const animation = Animated.timing(level, {toValue: percent / 100, duration: 200, useNativeDriver: true});
    animation.start(); return () => animation.stop();
  }, [level, percent]);
  return <Animated.View style={{opacity: enter, transform: [{translateY: enter.interpolate({inputRange: [0, 1], outputRange: [6, 0]})}]}}
    accessibilityRole="progressbar" accessibilityValue={{min: 0, max: 100, now: percent}}>
    <View style={s.stats}><Text style={s.stat}>{percent === 100 ? 'Verifying APK' : 'Downloading'}</Text><Text style={s.stat}>{percent}%</Text></View>
    <View style={s.track} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <Animated.View style={[s.fill, {transform: [{translateX: level.interpolate({inputRange: [0, 1], outputRange: [-width, 0]})}]}]}><Sweep /></Animated.View>
    </View>
    <Text style={s.sub}>{mb(bytes)} MB / {mb(total)} MB</Text>
  </Animated.View>;
}

export function UpdateModal({updates, atHome}: {updates: AppUpdates; atHome: boolean}) {
  const {model, dismiss} = updates;
  const banner = useEntrance(atHome && model.banner && !model.modal);
  const modal = useEntrance(model.modal);
  const onDismiss = useRef(dismiss);
  onDismiss.current = dismiss;
  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => g.dy < -8 && -g.dy > Math.abs(g.dx),
    onPanResponderRelease: (_, g) => { if (g.dy < -24 || g.vy < -0.65) onDismiss.current(); },
  }), []);
  const release = model.release;
  const downloading = model.phase === 'downloading';
  const available = !!release?.updateAvailable && model.phase !== 'checking';
  const lines = releaseHighlights(release?.releaseNotes || '');
  return <>
    {banner.mounted && release && <Animated.View {...swipe.panHandlers} pointerEvents={model.banner && !model.modal ? 'auto' : 'none'}
      style={[s.banner, {opacity: banner.value, transform: [{translateY: banner.value.interpolate({inputRange: [0, 1], outputRange: [-100, 0]})}]}]}>
      <Sweep />
      <Pressable accessible={false} focusable={false} style={StyleSheet.absoluteFill} onPress={updates.open} />
      <Pressable accessibilityRole="button" accessibilityLabel={'Open GDStream v' + release.latestVersion + ' update'}
        style={s.bannerBody} onPress={updates.open}>
        <Beacon /><View style={s.copy}><Text numberOfLines={1} style={s.bannerTitle}>GDStream v{release.latestVersion} Available</Text>
          <Text numberOfLines={1} style={s.sub}>{lines[0] || 'A new release is ready to install.'}</Text></View>
      </Pressable>
      <Action label="Update" primary onPress={updates.open} />
      <Pressable focusable accessibilityRole="button" accessibilityLabel="Dismiss update" hitSlop={6} onPress={dismiss}
        style={({pressed}) => [s.close, pressed && s.focus]}><Icon name="close" size={18} color="#CED0D9" /></Pressable>
    </Animated.View>}
    {modal.mounted && <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={dismiss}>
      <View style={s.center}>
        <Animated.View style={[s.back, {opacity: modal.value}]} pointerEvents="none" />
        <Pressable accessible={false} focusable={false} style={StyleSheet.absoluteFill} onPress={downloading ? undefined : dismiss} />
        <Animated.View style={[s.card, {opacity: modal.value, transform: [{scale: modal.value.interpolate({inputRange: [0, 1], outputRange: [0.94, 1]})}]}]}>
          <View style={s.heading}><Beacon /><View style={s.copy}>
            <Text accessibilityRole="header" style={s.title}>{model.phase === 'ready' ? 'Ready to install' : 'GDStream Update'}</Text>
            {model.current !== '' && <Text style={s.version}>{'v' + model.current + (available ? '  →  v' + release.latestVersion : '')}</Text>}
          </View></View>
          {model.phase === 'checking' ? <View style={s.heading}><ActivityIndicator color="#FF465B" /><Text style={s.sub}>Checking for updates…</Text></View>
            : downloading ? <Progress percent={model.percent} bytes={model.bytes} total={model.total} />
            : model.phase === 'current' ? <Text style={s.note}>You’re running the latest version.</Text>
            : available && <>
              <ScrollView style={s.notes}>{(lines.length ? lines : ['A new GDStream release is ready.']).map((line, i) =>
                <Text key={i} style={s.note}>{line}</Text>)}</ScrollView>
              <Text style={s.sub}>{mb(release.apkSizeBytes)} MB · Android APK</Text>
            </>}
          {!!model.message && <Text accessibilityLiveRegion="polite" style={s.error}>{model.message}</Text>}
          <View style={s.actions}>
            {downloading ? <Action label="Cancel download" onPress={updates.cancel} /> : <>
              <Action label={model.phase === 'current' ? 'Done' : 'Later'} onPress={dismiss} />
              {['available', 'ready', 'error'].includes(model.phase) && <Action primary
                label={model.phase === 'ready' ? 'Install Now' : model.phase === 'error' ? 'Try again' : 'Download & Install'} onPress={updates.submit} />}
            </>}
          </View>
        </Animated.View>
      </View>
    </Modal>}
  </>;
}

const s = StyleSheet.create({
  banner: {position: 'absolute', alignSelf: 'center', top: (StatusBar.currentHeight || 18) + 8, width: '94%', maxWidth: 570, zIndex: 200,
    flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, backgroundColor: 'rgba(18,20,28,0.94)', borderRadius: 22,
    borderWidth: 1, borderColor: 'rgba(255,61,84,0.58)', elevation: 9, overflow: 'hidden'},
  bannerBody: {flexDirection: 'row', gap: 10, alignItems: 'center', flex: 1}, copy: {flex: 1, gap: 4},
  logo: {backgroundColor: '#D60C28', borderRadius: 11, width: 38, height: 38, alignItems: 'center', justifyContent: 'center'},
  dot: {position: 'absolute', right: -2, bottom: -2, backgroundColor: '#FF536A', borderColor: '#22101A', borderWidth: 2, height: 11, width: 11, borderRadius: 6},
  bannerTitle: {fontSize: 14, fontWeight: '800', color: 'white'}, sub: {color: '#B1B5C3', fontSize: 12},
  close: {padding: 5, borderRadius: 12, borderWidth: 1, borderColor: 'transparent'},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 18},
  back: {...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.65)'},
  card: {width: '100%', maxWidth: 458, maxHeight: '94%', backgroundColor: 'rgba(18,20,28,0.97)', borderColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1, borderRadius: 22, padding: 22, gap: 16}, heading: {flexDirection: 'row', alignItems: 'center', gap: 12},
  title: {fontSize: 22, fontWeight: '800', color: '#FAFAFC'}, version: {alignSelf: 'flex-start', fontSize: 12, color: '#F3CBD1',
    backgroundColor: '#33212B', paddingVertical: 3, paddingHorizontal: 10, borderRadius: 10},
  notes: {flexShrink: 1, maxHeight: 240}, note: {color: '#E0E1E7', lineHeight: 21, fontSize: 14, marginBottom: 4},
  actions: {flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8},
  action: {paddingHorizontal: 16, paddingVertical: 9, borderRadius: 99, borderWidth: 1, borderColor: '#424552', backgroundColor: '#272A34'},
  primary: {backgroundColor: '#C9102C', borderColor: '#EF4056'}, focus: {borderColor: 'white'}, actionText: {fontSize: 13, fontWeight: '800', color: 'white'},
  stats: {flexDirection: 'row', justifyContent: 'space-between'}, stat: {fontSize: 14, fontWeight: '700', color: 'white'},
  track: {height: 7, borderRadius: 8, marginVertical: 9, backgroundColor: '#30333F', overflow: 'hidden'},
  fill: {...StyleSheet.absoluteFill, backgroundColor: '#E50932'}, error: {color: '#FFABB5'},
  clip: {...StyleSheet.absoluteFill, overflow: 'hidden'}, sweep: {position: 'absolute', top: -12, bottom: -12, width: 32, backgroundColor: 'rgba(255,255,255,0.08)'},
});
