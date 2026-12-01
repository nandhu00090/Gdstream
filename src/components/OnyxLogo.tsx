import React from 'react';
import {Animated, Image, StyleSheet, Text, View} from 'react-native';

const gemstone = require('../../assets/onyx-logo.png');

type Props = {
  size: number;
  wordmark?: boolean;
  /** The splash and welcome share this one-shot timeline across session verification. */
  reveal?: Animated.Value;
};

export function OnyxLogo({size, wordmark = true, reveal}: Props) {
  // The master includes a wide studio background. Frame the stone itself at every size.
  const imageSize = Math.round(size * 1.48);
  const inset = (size - imageSize) / 2;
  const interpolate = (inputRange: number[], outputRange: number[]) =>
    reveal?.interpolate({inputRange, outputRange, extrapolate: 'clamp'});

  return <View accessible accessibilityRole="image" accessibilityLabel="Onyx"
    style={reveal ? styles.stacked : styles.row}>
    <View style={{width: size, height: size}}>
      {reveal && <Animated.View pointerEvents="none" style={[styles.halo, {
        opacity: interpolate([0, 0.5, 1], [0, 0.85, 0.42]),
      }]} />}
      <Animated.View style={[styles.frame, {width: size, height: size, borderRadius: size * 0.22},
        reveal && {opacity: interpolate([0, 0.26], [0, 1]), transform: [
          {scale: reveal.interpolate({inputRange: [0, 1], outputRange: [0.86, 1]})},
        ]}]}>
        <Image accessible={false} source={gemstone} resizeMethod="resize" fadeDuration={0}
          style={{position: 'absolute', left: inset, top: inset, width: imageSize, height: imageSize}} />
        {reveal && <Animated.View pointerEvents="none" style={[styles.sheen, {
          width: size * 0.28, height: size * 1.5, top: -size * 0.25,
          opacity: interpolate([0, 0.13, 0.26, 0.72, 0.86], [0, 0, 0.65, 0.45, 0]),
          transform: [{translateX: reveal.interpolate({
            inputRange: [0.13, 0.86], outputRange: [-size * 0.6, size * 1.25], extrapolate: 'clamp',
          })}, {rotate: '-23deg'}],
        }]} />}
      </Animated.View>
    </View>
    {wordmark && (reveal
      ? <Animated.Text style={[styles.tracked, {opacity: interpolate([0.48, 1], [0, 1])}]}>ONYX</Animated.Text>
      : <Text style={[styles.word, {fontSize: size * 0.83}]}>Onyx</Text>)}
  </View>;
}

const styles = StyleSheet.create({
  row: {alignItems: 'center', flexDirection: 'row', gap: 8},
  stacked: {alignItems: 'center', gap: 13},
  frame: {backgroundColor: '#090A0E', overflow: 'hidden'},
  halo: {position: 'absolute', top: '-40%', left: '-40%', height: '180%', width: '180%',
    backgroundImage: 'radial-gradient(ellipse at center, rgba(189,22,62,0.60), transparent 69%)'},
  sheen: {position: 'absolute',
    backgroundImage: 'linear-gradient(90deg, transparent, rgba(255,225,231,0.22), rgba(255,249,251,0.84), transparent)'},
  word: {color: '#FAF6F7', fontWeight: '700', letterSpacing: -0.7},
  tracked: {color: '#FAF6F7', fontSize: 23, fontWeight: '700', letterSpacing: 5.5, paddingLeft: 5.5},
});
