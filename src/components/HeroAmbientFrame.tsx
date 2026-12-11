import React, {createContext, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Animated, Platform, StyleSheet, View} from 'react-native';
import {defaultAmbient, heroAmbientColor} from './heroAmbient';
import {useReducedMotion} from './OnyxGlass';

export const HeroAmbientSource = createContext<(uri?: string) => void>(() => {});

function gradient(color: string) {
  return {backgroundImage: `linear-gradient(160deg, ${color}, ${color} 23%, #05060A 87%)`};
}

export function HeroAmbientFrame({headerHeight, children}: React.PropsWithChildren<{headerHeight: number}>) {
  const [uri, setUri] = useState<string>();
  const [target, setTarget] = useState(defaultAmbient);
  const [base, setBase] = useState(defaultAmbient);
  const [incoming, setIncoming] = useState<string>();
  const progress = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion() || Platform.isTV;
  useEffect(() => {
    let current = true;
    if (uri) void heroAmbientColor(uri).then(color => { if (current) setTarget(color); });
    else setTarget(defaultAmbient);
    return () => { current = false; };
  }, [uri]);
  // Complete an in-flight blend before starting the latest requested tint.
  useLayoutEffect(() => {
    if (!incoming && base !== target) setIncoming(target);
  }, [base, incoming, target]);
  useLayoutEffect(() => {
    if (!incoming) return;
    if (reduced) { setBase(incoming); setIncoming(undefined); return; }
    progress.setValue(0);
    const blend = Animated.timing(progress, {toValue: 1, duration: 420, useNativeDriver: true, isInteraction: false});
    blend.start(({finished}) => { if (finished) { setBase(incoming); setIncoming(undefined); } });
    return () => blend.stop();
  }, [incoming, reduced, progress]);

  return <HeroAmbientSource.Provider value={setUri}>
    <View testID="hero-ambient-frame" style={{paddingHorizontal: 10, paddingTop: headerHeight}}>
      <View accessible={false} pointerEvents="none" importantForAccessibility="no-hide-descendants"
        style={[StyleSheet.absoluteFill, gradient(base)]}/>
      {!!incoming && <Animated.View testID="hero-ambient-blend" pointerEvents="none"
        importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, gradient(incoming), {opacity: progress}]}/>}
      {children}
    </View>
  </HeroAmbientSource.Provider>;
}
