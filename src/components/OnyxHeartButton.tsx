import React, {useEffect, useRef} from 'react';
import {Animated, Easing, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {glass, GlassFinish, GlassPressable, nativeMotion, useGlassFeedback, useReducedMotion, type CatalogButton} from './OnyxGlass';
import {onyxHaptics} from '../utils/onyxHaptics';

const ruby = 'linear-gradient(150deg, #9F1239, #E11D48)';

function ListMark({saved, reduced}: {saved: boolean; reduced: boolean}) {
  const phase = useRef(new Animated.Value(saved ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) { phase.setValue(saved ? 1 : 0); return; }
    const turn = Animated.timing(phase, {...nativeMotion, toValue: saved ? 1 : 0, duration: 180});
    turn.start();
    return () => turn.stop();
  }, [phase, saved, reduced]);
  const tween = (a: number, b: number) => phase.interpolate({inputRange: [0, 1], outputRange: [a, b]});
  return <View style={s.confirm}>
    <Animated.View style={[s.stroke, {transform: [{translateX: tween(0, -2)}, {translateY: tween(0, 1)},
      {rotate: phase.interpolate({inputRange: [0, 1], outputRange: ['0deg', '45deg']})}, {scaleX: tween(1, .55)}]}]}/>
    <Animated.View style={[s.stroke, {transform: [{translateX: tween(0, 1)},
      {rotate: phase.interpolate({inputRange: [0, 1], outputRange: ['-90deg', '-45deg']})}]}]}/>
  </View>;
}

function HeartBurst({phase}: {phase: Animated.Value}) {
  const opacity = phase.interpolate({inputRange: [0, .16, .55, 1], outputRange: [0, 1, .8, 0]});
  const radius = phase.interpolate({inputRange: [0, 1], outputRange: [.5, 2.25]});
  return <Animated.View pointerEvents="none" testID="heart-burst" style={[StyleSheet.absoluteFill, {opacity}]}>
    <Animated.View style={[s.ring, {transform: [{scale: radius}]}]}/>

  </Animated.View>;
}

export function OnyxHeartButton({saved, onToggle, Button, buttonId}: {
  saved: boolean; onToggle: () => void; Button: CatalogButton; buttonId: string;
}) {
  const reduced = useReducedMotion();
  const feedback = useGlassFeedback(reduced);
  const pulse = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    pulse.setValue(0);
    pop.setValue(1);
    return () => { pulse.stopAnimation(); pop.stopAnimation(); };
  }, [pulse, pop, reduced]);
  function animateHeart(adding: boolean) {
    if (reduced) return;
    pulse.setValue(0);
    if (adding) Animated.timing(pulse, {...nativeMotion, toValue: 1, duration: 320, easing: Easing.out(Easing.quad)}).start();
    const snap = (toValue: number) => Animated.timing(pop, {...nativeMotion, toValue, duration: 95, easing: Easing.out(Easing.quad)});
    Animated.sequence([
      ...(adding ? [snap(1.28)] : []), snap(adding ? .94 : .88),
      Animated.spring(pop, {...nativeMotion, toValue: 1, stiffness: 460, damping: 21, mass: .5}),
    ]).start();
  }
  return <View style={glass.slot}>
    <Animated.View style={[s.fill, {transform: [{scale: feedback.scale}]}]}>
      <Button catalog Component={GlassPressable} focusId={buttonId} style={glass.tile} focusedStyle={glass.focus}
        accessibilityRole="button" accessibilityLabel="My List"
        accessibilityState={{selected: saved}} onPressIn={feedback.press} onPressOut={feedback.release}
        onPress={() => {
          if (saved) onyxHaptics.tick();
          else onyxHaptics.impact();
          animateHeart(!saved);
          onToggle();
        }}>
        <GlassFinish active={saved} gradient={ruby} reduced={reduced}/>
        <View style={s.heart} pointerEvents="none">
          {!reduced && <HeartBurst phase={pulse}/>}
          <Animated.View style={{transform: [{scale: pop}]}}>
            <Icon name={saved ? 'favorite' : 'favorite-border'} size={20} color={saved ? '#FFFFFF' : '#FB7185'}/>
          </Animated.View>
          <ListMark saved={saved} reduced={reduced}/>
        </View>
        <Text numberOfLines={1} style={glass.label}>My List</Text>
      </Button>
    </Animated.View>
  </View>;
}

const s = StyleSheet.create({
  heart: {width: 20, height: 20},
  ring: {...StyleSheet.absoluteFill, borderRadius: 10, borderWidth: 1, borderColor: '#FB4169'},
  stroke: {position: 'absolute', width: 7, height: 1.5, backgroundColor: '#07080C', borderRadius: 1},
  confirm: {position: 'absolute', top: -3, right: -7, width: 12, height: 12, borderRadius: 6,
    alignItems: 'center', justifyContent: 'center', backgroundColor: 'white'},
  fill: {flexGrow: 1},
});
