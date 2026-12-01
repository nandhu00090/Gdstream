import React, {useEffect, useRef} from 'react';
import {Animated, Easing, StyleSheet, View} from 'react-native';
import {useIsAppActive} from '../../LoadingAnimations';
import {tween} from './OnyxLogo';

const dust = Array.from({length: 14}, (_, i) => ({
  left: 4 + (i * 37) % 91, top: 10 + (i * 23) % 80,
  size: i % 3 === 0 ? 2.4 : 1.5, turn: 0.24 + (i % 6) * 0.09,
  color: i % 3 === 1 ? '#CE5A69' : '#E2AC72',
}));

export const TheatreBackdrop = React.memo(function TheatreBackdrop() {
  const clock = useRef(new Animated.Value(0)).current;
  const active = useIsAppActive();
  useEffect(() => {
    if (!active) return;
    const sweep = Animated.loop(Animated.timing(clock, {toValue: 1, duration: 9200,
      easing: Easing.inOut(Easing.sin), useNativeDriver: true, isInteraction: false}));
    sweep.start();
    return () => sweep.stop();
  }, [active, clock]);
  return <View testID="theatre-backdrop" pointerEvents="none" importantForAccessibility="no-hide-descendants" style={s.stage}>
    <Animated.View style={[s.beam, {transform: [
      {translateX: tween(clock, [0, 0.5, 1], [-45, 45, -45])}, {rotate: '-28deg'},
    ]}]} />
    {dust.map((m, i) => <Animated.View key={i} style={[s.mote, {
      left: `${m.left}%`, top: `${m.top}%`, width: m.size, height: m.size, backgroundColor: m.color,
      opacity: tween(clock, [0, m.turn, 1], [0.14, 0.44, 0.14]),
      transform: [{translateY: tween(clock, [0, m.turn, 1], [0, -12 - i, 0])},
        {translateX: tween(clock, [0, m.turn, 1], [0, i % 2 ? -10 : 12, 0])}],
    }]} />)}
  </View>;
});

const s = StyleSheet.create({
  stage: {...StyleSheet.absoluteFill, overflow: 'hidden', backgroundColor: '#060608'},
  beam: {position: 'absolute', top: '-40%', left: '8%', height: '180%', width: '80%',
    backgroundImage: 'linear-gradient(90deg, transparent, rgba(114,72,75,0.035), rgba(171,126,111,0.12), rgba(127,83,97,0.055), transparent)'},
  mote: {position: 'absolute', borderRadius: 2},
});
