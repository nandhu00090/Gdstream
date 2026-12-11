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

export function LaunchLockup({clock}: {clock: Animated.Value}) {
  const [width, setWidth] = useState(207);
  const centerOffset = (width - 63) / 2;
  return <View accessible accessibilityRole="image" accessibilityLabel="Onyx"
    onLayout={e => setWidth(e.nativeEvent.layout.width)} style={s.lockup}>
    <Animated.View style={[s.stoneSlot, {transform: [
      {translateX: tween(clock, [320, 400, 590, 710], [centerOffset, centerOffset * 0.86, centerOffset * 0.12, 0])},
    ]}]}>
      <Animated.View pointerEvents="none" testID="impact-ring" style={[s.ring, {
        opacity: tween(clock, [0, 180, 245, 320], [0, 0, 0.65, 0]),
        transform: [{scale: tween(clock, [180, 320], [0.85, 1.22])}],
      }]} />
      <Animated.View testID="impact-stone" style={{
        opacity: tween(clock, [0, 135], [0, 1]),
        transform: [{scale: tween(clock, [0, 220, 320], [0.45, 1.08, 1])},
          {rotate: clock.interpolate({inputRange: [0, 220, 320], outputRange: ['-28deg', '2deg', '0deg'], extrapolate: 'clamp'})}],
      }}><Gemstone size={63}/></Animated.View>
    </Animated.View>
    {Array.from('NYX', (letter, index) => {
      const start = 320 + 75 * index;
      return <Animated.View key={letter} testID={'launch-letter-' + letter} style={{
        opacity: tween(clock, [start, start + 165], [0, 1]),
        transform: [{translateX: tween(clock, [start, start + 260], [-14, 0])},
          {scale: tween(clock, [start, start + 195, start + 310], [0.72, 1.06, 1])}],
      }}><Text allowFontScaling={false} style={[s.launchLetter, brandType.bold]}>{letter}</Text></Animated.View>;
    })}
  </View>;
}

const s = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: 8},
  word: {letterSpacing: -0.7, includeFontPadding: false, color: '#FAF7F8'},
  lockup: {flexDirection: 'row', direction: 'ltr', alignItems: 'center', gap: 15, paddingVertical: 32},
  stoneSlot: {width: 63, height: 63},
  ring: {position: 'absolute', left: 4, top: 4, width: 55, height: 55, borderRadius: 28,
    borderWidth: 1, borderColor: '#CB627F', borderTopColor: '#FAD2BC', borderLeftColor: '#EF9BAE'},
  launchLetter: {fontSize: 47, includeFontPadding: false, color: '#FBF9FA'},
});
