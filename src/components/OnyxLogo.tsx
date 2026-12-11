import React from 'react';
import {Animated, Image, Platform, StyleSheet, Text, View} from 'react-native';

// Android's launcher foreground is the transparent cutout of the master gemstone.
const stone = require('../../android/app/src/main/res/drawable-xxxhdpi/ic_launcher_foreground.png');
export const brandType = StyleSheet.create({
  medium: Platform.OS === 'android' ? {fontFamily: 'PlusJakartaSans-Medium'} : {fontWeight: '500'},
  semibold: Platform.OS === 'android' ? {fontFamily: 'PlusJakartaSans-SemiBold'} : {fontWeight: '600'},
  bold: Platform.OS === 'android' ? {fontFamily: 'PlusJakartaSans-Bold'} : {fontWeight: '700'},
});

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

const letters = ['N', 'Y', 'X'];
const origins = [73.2, 124.6, 175.8];

export function LaunchLockup({clock, burst}: {clock?: Animated.Value; burst?: React.ReactNode}) {
  const phase = (inputRange: number[], outputRange: number[]) => clock
    ? clock.interpolate({inputRange, outputRange, extrapolate: 'clamp'})
    : outputRange[outputRange.length - 1];
  const whip = phase([320, 385, 465, 535, 605], [72, 48, 12, -2, 0]);
  const pop = [0, 150, 250, 322, 360];
  const sweep = phase([780, 1100], [-42, 238]);

  return <View accessible accessibilityLabel="Onyx" accessibilityRole="image" style={s.lockup}>
    {burst}
    <Animated.View testID="launch-gem" style={{position: 'absolute', left: 6, top: 12,
      opacity: phase([0, 105], [0, 1]), transform: [{translateX: whip},
        {rotate: clock ? clock.interpolate({inputRange: pop, outputRange: ['-32deg','6deg','-3deg','1deg','0deg'], extrapolate: 'clamp'}) : '0deg'},
        {scaleX: phase(pop, [.42, .86, 1.18, .98, 1])}, {scaleY: phase(pop, [.42, 1.22, .84, 1.03, 1])}]}}>
      <Gemstone size={60}/>
    </Animated.View>
    <Animated.View style={{position: 'absolute', top: 0, left: 67, width: 149, height: 84,
      overflow: 'hidden', transform: [{translateX: whip}]}}>
      <Animated.View style={{flex: 1, transform: [{translateX: clock ? Animated.multiply(whip, -1) : 0}]}}>
        {letters.map((letter, i) => {
          const start = 320 + i * 60;
          const hop = [start, start + 140, start + 255, start + 340];
          return <Animated.Text key={letter} testID={'launch-letter-' + letter} allowFontScaling={false}
            style={[s.letter, brandType.bold, {left: origins[i] - 67, opacity: phase([start, start + 120], [0, 1]),
              transform: [{translateX: phase(hop, [-18, 2, 0, 0])}, {translateY: phase(hop, [14, -7, 2, 0])},
                {scaleY: phase(hop, [.8, 1.12, .96, 1])}]}]}>{letter}</Animated.Text>;
        })}
      </Animated.View>
    </Animated.View>
    {clock && <Animated.View pointerEvents="none" importantForAccessibility="no-hide-descendants"
      style={{position: 'absolute', top: 0, width: 18, height: 84, overflow: 'hidden',
        opacity: phase([780, 805, 1075, 1100], [0, .68, .68, 0]),
        transform: [{translateX: sweep}, {skewX: '-17deg'}]}}>
      {/* Undo the aperture transform so only a diagonal slice of the stationary artwork lights up. */}
      <Animated.View style={[s.lockup, {width: 18, transform: [{skewX: '17deg'}, {translateX: Animated.multiply(sweep, -1)}]}]}>
        <View style={{position: 'absolute', left: 6, top: 12}}><Gemstone size={60} tintColor="#FFE3EB"/></View>
        {letters.map((letter, i) => <Text key={letter} allowFontScaling={false}
          style={[s.letter, brandType.bold, {left: origins[i], color: '#FFC5D5'}]}>{letter}</Text>)}
      </Animated.View>
    </Animated.View>}
  </View>;
}

const s = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: 8},
  word: {letterSpacing: -0.7, includeFontPadding: false, color: '#FAF7F8'},
  lockup: {width: 216, height: 84, direction: 'ltr'},
  letter: {position: 'absolute', top: 0, height: 84, textAlignVertical: 'center', fontSize: 52, includeFontPadding: false, color: '#FFFFFF'},
});
