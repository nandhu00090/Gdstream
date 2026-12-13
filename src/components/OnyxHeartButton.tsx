import React, {useEffect, useRef} from 'react';
import {Animated, Easing, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {glass, GlassFinish, GlassPressable, nativeMotion, useGlassFeedback, useReducedMotion, type CatalogButton} from './OnyxGlass';
import {onyxHaptics} from '../utils/onyxHaptics';

const ruby = 'linear-gradient(150deg, #9F1239, #E11D48)';

const rays = Array.from({length: 6}, (_, i) => {
  const angle = i * Math.PI / 3;
  return {x: Math.cos(angle) * 26, y: Math.sin(angle) * 24};
});

function HeartBurst({phase}: {phase: Animated.Value}) {
  const opacity = phase.interpolate({inputRange: [0, .16, .55, 1], outputRange: [0, 1, .8, 0]});
  const radius = phase.interpolate({inputRange: [0, 1], outputRange: [.5, 2.25]});
  return <Animated.View pointerEvents="none" testID="heart-burst" style={[StyleSheet.absoluteFill, {opacity}]}>
    <Animated.View style={[s.ring, {transform: [{scale: radius}]}]}/>
    {rays.map(({x, y}, i) => <Animated.View key={i} style={[s.spark, {
      backgroundColor: i % 2 ? '#FB7185' : '#E11D48',
      transform: [
        {translateX: phase.interpolate({inputRange: [0, 1], outputRange: [x * .3, x]})},
        {translateY: phase.interpolate({inputRange: [0, 1], outputRange: [y * .3, y]})},
        {scale: phase.interpolate({inputRange: [0, .35, 1], outputRange: [.4, 1, .2]})},
      ],
    }]}/>)}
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
        </View>
        <Text numberOfLines={1} style={glass.label}>My List</Text>
      </Button>
    </Animated.View>
  </View>;
}

const s = StyleSheet.create({
  heart: {width: 20, height: 20},
  ring: {...StyleSheet.absoluteFill, borderRadius: 10, borderWidth: 1, borderColor: '#FB4169'},
  spark: {position: 'absolute', top: 8, left: 8, width: 4, height: 4, borderRadius: 2},
  fill: {flexGrow: 1},
});
