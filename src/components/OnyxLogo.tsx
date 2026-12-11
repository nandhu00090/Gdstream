import React from 'react';
import {Image, Platform, StyleSheet, Text, View} from 'react-native';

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

// Same 216 x 84 canvas and glyph origins as the bundled 1080 x 420 composition.
export function LaunchLockup() {
  return <View accessible accessibilityLabel="Onyx" accessibilityRole="image" style={s.lockup}>
    <View style={{position: 'absolute', left: 6, top: 12}}><Gemstone size={60}/></View>
    {['N', 'Y', 'X'].map((letter, i) => <Text key={letter} allowFontScaling={false}
      style={[s.letter, brandType.bold, {left: [73.2, 124.6, 175.8][i]}]}>{letter}</Text>)}
  </View>;
}

const s = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: 8},
  word: {letterSpacing: -0.7, includeFontPadding: false, color: '#FAF7F8'},
  lockup: {width: 216, height: 84, direction: 'ltr'},
  letter: {position: 'absolute', top: 0, height: 84, textAlignVertical: 'center', fontSize: 52, includeFontPadding: false, color: '#FFFFFF'},
});
