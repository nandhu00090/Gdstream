import React, {useState} from 'react';
import {Animated, Image, Platform, StyleSheet, Text, View} from 'react-native';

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

export function Gemstone({size, tintColor}: {size: number; tintColor?: string}) {
  // The emblem occupies the central 248 units of the 432-unit adaptive icon canvas.
  const canvas = size * 432 / 248;
  return <View style={{width: size, height: size}}>
    <Image accessible={false} fadeDuration={0} source={stone}
      style={{tintColor, position: 'absolute', width: canvas, height: canvas, left: (size - canvas) / 2, top: (size - canvas) / 2}} />
  </View>;
}

export function OnyxLogo({size, wordmark = true}: {size: number; wordmark?: boolean}) {
  return <View accessible accessibilityRole="image" accessibilityLabel="Onyx" style={s.row}>
    <Gemstone size={size} />
    {wordmark && <Text style={[s.word, brandType.bold, {fontSize: size * 0.83}]}>Onyx</Text>}
  </View>;
}

export function LaunchLockup({clock, dissolve}: {clock: Animated.Value; dissolve: Animated.Value}) {
  const [width, setWidth] = useState(207);
  const origin = (width - 63) / 2;
  const impact = 270; // Downbeat of the startup cue, in milliseconds.
  return <Animated.View accessible accessibilityRole="image" accessibilityLabel="Onyx"
    onLayout={e => setWidth(e.nativeEvent.layout.width)} style={[s.lockup, {
      opacity: tween(dissolve, [0, 1], [1, 0]), transform: [{scale: tween(dissolve, [0, 1], [1, 1.03])}],
    }]}>
    <View style={s.stoneSlot}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, {transform: [{translateX: origin}]}]}>
        <Animated.View testID="impact-ring" style={[s.ring, {
          opacity: tween(clock, [impact - 14, impact, 510], [0, 0.7, 0]),
          transform: [{scale: tween(clock, [impact, 510], [0.6, 2.1])}],
        }]} />
        {Array.from({length: 7}, (_, i) => {
          const angle = i * 2 * Math.PI / 7 - 0.85;
          const radius = 42 + i % 3 * 6;
          return <Animated.View key={i} style={[s.spark, {backgroundColor: i % 2 ? '#EB697F' : '#EFBA86',
            opacity: tween(clock, [impact - 1, impact + 12, 420 + i * 12], [0, 0.92, 0]),
            transform: [{translateX: tween(clock, [impact, 488], [16 * Math.cos(angle), radius * Math.cos(angle)])},
              {translateY: tween(clock, [impact, 488], [16 * Math.sin(angle), radius * Math.sin(angle)])},
              {rotate: `${angle}rad`}],
          }]} />;
        })}
      </View>
      <Animated.View testID="impact-stone" style={{opacity: tween(clock, [0, 140], [0, 1]),
        transform: [{translateX: tween(clock, [330, 420, 720, 880], [origin, origin * 0.95, origin * 0.09, 0])},
          {translateY: tween(clock, [0, impact, 355], [-16, 1, 0])},
          {scale: tween(clock, [0, impact, 355], [1.35, 0.96, 1])},
          {rotate: clock.interpolate({inputRange: [0, impact, 355], outputRange: ['-8deg', '2deg', '0deg'], extrapolate: 'clamp'})}]}}>
        <Gemstone size={63} />
      </Animated.View>
    </View>
    {Array.from('NYX', (letter, i) => {
      const start = 395 + 95 * i;
      return <Animated.View key={letter} style={{opacity: tween(clock, [start, start + 190], [0, 1]),
        transform: [{translateX: tween(clock, [start, start + 255], [12, 0])}]}}>
        <Text allowFontScaling={false} style={[s.launchLetter, brandType.bold]}>{letter}</Text>
        <Animated.Text accessible={false} allowFontScaling={false} style={[StyleSheet.absoluteFill, s.launchLetter, brandType.bold, s.ignite,
          {opacity: tween(clock, [start, start + 75, start + 335], [0, 1, 0])}]}>{letter}</Animated.Text>
      </Animated.View>;
    })}
  </Animated.View>;
}

const s = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: 8},
  word: {letterSpacing: -0.7, includeFontPadding: false, color: '#FAF7F8'},
  lockup: {flexDirection: 'row', direction: 'ltr', alignItems: 'center', gap: 15, paddingVertical: 32},
  stoneSlot: {width: 63, height: 63},
  ring: {position: 'absolute', left: 4, top: 4, width: 55, height: 55, borderRadius: 28,
    borderWidth: 1, borderColor: '#CB627F', borderTopColor: '#FAD2BC', borderLeftColor: '#EF9BAE'},
  spark: {position: 'absolute', left: 29, top: 30, height: 2, width: 5, borderRadius: 1},
  launchLetter: {fontSize: 47, includeFontPadding: false, color: '#FBF9FA'},
  ignite: {color: '#FBD5A5', textShadowColor: '#A74853', textShadowRadius: 2},
});
