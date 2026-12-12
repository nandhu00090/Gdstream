import React, {createContext, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Animated, Platform, StyleSheet, View} from 'react-native';
import {defaultAmbient, heroAmbientColor} from './heroAmbient';
import {useReducedMotion} from './OnyxGlass';

export const HeroAmbientSource = createContext<(uri?: string) => void>(() => {});

function gradient(color: string) {
  return {backgroundImage: `linear-gradient(160deg, ${color}, ${color} 23%, #05060A 87%)`};
}

export function HeroAmbientFrame({headerHeight, children, visible = true}: React.PropsWithChildren<{headerHeight: number; visible?: boolean}>) {
  const [uri, setUri] = useState<string>();
  const [target, setTarget] = useState(defaultAmbient);
  const [base, setBase] = useState(defaultAmbient);
  const [incoming, setIncoming] = useState<string>();
  const progress = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion() || Platform.isTV;
  // Preserve the current blend and gradient extent when results replace the Hero.
  const extent = useRef(0);
  const lastVisible = useRef(visible);
  const visibility = useRef(new Animated.Value(visible ? 1 : 0)).current;
  useLayoutEffect(() => {
    if (visible === lastVisible.current && !reduced) return;
    lastVisible.current = visible;
    const toValue = visible ? 1 : 0;
    if (reduced) { visibility.setValue(toValue); return; }
    const fade = Animated.timing(visibility, {toValue, duration: 220, useNativeDriver: true, isInteraction: false});
    fade.start();
    return () => fade.stop();
  }, [visible, reduced, visibility]);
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
      <Animated.View testID="hero-ambient-visibility" pointerEvents="none" importantForAccessibility="no-hide-descendants"
        onLayout={event => { if (visible) extent.current = event.nativeEvent.layout.height; }}
        style={[StyleSheet.absoluteFill, {opacity: visibility}, !visible && !!extent.current && {height: extent.current}]}>
        <View style={[StyleSheet.absoluteFill, gradient(base)]}/>
        {!!incoming && <Animated.View testID="hero-ambient-blend" pointerEvents="none"
          style={[StyleSheet.absoluteFill, gradient(incoming), {opacity: progress}]}/>}
      </Animated.View>
      {children}
    </View>
  </HeroAmbientSource.Provider>;
}
