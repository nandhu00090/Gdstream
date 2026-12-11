import React, {useEffect, useRef} from 'react';
import {Animated, Easing, Platform, StatusBar, StyleSheet, Text, View} from 'react-native';
import {brandType, Gemstone} from './OnyxLogo';

export type LogoRef = React.RefObject<React.ComponentRef<typeof View> | null>;
// Both the catalog and the pre-selection header use the same layout in the activity window.
export const homeHeaderTop = Platform.isTV ? 16 : (StatusBar.currentHeight || 30) + 6;
export const homeHeaderInset = 16;
export const homeBrandHeight = 40;
export const HomeLogoDestination = React.createContext<{
  target: LogoRef; hidden: boolean; contentOpacity?: Animated.Value | number;
} | null>(null);

export function HomeRevealSurface(props: React.ComponentProps<typeof Animated.View>) {
  const opacity = React.useContext(HomeLogoDestination)?.contentOpacity ?? 1;
  return <Animated.View {...props} style={[props.style, {opacity}]}/>;
}

export const OnyxHeaderBrand = React.memo(function OnyxHeaderBrand({revealed = true}: {revealed?: boolean}) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!revealed) return;
    const motion = Animated.timing(phase, {toValue: 1, delay: 250, duration: 950,
      easing: Easing.inOut(Easing.cubic), isInteraction: false, useNativeDriver: true});
    motion.start();
    return () => motion.stop();
  }, [phase, revealed]);
  const destination = React.useContext(HomeLogoDestination);
  return <View ref={destination?.target} collapsable={false} testID="home-header-logo"
    style={{opacity: destination?.hidden ? 0 : 1}}><OnyxWordmark>
    <Animated.View pointerEvents="none" style={{position: 'absolute', width: 9, top: -8, bottom: -8,
      backgroundImage: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.45), transparent)',
      opacity: phase.interpolate({inputRange: [0, 0.12, 0.88, 1], outputRange: [0, 1, 1, 0]}),
      transform: [{translateX: phase.interpolate({inputRange: [0, 1], outputRange: [-20, 120]})}, {rotate: '20deg'}]}} />
  </OnyxWordmark></View>;
});

export function OnyxWordmark({children}: React.PropsWithChildren) {
  return <View style={styles.lockup}>
    <Gemstone size={28}/>
    <Text allowFontScaling={false} style={[brandType.bold, styles.word]}>NYX</Text>
    {children}
  </View>;
}

const styles = StyleSheet.create({
  lockup: {overflow: 'hidden', height: homeBrandHeight, flexDirection: 'row', direction: 'ltr', alignItems: 'center', gap: 5},
  word: {fontSize: 22, includeFontPadding: false, letterSpacing: 2.6, color: '#FAF7F8'},
});

export function SpinningIcon({active, children}: React.PropsWithChildren<{active: boolean}>) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let disposed = false;
    const turn = Animated.timing(phase, {toValue: 1, duration: 900, easing: Easing.linear,
      useNativeDriver: true, isInteraction: false});
    if (active) {
      phase.setValue(0);
      const loop = Animated.loop(turn);
      loop.start();
      return () => loop.stop();
    }
    phase.stopAnimation(value => {
      if (!disposed && value > 0 && value < 1) turn.start();
    });
    return () => { disposed = true; turn.stop(); };
  }, [active, phase]);
  return <Animated.View style={{transform: [{rotate: phase.interpolate({inputRange: [0, 1], outputRange: ['0deg', '360deg']})}]}}>{children}</Animated.View>;
}
