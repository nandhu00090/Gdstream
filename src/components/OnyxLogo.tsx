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
const origins = [75, 124.6, 175.8];

const maskLeft = 74; // The settled gem ends at 66dp. Keep the same gutter throughout the whip.
export const launchSize = {width: 216, height: 84};

function StarGlint({clock, start, duration, size, corner = false, left, top}: {
  clock: Animated.Value; start: number; duration: number; size: number; corner?: boolean; left?: number; top: number;
}) {
  const pulse = (outputRange: number[]) => clock.interpolate({
    inputRange: [start, start + duration * .32, start + duration], outputRange, extrapolate: 'clamp',
  });
  return <Animated.View pointerEvents="none" testID={corner ? 'launch-x-glint' : undefined}
    style={{position: 'absolute', left, right: corner ? -size / 2 : undefined, top, width: size, height: size,
      opacity: pulse([0, 1, 0]), transform: [{scale: pulse([0, 1.2, 0])},
        {rotate: clock.interpolate({inputRange: [start, start + duration], outputRange: ['0deg', '45deg'], extrapolate: 'clamp'})}]}}>
    <Text allowFontScaling={false} style={{color: '#FFFFFF', fontSize: size * .85, lineHeight: size, textAlign: 'center',
      includeFontPadding: false, textShadowColor: '#FF4D6D', textShadowRadius: 3, textShadowOffset: {width: 0, height: 0}}}>✦</Text>
  </Animated.View>;
}

export function LaunchLockup({clock, burst}: {clock?: Animated.Value; burst?: React.ReactNode}) {
  const phase = (inputRange: number[], outputRange: number[]) => clock
    ? clock.interpolate({inputRange, outputRange, extrapolate: 'clamp'})
    : outputRange[outputRange.length - 1];
  const whip = phase([320, 385, 465, 535, 605], [72, 48, 12, -2, 0]);
  const pop = [0, 145, 275, 308, 360];
  // Track the stretched outer edge too, including the charge just before liftoff.
  const gate = clock ? Animated.add(whip, phase(pop, [0, 4, 8, 8, 0])) : 0;

  return <View accessible accessibilityLabel="Onyx" accessibilityRole="image" style={s.lockup}>
    {burst}
    <Animated.View testID="launch-gem" style={{position: 'absolute', left: 6, top: 12,
      opacity: phase([0, 105], [0, 1]), transform: [{translateX: whip},
        {rotate: clock ? clock.interpolate({inputRange: pop, outputRange: ['-32deg','6deg','-3deg','-3deg','0deg'], extrapolate: 'clamp'}) : '0deg'},
        {scaleX: phase(pop, [.4, 1.12, 1.24, 1.24, 1])}, {scaleY: phase(pop, [.4, 1.18, .72, .72, 1])}]}}>
      <Gemstone size={60}/>
    </Animated.View>
    <Animated.View testID="launch-letter-mask" style={{position: 'absolute', top: 0, left: maskLeft, width: 166, height: 84,
      overflow: 'hidden', transform: [{translateX: gate}]}}>
      <Animated.View style={{flex: 1, transform: [{translateX: clock ? Animated.multiply(gate, -1) : 0}]}}>
        {letters.map((letter, i) => {
          const start = 320 + i * 60;
          const hop = [start, start + 140, start + 255, start + 340];
          // Two 75 ms beats per reflection. X returns to white at the 960 ms corner glint.
          const blush = 660 + i * 75;
          const color = clock ? clock.interpolate({inputRange: [blush, blush + 75, blush + 150],
            outputRange: ['#FFFFFF', '#FF6B8A', '#FFFFFF'], extrapolate: 'clamp'}) : '#FFFFFF';
          return <Animated.View key={letter} testID={'launch-letter-' + letter}
            style={{position: 'absolute', top: 0, left: origins[i] - maskLeft, opacity: phase([start, start + 120], [0, 1]),
              transform: [{translateX: phase(hop, [-18, 2, 0, 0])}, {translateY: phase(hop, [14, -7, 2, 0])},
                {scaleY: phase(hop, [.8, 1.12, .96, 1])}]}}>
            <Animated.Text allowFontScaling={false} style={[s.letter, brandType.bold, {color}]}>{letter}</Animated.Text>
            {clock && letter === 'X' && <StarGlint clock={clock} start={960} duration={260} size={26} top={9} corner/>}
          </Animated.View>;
        })}
      </Animated.View>
    </Animated.View>
    {clock && <>
      <StarGlint clock={clock} start={820} duration={160} size={13} left={70} top={58}/>
      <StarGlint clock={clock} start={895} duration={175} size={16} left={139} top={9}/>
    </>}
  </View>;
}
const s = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: 8},
  word: {letterSpacing: -0.7, includeFontPadding: false, color: '#FAF7F8'},
  lockup: {...launchSize, direction: 'ltr'},
  letter: {height: 84, textAlignVertical: 'center', fontSize: 52, includeFontPadding: false, color: '#FFFFFF'},
});
