import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, Modal, Pressable, StyleSheet, View} from 'react-native';

export function useChoiceModal() {
  const [state, setState] = useState<'closed' | 'open' | 'closing'>('closed');
  const show = useCallback(() => setState('open'), []);
  const close = useCallback(() => setState(prev => prev === 'open' ? 'closing' : prev), []);
  const onClosed = useCallback(() => setState(prev => prev === 'closing' ? 'closed' : prev), []);
  return {visible: state !== 'closed', closing: state === 'closing', show, close, onClosed};
}

export function ChoiceModal({control, sheet = false, children}: React.PropsWithChildren<{
  control: ReturnType<typeof useChoiceModal>; sheet?: boolean;
}>) {
  const {closing, close, onClosed} = control;
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const motion = Animated.spring(phase, {toValue: closing ? 0 : 1, stiffness: closing ? 420 : 270,
      damping: closing ? 34 : 26, mass: 0.8, overshootClamping: true, useNativeDriver: true});
    motion.start(({finished}) => { if (finished && closing) onClosed(); });
    return () => motion.stop();
  }, [closing, onClosed, phase]);
  return <Modal visible transparent animationType="none" onRequestClose={close}>
    <View style={[styles.layer, sheet && styles.bottom]}>
      <Animated.View pointerEvents="none" style={[styles.dim, {opacity: phase}]} />
      <Pressable testID="choice-backdrop" accessible={false} focusable={false} onPress={close} style={StyleSheet.absoluteFill} />
      <Animated.View pointerEvents={closing ? 'none' : 'auto'} style={[sheet ? styles.sheet : styles.card,
        {opacity: phase}, sheet
          ? {transform: [{translateY: phase.interpolate({inputRange: [0, 1], outputRange: [64, 0]})}]}
          : {transform: [{scale: phase.interpolate({inputRange: [0, 1], outputRange: [0.94, 1]})}]}]}>
        {children}
      </Animated.View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  layer: {flex: 1, justifyContent: 'center', alignItems: 'center'},
  bottom: {justifyContent: 'flex-end'},
  dim: {...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.62)'},
  card: {width: '92%', maxWidth: 430, maxHeight: '94%', padding: 18, borderRadius: 22,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', backgroundColor: 'rgba(15,17,24,0.98)'},
  sheet: {width: '100%', maxWidth: 720, maxHeight: '84%', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 24,
    borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)', backgroundColor: 'rgba(15,17,24,0.96)'},
});
