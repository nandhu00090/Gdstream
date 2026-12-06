import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions, type ScrollViewProps} from 'react-native';

import {useDismissDrag} from './useDismissDrag';

export function useChoiceModal() {
  const [state, setState] = useState<'closed' | 'open' | 'closing'>('closed');
  const show = useCallback(() => setState('open'), []);
  const close = useCallback(() => setState(prev => prev === 'open' ? 'closing' : prev), []);
  const onClosed = useCallback(() => setState(prev => prev === 'closing' ? 'closed' : prev), []);
  return {visible: state !== 'closed', closing: state === 'closing', show, close, onClosed};
}

type ModalProps = React.PropsWithChildren<{control: ReturnType<typeof useChoiceModal>; sheet?: boolean;
  dragHeader?: React.ReactElement; scrollProps?: Pick<ScrollViewProps, 'style' | 'contentContainerStyle'>}>;

export function ChoiceModal({control, sheet = false, children, dragHeader, scrollProps}: ModalProps) {
  const {closing, close, onClosed} = control;
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const motion = Animated.spring(phase, {toValue: closing ? 0 : 1, stiffness: closing ? 420 : 270,
      damping: closing ? 34 : 26, mass: 0.8, overshootClamping: true, useNativeDriver: true});
    motion.start(({finished}) => { if (finished && closing) onClosed(); });
    return () => motion.stop();
  }, [closing, onClosed, phase]);
  if (dragHeader) return <DraggableSheet control={control} phase={phase} dragHeader={dragHeader} scrollProps={scrollProps}>{children}</DraggableSheet>;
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

function DraggableSheet({control, phase, dragHeader, scrollProps, children}: ModalProps & {phase: Animated.Value}) {
  const window = useWindowDimensions();
  const [measured, setMeasured] = useState(0);
  const {height, distance, gestures, contentY} = useDismissDrag(1, !control.closing, control.close);
  const extent = measured || Math.max(1, window.height);
  const motion = React.useMemo(() => {
    // Both a swipe and the regular close action exit from the current visible position.
    const visible = Animated.multiply(phase, distance.interpolate({inputRange: [0, extent], outputRange: [1, 0], extrapolate: 'clamp'}));
    return {visible, translateY: visible.interpolate({inputRange: [0, 1], outputRange: [extent, 0], extrapolate: 'clamp'})};
  }, [phase, distance, extent]);
  return <Modal visible transparent animationType="none" onRequestClose={control.close}>
    <View style={[styles.layer, styles.bottom]}>
      <Animated.View pointerEvents="none" style={[styles.dim, {opacity: motion.visible}]} />
      <Pressable testID="choice-backdrop" accessible={false} focusable={false} onPress={control.close} style={StyleSheet.absoluteFill} />
      <Animated.View testID="swipe-sheet" pointerEvents={control.closing ? 'none' : 'auto'} style={[styles.sheet,
        {opacity: phase, transform: [{translateY: motion.translateY}]}]} onLayout={e => {
          const h = e.nativeEvent.layout.height;
          if (h > 0) { height.current = h; setMeasured(h); }
        }}>
        <View testID="sheet-drag-header" {...gestures.header}>{dragHeader}</View>
        <View style={styles.body} {...gestures.body}>
          <ScrollView {...scrollProps} focusable={false} bounces={false} showsVerticalScrollIndicator={false} scrollEventThrottle={16}
            onScroll={event => { contentY.current = event.nativeEvent.contentOffset.y; }}>{children}</ScrollView>
        </View>
      </Animated.View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  layer: {flex: 1, justifyContent: 'center', alignItems: 'center'},
  body: {flexShrink: 1},
  bottom: {justifyContent: 'flex-end'},
  dim: {...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.62)'},
  card: {width: '92%', maxWidth: 430, maxHeight: '94%', padding: 18, borderRadius: 22,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', backgroundColor: 'rgba(15,17,24,0.98)'},
  sheet: {width: '100%', maxWidth: 720, maxHeight: '84%', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 24,
    borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)', backgroundColor: 'rgba(15,17,24,0.96)'},
});
