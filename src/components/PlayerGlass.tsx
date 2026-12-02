import React, {useEffect, useRef, useState} from 'react';
import {Animated, Pressable, StyleSheet, Text, View, useWindowDimensions} from 'react-native';

export function PlayerPanel({children, closing, dismiss, onClosed, wide = false}: React.PropsWithChildren<{
  closing: boolean; dismiss: () => void; onClosed: () => void; wide?: boolean;
}>) {
  const {width, height} = useWindowDimensions();
  const landscape = width >= height;
  const panelWidth = landscape ? Math.min(width * 0.33, 336) : wide ? 408 : 358;
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const motion = closing
      ? Animated.timing(phase, {toValue: 0, duration: 145, useNativeDriver: true})
      : Animated.spring(phase, {toValue: 1, damping: 20, stiffness: 245, mass: 0.8, useNativeDriver: true});
    motion.start(({finished}) => { if (finished && closing) onClosed(); });
    return () => motion.stop();
  }, [closing, onClosed, phase]);
  return <View style={[styles.layer, landscape && {alignItems: 'flex-end'}]}>
    <Animated.View style={[styles.backdrop, {opacity: phase}]} pointerEvents="none" />
    <Pressable focusable={false} accessible={false} onPress={dismiss} style={StyleSheet.absoluteFill} />
    <Animated.View testID="player-drawer" pointerEvents={closing ? 'none' : 'auto'} style={[styles.panel, {width: panelWidth}, landscape && {height: height - 24, maxHeight: '100%', marginRight: 12}, {opacity: phase, transform: [
      {translateX: phase.interpolate({inputRange: [0, 1], outputRange: [landscape ? panelWidth + 12 : 0, 0]})},
      {scale: phase.interpolate({inputRange: [0, 1], outputRange: [0.94, 1]})},
    ]}]}>{children}</Animated.View>
  </View>;
}

export function FitHud({label}: {label: string}) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const motion = Animated.sequence([
      Animated.timing(phase, {toValue: 1, duration: 130, useNativeDriver: true}),
      Animated.delay(820),
      Animated.timing(phase, {toValue: 0, duration: 150, useNativeDriver: true}),
    ]);
    motion.start();
    return () => motion.stop();
  }, [phase]);
  return <Animated.View pointerEvents="none" style={{position: 'absolute', top: 72, alignSelf: 'center',
    paddingHorizontal: 15, paddingVertical: 7, borderRadius: 24, backgroundColor: 'rgba(12,13,19,0.9)',
    borderColor: '#44434A', borderWidth: 1, opacity: phase, transform: [{scale: phase.interpolate({
      inputRange: [0, 1], outputRange: [0.94, 1]})}]}}>
    <Text style={{color: 'white', fontWeight: '600'}}>{label}</Text>
  </Animated.View>;
}

export function LockHint({visible, children}: React.PropsWithChildren<{visible: boolean}>) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const motion = Animated.timing(phase, {toValue: visible ? 1 : 0, duration: visible ? 180 : 135, useNativeDriver: true});
    motion.start();
    return () => motion.stop();
  }, [phase, visible]);
  return <Animated.View pointerEvents={visible ? 'box-none' : 'none'} importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
    style={[styles.hint, {opacity: phase, transform: [
      {translateY: phase.interpolate({inputRange: [0, 1], outputRange: [8, 0]})},
      {scale: phase.interpolate({inputRange: [0, 1], outputRange: [0.94, 1]})},
    ]}]}>{children}</Animated.View>;
}

// Keep the last fully loaded image mounted beneath its keyed successor until the fade finishes.
export function PreviewArtwork({uri}: {uri?: string | null}) {
  const [shown, setShown] = useState<string | null>(null);
  const fade = useRef(new Animated.Value(0)).current;
  const latest = useRef(uri);
  latest.current = uri;
  React.useLayoutEffect(() => {
    fade.setValue(0);
    return () => fade.stopAnimation();
  }, [uri, fade]);
  const incoming = uri && uri !== shown ? uri : null;
  return <>{[shown, incoming].map((image, index) => image && <Animated.Image key={image}
    source={{uri: image}} fadeDuration={0} resizeMode="cover"
    style={[StyleSheet.absoluteFill, {width: '100%', height: '100%', opacity: index === 0 ? 1 : fade}]}
    onLoad={index === 0 ? undefined : () => {
      if (latest.current !== image) return;
      if (!shown) { setShown(image); return; }
      Animated.timing(fade, {toValue: 1, duration: 100, useNativeDriver: true}).start(({finished}) => {
        if (finished && latest.current === image) setShown(image);
      });
    }} />)}</>;
}

const styles = StyleSheet.create({
  layer: {...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', zIndex: 150},
  backdrop: {...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.58)'},
  panel: {width: 358, maxWidth: '92%', maxHeight: '94%', padding: 12, borderRadius: 20, borderWidth: 1,
    backgroundColor: 'rgba(12,13,19,0.94)', borderColor: 'rgba(255,255,255,0.12)', borderTopColor: '#60303D'},
  hint: {position: 'absolute', bottom: 32, left: 0, right: 0, alignItems: 'center'},
});
