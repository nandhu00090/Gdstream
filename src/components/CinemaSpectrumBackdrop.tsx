import React, {useEffect, useRef} from 'react';
import {Animated, Easing, StyleSheet, useWindowDimensions, View} from 'react-native';
import {useIsAppActive} from '../../LoadingAnimations';
import {tween} from './OnyxLogo';

type Ribbon = readonly [center: number, widthFraction: number, color: string];
type Layer = {
  name: string; period: number; travel: number; angle: string; phase: number;
  startScale: number; startLight: number; brightness: number; ribbons: readonly Ribbon[];
};

// Fractions are relative to the viewport. Asymmetric clusters leave room for the wordmark.
const layers: Layer[] = [
  {name: 'ambient', period: 10600, travel: 0.030, angle: '6deg', phase: 0.17,
    startScale: 0.84, startLight: 0.72, brightness: 0.72, ribbons: [
      [0.055, 0.47, '#E50914'], [0.32, 0.40, '#A826FF'], [0.70, 0.44, '#1A6BFF'], [0.98, 0.38, '#FF5733'],
    ]},
  {name: 'ribbons', period: 7100, travel: 0.048, angle: '7deg', phase: 0.49,
    startScale: 0.62, startLight: 0.55, brightness: 0.94, ribbons: [
      [0.045, 0.15, '#FFB800'], [0.162, 0.16, '#FF1E42'], [0.295, 0.105, '#A826FF'],
      [0.565, 0.12, '#1A6BFF'], [0.786, 0.18, '#00C8FF'], [0.942, 0.14, '#FF5733'],
    ]},
  {name: 'filaments', period: 4600, travel: 0.065, angle: '8deg', phase: 0.84,
    startScale: 0.48, startLight: 0.34, brightness: 1, ribbons: [
      [0.103, 0.014, '#FF5733'], [0.225, 0.010, '#FFB800'], [0.376, 0.017, '#FF1E42'],
      [0.693, 0.012, '#A826FF'], [0.863, 0.018, '#00C8FF'],
    ]},
];

const cycle = Array.from({length: 17}, (_, i) => i / 16);
const dimRange = [0, 90, 330, 480];
type Progress = {formation?: Animated.Value; greeting: Animated.Value};

const RibbonLayer = React.memo(function RibbonLayer({layer, width, height, active, formation, greeting}: Progress & {
  layer: Layer; width: number; height: number; active: boolean;
}) {
  const clock = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active) return;
    clock.setValue(0);
    const drift = Animated.loop(Animated.timing(clock, {toValue: 1, duration: layer.period,
      easing: Easing.linear, useNativeDriver: true, isInteraction: false}));
    drift.start();
    return () => drift.stop();
  }, [active, clock, layer]);

  const reach = Math.min(width, height * 1.7) * layer.travel;
  const driftX = tween(clock, cycle, cycle.map(t => reach * Math.sin(2 * Math.PI * (t + layer.phase))));
  const pulse = tween(clock, cycle, cycle.map(t => (1 + Math.cos(2 * Math.PI * (t + layer.phase))) / 2));
  const pulseDepth = tween(greeting, dimRange, [0.22, 0.19, 0.07, 0.05]);
  const light = Animated.subtract(1, Animated.multiply(pulse, pulseDepth));

  return <Animated.View testID={`spectrum-layer-${layer.name}`} style={[StyleSheet.absoluteFill, {opacity: light, transform: [{translateX: driftX}]}]}>
    {layer.ribbons.map(([center, fraction, color], index) => {
      const bandWidth = Math.max(3, width * fraction);
      const bandHeight = height * (1.43 + (index % 3) * 0.17);
      const bandCenterY = height * (0.43 + (index % 4) * 0.045);
      const bloomRange = [index * 29, 390 + index * 29, 870 + index * 29];
      const scaleY = formation ? tween(formation, bloomRange, [layer.startScale, 0.91, 1]) : 1;
      const opacity = formation ? tween(formation, bloomRange,
        [layer.brightness * layer.startLight, layer.brightness * 0.91, layer.brightness]) : layer.brightness;
      // Move toward the outside as light rises. The elliptical falloff also feathers the moving tips.
      const offsetX = (0.5 - center) * reach;
      return <Animated.View key={center} testID={`spectrum-${layer.name}-${index}`} style={[styles.band, {
        left: width * center - bandWidth / 2, top: bandCenterY - bandHeight / 2, width: bandWidth, height: bandHeight,
        backgroundImage: `radial-gradient(ellipse closest-side at center, ${color} 0%, ${color}E8 16%, ${color}88 42%, ${color}28 72%, ${color}00 100%)`,
        opacity, transform: [
          {translateX: formation ? tween(formation, bloomRange, [offsetX, offsetX * 0.18, 0]) : 0},
          {translateY: formation ? tween(formation, bloomRange, [height * (1 - layer.startScale) * 0.47, height * 0.045, 0]) : 0},
          {rotate: layer.angle}, {scaleY},
        ],
      }]} />;
    })}
  </Animated.View>;
});

export const CinemaSpectrumBackdrop = React.memo(function CinemaSpectrumBackdrop({formation, greeting}: Progress) {
  // A restored session keeps its finished launch clock. A welcome mounted after login starts fully bloomed.
  const launch = useRef(formation).current;
  const {width, height} = useWindowDimensions();
  const active = useIsAppActive();
  return <View testID="theatre-backdrop" pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants"
    style={styles.stage}>
    {layers.map(layer => <RibbonLayer key={layer.name} layer={layer} width={width} height={height}
      active={active} formation={launch} greeting={greeting} />)}
    <View testID="spectrum-center-shade" style={styles.centerShade} />
    <Animated.View testID="spectrum-house-lights" style={[styles.scrim, {
      opacity: tween(greeting, dimRange, [0, 0.045, 0.31, 0.36]),
    }]} />
  </View>;
});

const styles = StyleSheet.create({
  stage: {...StyleSheet.absoluteFill, overflow: 'hidden', backgroundColor: '#050508'},
  band: {position: 'absolute'},
  centerShade: {...StyleSheet.absoluteFill,
    backgroundImage: 'radial-gradient(ellipse farthest-side at center, #050508E8 0%, #050508DA 22%, #05050894 55%, #05050824 80%, #05050800 100%)'},
  scrim: {...StyleSheet.absoluteFill, backgroundColor: '#050508'},
});
