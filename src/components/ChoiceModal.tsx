import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, View, type ScrollViewProps, type StyleProp, type ViewStyle} from 'react-native';

import {GlassSurface} from './GlassSurface';
import {navigationHaptics} from '../utils/navigationHaptics';
import {useSheetDrag} from './useSheetDrag';

export function useChoiceModal() {
  const [state, setState] = useState<'closed' | 'open' | 'closing'>('closed');
  const show = useCallback(() => setState('open'), []);
  const close = useCallback(() => setState(prev => prev === 'open' ? 'closing' : prev), []);
  const onClosed = useCallback(() => setState(prev => prev === 'closing' ? 'closed' : prev), []);
  return {visible: state !== 'closed', closing: state === 'closing', show, close, onClosed};
}

type ModalProps = React.PropsWithChildren<{control: ReturnType<typeof useChoiceModal>; sheet?: boolean; cardStyle?: StyleProp<ViewStyle>;
  diagnostic?: boolean; virtualizedBody?: boolean; compact?: boolean; instant?: boolean; floating?: boolean; backdropColor?: string; initialScale?: number; dragHeader?: React.ReactElement; staticContent?: boolean; scrollProps?: Pick<ScrollViewProps, 'style' | 'contentContainerStyle'>}>;

export function ChoiceModal(props: ModalProps) {
  if (Platform.isTV && (props.floating || props.compact || props.diagnostic)) {
    return <ChoiceDialog {...props} cardStyle={[styles.tvCard, props.cardStyle]}>
      <GlassSurface radius={22}/>
      {props.diagnostic && props.dragHeader}
      {props.floating || (props.diagnostic && !props.virtualizedBody) ? <ScrollView focusable={false} style={styles.body}>
        {props.floating && props.dragHeader}
        {props.children}
      </ScrollView> : props.children}
    </ChoiceDialog>;
  }
  return props.dragHeader ? <DraggableSheet {...props} /> : <ChoiceDialog {...props} />;
}

function ChoiceDialog({control, instant, sheet = false, cardStyle, backdropColor, initialScale = 0.94, children}: ModalProps) {
  const {closing, close, onClosed} = control;
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (instant) { phase.setValue(1); if (closing) onClosed(); return; }
    const motion = Animated.spring(phase, {toValue: closing ? 0 : 1, stiffness: closing ? 420 : 270,
      damping: closing ? 34 : 26, mass: 0.8, overshootClamping: true, useNativeDriver: true});
    motion.start(({finished}) => { if (finished && closing) onClosed(); });
    return () => motion.stop();
  }, [closing, instant, onClosed, phase]);
  return <Modal visible transparent animationType="none" onRequestClose={close}>
    <View style={[styles.layer, sheet && styles.bottom]}>
      <Animated.View pointerEvents="none" style={[styles.dim, backdropColor && {backgroundColor: backdropColor}, {opacity: phase}]} />
      <Pressable testID="choice-backdrop" accessible={false} focusable={false} onPress={close} style={StyleSheet.absoluteFill} />
      <Animated.View pointerEvents={closing ? 'none' : 'auto'} style={[sheet ? styles.sheet : styles.card, cardStyle,
        {opacity: phase}, sheet
          ? {transform: [{translateY: phase.interpolate({inputRange: [0, 1], outputRange: [64, 0]})}]}
          : {transform: [{scale: phase.interpolate({inputRange: [0, 1], outputRange: [initialScale, 1]})}]}]}>
        {children}
      </Animated.View>
    </View>
  </Modal>;
}

// Interactive rows already own touch-down. Give passive sheet content a responder
// below the pan handlers too, before the native Modal claims it in the bubble phase.
const claimStaticTouch = () => true;

function DraggableSheet({control, virtualizedBody, compact, instant, sheet, backdropColor, dragHeader, staticContent, scrollProps, cardStyle, floating, children}: ModalProps) {
  const [extent, setExtent] = useState(0);
  const {translateY, height, scrollOffset, scroll, gestures} = useSheetDrag(control.close, control.onClosed, instant, !!(floating || compact));
  // One pulse per transition also covers Full Specs and version selection,
  // without doubling the feedback on the triggering buttons.
  useEffect(() => {
    if (sheet) navigationHaptics.selection();
  }, [sheet, control.closing]);
  const ready = extent > 0;
  useLayoutEffect(() => {
    if (control.closing) gestures.exit();
    else if (ready) gestures.enter();
  }, [control.closing, ready, gestures]);
  const opacity = useMemo(() => translateY.interpolate({
    inputRange: [0, extent || 420], outputRange: [1, 0], extrapolate: 'clamp',
  }), [translateY, extent]);
  return <Modal visible transparent statusBarTranslucent={floating} navigationBarTranslucent={floating} animationType="none" onRequestClose={control.close}>
    <View style={[styles.layer, styles.bottom]}>
      <Animated.View testID="sheet-scrim" pointerEvents="none" style={[styles.dim, backdropColor && {backgroundColor: backdropColor}, {opacity}]} />
      <Pressable testID="choice-backdrop" accessible={false} focusable={false} onPress={control.close} style={StyleSheet.absoluteFill} />
      <Animated.View testID="swipe-sheet" pointerEvents={control.closing ? 'none' : 'auto'} style={[styles.sheet, styles.dragSheet, cardStyle,
        {opacity: ready ? (floating ? opacity : 1) : 0, transform: [{translateY}]}]} onLayout={event => {
          const measured = event.nativeEvent.layout.height || 420;
          height.current = measured;
          setExtent(measured);
        }}>
        <GlassSurface/>
        <View collapsable={false} testID="sheet-drag-header" style={[styles.dragHeader, compact && styles.compactHeader]} {...gestures.header}>
          {staticContent
            ? <View collapsable={false} onStartShouldSetResponder={claimStaticTouch}>{dragHeader}</View>
            : dragHeader}
        </View>
        {/* The log console owns its virtualized scroll. Keep the sheet handle and actions fixed. */}
        {virtualizedBody ? children : <ScrollView ref={scroll} style={[styles.body, scrollProps?.style]} focusable={false}
          bounces={false} showsVerticalScrollIndicator={false} scrollEventThrottle={16}
          onScroll={event => { scrollOffset.current = event.nativeEvent.contentOffset.y; }}>
          <View collapsable={false} testID="sheet-drag-body" style={staticContent ? undefined : styles.scrollContent}
            {...gestures.body} onTouchEnd={gestures.releaseScroll} onTouchCancel={gestures.releaseScroll}>
            <View collapsable={staticContent ? false : undefined}
              onStartShouldSetResponder={staticContent ? claimStaticTouch : undefined}
              style={[staticContent && styles.scrollContent, scrollProps?.contentContainerStyle]}>{children}</View>
          </View>
        </ScrollView>}
      </Animated.View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  layer: {flex: 1, justifyContent: 'center', alignItems: 'center'},
  tvCard: {overflow: 'hidden', backgroundColor: 'rgba(7,8,12,0.65)'},
  compactHeader: {minHeight: 40, paddingTop: 0},
  dragSheet: {paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, overflow: 'hidden',
    backgroundColor: 'transparent', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.14)'},
  dragHeader: {minHeight: 60, paddingTop: 10, paddingHorizontal: 18, justifyContent: 'center'},
  scrollContent: {paddingHorizontal: 18, paddingBottom: 24},
  body: {flexShrink: 1},
  bottom: {justifyContent: 'flex-end'},
  dim: {...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.62)'},
  card: {width: '92%', maxWidth: 430, maxHeight: '94%', padding: 18, borderRadius: 22,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', backgroundColor: 'rgba(15,17,24,0.98)'},
  sheet: {width: '100%', maxWidth: 720, maxHeight: '84%', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 24,
    borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)', backgroundColor: 'rgba(15,17,24,0.96)'},
});
