import React, {useEffect, useRef} from 'react';
import {Animated, Easing, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {CrystalSparkles, glass, GlassFinish, GlassPressable, nativeMotion, useGlassFeedback, useReducedMotion, type CatalogButton} from './OnyxGlass';
import {onyxHaptics} from '../utils/onyxHaptics';

type DownloadTask = {status: 'downloading' | 'paused' | 'completed' | 'error'; progress: number};
const diameter = 34, radius = diameter / 2;
const emerald = 'linear-gradient(145deg, #065F46, #087354 65%, #10B981)';

// Rotate two masked semicircles. Only transforms are animated, including across the 50% seam.
function Orbit({value, reduced, paused}: {value: number; reduced: boolean; paused: boolean}) {
  const progress = useRef(new Animated.Value(value)).current;
  const glow = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) { progress.setValue(value); return; }
    const move = Animated.timing(progress, {...nativeMotion, toValue: value, duration: 180});
    move.start();
    return () => move.stop();
  }, [progress, value, reduced]);
  useEffect(() => {
    if (paused || reduced) { glow.setValue(0); return; }
    glow.setValue(0);
    const pulse = Animated.loop(Animated.timing(glow, {...nativeMotion, toValue: 1, duration: 1840, easing: Easing.linear}));
    pulse.start();
    return () => pulse.stop();
  }, [reduced, paused, glow]);
  return <View accessible={false} style={s.orbit} testID="download-orbit">
    <Animated.View style={[s.condensation, {opacity: glow.interpolate({inputRange: [0, .5, 1], outputRange: [0.2, .75, 0.2]})}]}/>
    <View style={[s.circle, s.track]}/>
    {[true, false].map(right => <View key={String(right)} style={[s.half, {left: right ? radius : 0}]}>
      <Animated.View style={[s.rotor, {left: right ? -radius : 0, transform: [{rotate: progress.interpolate({
        inputRange: right ? [0, 50] : [50, 100], outputRange: ['0deg', '180deg'], extrapolate: 'clamp'})}]}]}>
        <View style={[s.half, {left: right ? 0 : radius}]}>
          <View style={[s.circle, s.arc, {left: right ? 0 : -radius}]}/>
        </View>
      </Animated.View>
    </View>)}
    {paused ? <Icon name="pause" size={15} color="#FFFFFF"/> : <Text style={s.percent}>{value + '%'}</Text>}
  </View>;
}

function SavedCheck({draw, reduced}: {draw: boolean; reduced: boolean}) {
  const animateEntry = useRef(draw && !reduced).current;
  const stroke = useRef(new Animated.Value(animateEntry ? 0 : 1)).current;
  useEffect(() => {
    if (!animateEntry || reduced) { stroke.setValue(1); return; }
    const trace = Animated.timing(stroke, {...nativeMotion, toValue: 1, duration: 230});
    trace.start();
    return () => trace.stop();
  }, [animateEntry, reduced, stroke]);
  return <View style={s.check}>{[true, false].map(first =>
    <View key={String(first)} style={[s.pen, first ? s.short : s.long]}>
      <Animated.View style={[s.ink, {transform: [{scaleX: stroke.interpolate({
        inputRange: first ? [0, .38] : [.38, 1], outputRange: [0, 1], extrapolate: 'clamp'})}]}]}/>
    </View>)}</View>;
}

export function OnyxDownloadButton({task, disabled, Button, buttonId, onPress}: {
  task?: DownloadTask; disabled: boolean; Button: CatalogButton; buttonId: string; onPress: () => void;
}) {
  const reduced = useReducedMotion();
  const feedback = useGlassFeedback(reduced);
  const saved = task?.status === 'completed';
  const status = task?.status;
  const previous = useRef(status);
  const lastPress = useRef(-Infinity);
  const enteredSaved = saved && previous.current !== 'completed';
  const celebrate = feedback.celebrate;
  useEffect(() => {
    if (status === 'downloading' && previous.current !== status && Date.now() - lastPress.current > 500) onyxHaptics.impact();
    if (status === 'completed' && previous.current !== status) {
      celebrate();
      if (previous.current) onyxHaptics.confirm();
    }
    previous.current = status;
  }, [status, celebrate]);
  const active = task?.status === 'downloading';
  const inProgress = active || status === 'paused';
  const glyph = saved ? 'check' : inProgress ? 'ring' : 'arrow';
  const entrance = useRef(new Animated.Value(1)).current;
  const lastGlyph = useRef(glyph);
  React.useLayoutEffect(() => {
    const changed = glyph !== lastGlyph.current;
    lastGlyph.current = glyph;
    if (!changed || reduced) { entrance.setValue(1); return; }
    entrance.setValue(0);
    const transition = Animated.timing(entrance, {...nativeMotion, duration: 150, toValue: 1});
    transition.start();
    return () => transition.stop();
  }, [entrance, glyph, reduced]);
  const percent = task && Number.isFinite(task.progress) ? Math.max(0, Math.min(99, Math.floor(task.progress))) : 0;
  const label = saved ? 'Saved' : active ? 'Downloading' : task?.status === 'paused' ? 'Paused' : task?.status === 'error' ? 'Failed' : 'Download';
  return <Animated.View style={[glass.slot, {opacity: disabled ? .45 : 1, transform: [{scale: feedback.scale}]}]}>
    <Button catalog Component={GlassPressable} focusId={buttonId} style={glass.tile} focusedStyle={glass.focus}
      accessibilityRole="button" accessibilityLabel={active ? 'Downloading, ' + percent + '%' : label}
      accessibilityHint={task ? 'Open Downloads' : undefined}
      disabled={disabled} onPressIn={feedback.press} onPressOut={feedback.release} onPress={() => {
        lastPress.current = Date.now();
        onyxHaptics.tick();
        onPress();
      }}>
      <GlassFinish active={saved} gradient={emerald} reduced={reduced}/>
      <Animated.View style={[s.glyph, {
        transform: [{scale: entrance.interpolate({inputRange: [0, 1], outputRange: [.8, 1]})}],
        opacity: entrance.interpolate({inputRange: [0, 1], outputRange: [.45, 1]}),
      }]}>
        {inProgress ? <Orbit value={percent} paused={!active} reduced={reduced}/> :
          saved ? <SavedCheck draw={enteredSaved} reduced={reduced}/> :
          <Icon name={status === 'error' ? 'error-outline' : 'file-download'} size={20} color="#FFFFFF"/>}
      </Animated.View>
      <Text style={glass.label} adjustsFontSizeToFit numberOfLines={1}>{label}</Text>
    </Button>
    {!reduced && <CrystalSparkles phase={feedback.crystals}/>}
  </Animated.View>;
}

const s = StyleSheet.create({
  glyph: {width: diameter, height: diameter, alignItems: 'center', justifyContent: 'center'},
  orbit: {width: diameter, height: diameter, alignItems: 'center', justifyContent: 'center'},
  rotor: {position: 'absolute', width: diameter, height: diameter},
  half: {position: 'absolute', width: radius, height: diameter, overflow: 'hidden'},
  circle: {position: 'absolute', top: 0, width: diameter, height: diameter, borderRadius: radius, borderWidth: 2},
  track: {borderColor: '#FFFFFF20'}, arc: {borderColor: '#FF839B', borderTopColor: '#FFF4F7', borderBottomColor: '#E11D48'},
  percent: {color: '#FFFFFF', fontFamily: 'PlusJakartaSans-Bold', fontVariant: ['tabular-nums'], fontSize: 9},
  condensation: {position: 'absolute', bottom: -1, width: 18, height: 3, borderRadius: 4, backgroundColor: '#E11D48'},
  check: {width: 22, height: 20}, pen: {position: 'absolute', height: 2.5, transformOrigin: 'left center'},
  short: {left: 2, top: 10, width: 7, transform: [{rotate: '45deg'}]}, long: {left: 6.5, top: 15, width: 16, transform: [{rotate: '-45deg'}]},
  ink: {width: '100%', height: '100%', borderRadius: 2, backgroundColor: '#FFFFFF', transformOrigin: 'left center'},
});
