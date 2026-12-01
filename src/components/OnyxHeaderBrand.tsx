import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, StyleSheet, View, type LayoutRectangle} from 'react-native';
import LottieView from 'lottie-react-native';
import flame from '../../assets/onyx-flame.json';
import {brandType, Gemstone, tween} from './OnyxLogo';
import {contacts, diveImpact, flameFlight, lapMs, settleMs, type Point} from './flameHop';

const letters = Array.from('Onyx');
const white = '#FAF7F8';

function Flame() {
  return <LottieView source={flame} autoPlay loop hardwareAccelerationAndroid={true} renderMode="HARDWARE"
    resizeMode="contain" style={StyleSheet.absoluteFill} />;
}

export const OnyxHeaderBrand = React.memo(function OnyxHeaderBrand({loading, visible}: {loading: boolean; visible: boolean}) {
  const [bounds, setBounds] = useState<(LayoutRectangle | undefined)[]>(() => Array(5).fill(undefined));
  const [mode, setMode] = useState<'idle' | 'hopping' | 'returning'>('idle');
  const clock = useRef(new Animated.Value(0)).current;
  const dive = useRef(new Animated.Value(0)).current;
  const record = useCallback((i: number, box: LayoutRectangle) => setBounds(previous => {
    const old = previous[i];
    if (old && old.x === box.x && old.y === box.y && old.width === box.width && old.height === box.height) return previous;
    const next = previous.slice(); next[i] = box; return next;
  }), []);
  const geometry = useMemo(() => {
    if (bounds.some(b => !b || !b.width || !b.height)) return null;
    const [home, ...targets] = bounds.map((b, i) => ({
      x: b!.x + b!.width / 2,
      y: b!.y + b!.height * (i === 0 ? 0.5 : i === 1 ? 0.17 : 0.32),
    }));
    return {home, targets, flight: flameFlight(home, targets)};
  }, [bounds]);

  useEffect(() => {
    if (!visible || !geometry) setMode('idle');
    else if (loading && mode === 'idle') setMode('hopping');
    else if (!loading && mode === 'hopping') setMode('returning');
  }, [loading, visible, geometry, mode]);

  useEffect(() => {
    if (mode === 'idle') { clock.setValue(0); dive.setValue(0); return; }
    if (mode === 'returning') {
      // The native lap stopped at its actual position. Blend that point back to the icon over one short arc.
      const land = Animated.timing(dive, {toValue: 1, duration: settleMs, easing: Easing.linear,
        useNativeDriver: true, isInteraction: false});
      land.start(({finished}) => { if (finished) setMode('idle'); });
      return () => land.stop();
    }
    clock.setValue(0);
    dive.setValue(0);
    const lap = Animated.loop(Animated.timing(clock, {toValue: lapMs, duration: lapMs, easing: Easing.linear,
      useNativeDriver: true, isInteraction: false}));
    lap.start();
    return () => lap.stop();
  }, [mode, clock, dive]);

  const moving = visible && geometry !== null && mode !== 'idle';
  return <BrandArtwork moving={moving} geometry={geometry} clock={clock} dive={dive} record={record} />;
});

// Keep the native motion graph attached when a refresh ends mid-hop.
const BrandArtwork = React.memo(function BrandArtwork({moving, geometry, clock, dive, record}: {
  moving: boolean; geometry: {home: Point; targets: Point[]; flight: ReturnType<typeof flameFlight>} | null;
  clock: Animated.Value; dive: Animated.Value; record: (i: number, box: LayoutRectangle) => void;
}) {
  const away = tween(dive, [0, 0.76, 1], [1, 0, 0]);
  const kick = Animated.add(Animated.multiply(away, tween(clock, [diveImpact - 1, diveImpact + 28, lapMs], [0, 1, 0])),
    tween(dive, [0.75, 0.83, 1], [0, 1, 0]));

  function flames() {
    if (!geometry || !moving) return null;
    const {home, targets, flight} = geometry;
    const x = tween(clock, flight.times, flight.xs);
    const y = tween(clock, flight.times, flight.ys);
    const returnX = Animated.add(home.x, Animated.multiply(away, Animated.subtract(x, home.x)));
    const returnY = Animated.add(Animated.add(home.y, Animated.multiply(away, Animated.subtract(y, home.y))),
      tween(dive, [0, 0.19, 0.38, 0.57, 0.76, 1], [0, -5.25, -7, -5.25, 0, 0]));
    const squashTimes = contacts.flatMap(t => [t - 40, t, t + 40, t + 90, t + 130]);
    const squash = Animated.multiply(away, tween(clock, squashTimes, contacts.flatMap(() => [0, 0, 1, -0.3, 0])));
    const flareTimes = contacts.flatMap(t => [t - 1, t, t + 30, t + 90, t + 130]);
    const flareOpacity = Animated.multiply(away, tween(clock, flareTimes, contacts.flatMap(() => [0, 0.6, 1, 0.42, 0])));
    const orbOpacity = Animated.multiply(tween(dive, [0, 0.64, 0.78, 1], [1, 1, 0, 0]),
      tween(clock, [30, 112, diveImpact - 55, diveImpact + 6], [0, 1, 1, 0]));
    return <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
      <Animated.View style={[s.flare, {opacity: flareOpacity, transform: [
        {translateX: tween(clock, flareTimes, targets.flatMap(p => Array(5).fill(p.x)))},
        {translateY: tween(clock, flareTimes, targets.flatMap(p => [p.y, p.y, p.y + 3, p.y - 1, p.y]))},
      ]}]}><Flame /></Animated.View>
      <Animated.View style={[s.orb, {opacity: orbOpacity, transform: [
        {translateX: returnX}, {translateY: returnY},
        {scaleX: Animated.add(1, Animated.multiply(0.23, squash))},
        {scaleY: Animated.subtract(1, Animated.multiply(0.2, squash))},
      ]}]}><Flame /></Animated.View>
    </View>;
  }
  return <View accessible accessibilityRole="image" accessibilityLabel="Onyx" style={s.stage}>
    <View testID="brand-gem" onLayout={e => record(0, e.nativeEvent.layout)} style={s.gem}>
      <Animated.View style={moving && {transform: [{scale: Animated.add(1, Animated.multiply(0.12, kick))}]}}>
        <Gemstone size={28} />
      </Animated.View>
      {moving && <Animated.View style={[StyleSheet.absoluteFill, {overflow: 'hidden', opacity: Animated.multiply(0.77, kick)}]}>
        <Gemstone size={28} tintColor="#EA667E" />
      </Animated.View>}
    </View>
    {letters.map((letter, i) => {
      const t = contacts[i];
      const impactTimes = [t - 1, t, t + 40, t + 90, t + 130];
      const hot = Animated.multiply(away, tween(clock, [t - 1, t, t + 46, t + 170, t + 245], [0, 0.85, 1, 0.36, 0]));
      return <View key={letter} testID={`brand-letter-${i}`} onLayout={e => record(i + 1, e.nativeEvent.layout)}>
        <Animated.Text allowFontScaling={false} style={[s.word, brandType.bold, moving && {
          color: hot.interpolate({inputRange: [0, 0.45, 1], outputRange: [white, '#ED7780', '#FFC680']}),
          transform: [{translateY: Animated.multiply(away, tween(clock, impactTimes, [0, 0, 3.5, -1, 0]))},
            {scaleY: Animated.add(1, Animated.multiply(away, tween(clock, impactTimes, [0, 0, -0.12, 0.04, 0])))}],
        }]}>{letter}</Animated.Text>
      </View>;
    })}
    {flames()}
  </View>;
});

const s = StyleSheet.create({
  stage: {flexDirection: 'row', direction: 'ltr', alignItems: 'center', paddingTop: 27, paddingBottom: 3, paddingRight: 8,
    overflow: 'hidden'},
  gem: {marginRight: 8},
  word: {fontSize: 23, letterSpacing: -0.7, includeFontPadding: false, color: white},
  orb: {position: 'absolute', left: -12, top: -21, width: 24, height: 24},
  flare: {position: 'absolute', left: -9, top: -16, width: 18, height: 18},
});
