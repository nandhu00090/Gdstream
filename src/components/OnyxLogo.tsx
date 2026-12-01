import React, {useEffect, useRef} from 'react';
import {Animated, Easing, Image, Platform, StyleSheet, Text, View} from 'react-native';

// Android's launcher foreground is the transparent cutout of the master gemstone.
const stone = require('../../android/app/src/main/res/drawable-xxxhdpi/ic_launcher_foreground.png');
export const brandType = StyleSheet.create({
  medium: Platform.OS === 'android' ? {fontFamily: 'PlusJakartaSans-Medium'} : {fontWeight: '500'},
  semibold: Platform.OS === 'android' ? {fontFamily: 'PlusJakartaSans-SemiBold'} : {fontWeight: '600'},
  bold: Platform.OS === 'android' ? {fontFamily: 'PlusJakartaSans-Bold'} : {fontWeight: '700'},
});

export function tween(clock: Animated.Value, inputRange: number[], outputRange: number[]) {
  return clock.interpolate({inputRange, outputRange, extrapolate: 'clamp'});
}

function Gemstone({size}: {size: number}) {
  // The emblem occupies the central 248 units of the 432-unit adaptive icon canvas.
  const canvas = size * 432 / 248;
  return <View style={{width: size, height: size}}>
    <Image accessible={false} fadeDuration={0} source={stone}
      style={{position: 'absolute', width: canvas, height: canvas, left: (size - canvas) / 2, top: (size - canvas) / 2}} />
  </View>;
}

export function OnyxLogo({size, wordmark = true}: {size: number; wordmark?: boolean}) {
  return <View accessible accessibilityRole="image" accessibilityLabel="Onyx" style={s.row}>
    <Gemstone size={size} />
    {wordmark && <Text style={[s.word, brandType.bold, {fontSize: size * 0.83}]}>Onyx</Text>}
  </View>;
}

export function LaunchLockup({clock, dissolve}: {clock: Animated.Value; dissolve: Animated.Value}) {
  // Fixed optical slots keep the gemstone centered alone and the finished lockup centered as a unit.
  const lettersWidth = 144;
  return <Animated.View accessible accessibilityRole="image" accessibilityLabel="Onyx" style={[s.lockup, {
    opacity: tween(dissolve, [0, 1], [1, 0]), transform: [{scale: tween(dissolve, [0, 1], [1, 1.03])}],
  }]}>
    <Animated.View style={{transform: [{translateX: tween(clock, [400, 470, 760, 950], [lettersWidth / 2, 68, 9, 0])},
      {scale: tween(clock, [0, 270, 400], [0.82, 0.99, 1])}], opacity: tween(clock, [0, 230], [0, 1])}}>
      <Animated.View style={[s.halo, {opacity: tween(clock, [0, 235, 400, 950], [0, 0.84, 0.57, 0.38])}]} />
      <Gemstone size={63} />
    </Animated.View>
    <View style={[s.letters, {width: lettersWidth}]}>
      {Array.from('NYX', (letter, i) => {
        const start = 435 + 84 * i;
        return <Animated.Text key={letter} allowFontScaling={false} style={[s.launchLetter, brandType.bold, {
          opacity: tween(clock, [start, start + 245], [0, 1]),
          transform: [{translateX: tween(clock, [start, start + 290], [13, 0])}],
        }]}>{letter}</Animated.Text>;
      })}
    </View>
  </Animated.View>;
}

export const HeaderWordmark = React.memo(function HeaderWordmark({loading, visible}: {loading: boolean; visible: boolean}) {
  const wave = useRef(new Animated.Value(0)).current;
  const heat = useRef(new Animated.Value(0)).current;
  const loop = useRef<Animated.CompositeAnimation | null>(null);
  useEffect(() => {
    const stop = () => { loop.current?.stop(); loop.current = null; };
    if (!visible) { stop(); heat.setValue(0); return; }
    if (loading && !loop.current) {
      wave.setValue(0);
      loop.current = Animated.loop(Animated.timing(wave, {toValue: 1, duration: 1750, easing: Easing.linear,
        useNativeDriver: true, isInteraction: false}));
      loop.current.start();
    }
    if (!loading && !loop.current) return;
    const fade = Animated.timing(heat, {toValue: loading ? 1 : 0, duration: loading ? 220 : 400,
      useNativeDriver: true, isInteraction: false});
    fade.start(({finished}) => { if (finished && !loading) stop(); });
    return () => fade.stop();
  }, [loading, visible, heat, wave]);
  useEffect(() => () => { loop.current?.stop(); loop.current = null; }, []);
  return <View accessible accessibilityRole="image" accessibilityLabel="Onyx" style={s.row}>
    <View>
      <Animated.View pointerEvents="none" style={[s.halo, {opacity: heat}]}>
        <Animated.View style={[StyleSheet.absoluteFill, s.ember, {opacity: tween(wave, [0, 0.42, 1], [0.45, 1, 0.45])}]} />
      </Animated.View>
      <Gemstone size={28} />
    </View>
    <View style={s.letters}>
      {Array.from('Onyx', (letter, i) => {
        const peak = 0.18 + i * 0.18;
        return <View key={letter}>
          <Text style={[s.word, brandType.bold]}>{letter}</Text>
          <Animated.View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, {opacity: heat}]}>
            <Animated.Text style={[s.word, brandType.bold, s.ruby, {
              opacity: tween(wave, [peak - 0.17, peak, peak + 0.25], [0, 0.98, 0]),
            }]}>{letter}</Animated.Text>
            <Animated.Text style={[StyleSheet.absoluteFill, s.word, brandType.bold, s.amber, {
              opacity: tween(wave, [peak - 0.07, peak + 0.06, peak + 0.18], [0, 1, 0]),
            }]}>{letter}</Animated.Text>
          </Animated.View>
        </View>;
      })}
    </View>
  </View>;
});

const s = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: 8},
  letters: {flexDirection: 'row', alignItems: 'center'},
  word: {fontSize: 23, letterSpacing: -0.7, includeFontPadding: false, color: '#FAF7F8'},
  lockup: {flexDirection: 'row', alignItems: 'center'},
  launchLetter: {width: 48, textAlign: 'right', fontSize: 47, letterSpacing: 2, includeFontPadding: false, color: '#FBF9FA'},
  halo: {position: 'absolute', top: '-70%', left: '-70%', width: '240%', height: '240%',
    backgroundImage: 'radial-gradient(ellipse at center, rgba(180,21,54,0.50), transparent 70%)'},
  ember: {backgroundImage: 'radial-gradient(ellipse at center, rgba(244,84,55,0.48), transparent 63%)'},
  ruby: {color: '#E95670'}, amber: {color: '#FFC38C'},
});
