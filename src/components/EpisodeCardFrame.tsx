import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, StyleSheet, View, type ViewStyle, type StyleProp} from 'react-native';

export function EpisodeCardFrame({pending, list, style, children}: React.PropsWithChildren<{
  pending: boolean; list: boolean; style?: StyleProp<ViewStyle>; index?: number; transitionKey?: string;
}>) {
  const opacity = useRef(new Animated.Value(pending ? 0 : 1)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const [placeholder, setPlaceholder] = useState(pending);
  useEffect(() => {
    if (!pending && !placeholder) return;
    if (!pending) {
      const fade = Animated.timing(opacity, {toValue: 1, duration: 200, easing: Easing.out(Easing.cubic),
        useNativeDriver: true, isInteraction: false});
      fade.start(({finished}) => { if (finished) setPlaceholder(false); });
      return () => fade.stop();
    }
    opacity.setValue(0);
    setPlaceholder(true);
    const shimmer = Animated.loop(Animated.timing(pulse, {toValue: 1, duration: 1450,
      easing: Easing.inOut(Easing.quad), useNativeDriver: true, isInteraction: false}));
    shimmer.start();
    return () => shimmer.stop();
  }, [pending, placeholder, opacity, pulse]);
  return <View style={style} testID="series-episode-card">
    <Animated.View style={[list && s.listContent, {opacity}]}>{children}</Animated.View>
    {(pending || placeholder) && <Animated.View pointerEvents="none" testID="episode-skeleton" accessibilityLabel="Loading episode details"
      style={[s.skeleton, list && s.row, {opacity: opacity.interpolate({inputRange: [0, 1], outputRange: [1, 0]})}]}>
      <Animated.View style={[list ? s.smallArt : s.art, {opacity: pulse.interpolate({inputRange: [0, 0.5, 1], outputRange: [0.45, 0.9, 0.45]})}]} />
      <View style={s.copy}><View style={s.title} /><View style={s.rating} /></View>
    </Animated.View>}
  </View>;
}
const s = StyleSheet.create({
  listContent: {flex: 1, flexDirection: 'row', alignItems: 'center'},
  row: {flexDirection: 'row', alignItems: 'center'},
  skeleton: {...StyleSheet.absoluteFill, borderRadius: 10, overflow: 'hidden', backgroundColor: '#07080C'},
  art: {width: '100%', aspectRatio: 16/9, backgroundColor: '#20232C'},
  smallArt: {width: 92, height: 58, borderRadius: 8, backgroundColor: '#20232C'},
  copy: {padding: 9, flex: 1, gap: 6, justifyContent: 'center'},
  title: {height: 8, width: '71%', borderRadius: 4, backgroundColor: '#282B34'},
  rating: {height: 6, width: '31%', borderRadius: 3, backgroundColor: '#1C1E25'},
});

// A single native clock for the playing row. Never subscribe the list to player time.
export function PlayingEpisode({animate}: {animate: boolean}) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    phase.setValue(0);
    if (!animate) return;
    const loop = Animated.loop(Animated.timing(phase, {toValue: 1, duration: 740, easing: Easing.linear,
      useNativeDriver: true, isInteraction: false}));
    loop.start();
    return () => loop.stop();
  }, [animate, phase]);
  return <View pointerEvents="none" testID="playing-episode" style={{
    position: 'absolute', bottom: 6, left: 5, backgroundColor: '#07080CE6', borderRadius: 5,
    padding: 4, flexDirection: 'row', gap: 2,
  }}>
    {[[.5, 1, .3, .5], [1, .4, .7, 1], [.7, .3, 1, .7]].map((outputRange, i) =>
      <Animated.View key={i} style={{height: 11, width: 2, backgroundColor: 'white', transformOrigin: 'bottom',
        transform: [{scaleY: phase.interpolate({inputRange: [0, .33, .66, 1], outputRange})}]}}/>)}
  </View>;
}
