import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions, type ScrollViewProps, type StyleProp, type ViewStyle} from 'react-native';

import {initialWindowMetrics, SafeAreaInsetsContext} from 'react-native-safe-area-context';
import {GlassSurface} from './GlassSurface';
import {navigationHaptics} from '../utils/navigationHaptics';
import {useSheetDrag} from './useSheetDrag';

// Read the activity's live insets across the Modal boundary. Android dialogs
// can report zero when they first attach, even with three-button navigation.
export function useSheetInsets() {
  const current = React.useContext(SafeAreaInsetsContext);
  const initial = initialWindowMetrics?.insets;
  const sideNavigation = !!(current?.left || current?.right);
  const bottom = current?.bottom || (sideNavigation ? 0 : initial?.bottom ?? 0);
  const top = current?.top ?? initial?.top ?? 0;
  return {top, bottom, clearance: Math.max(bottom, 16) + 12};
}

export function useChoiceModal(enabled = true) {
  const [state, setState] = useState<'closed' | 'open' | 'closing'>('closed');
  const show = useCallback(() => setState('open'), []);
  const close = useCallback(() => setState(prev => prev === 'open' ? 'closing' : prev), []);
  const onClosed = useCallback(() => setState(prev => prev === 'closing' ? 'closed' : prev), []);
  // A removed Details screen cannot finish a modal's close animation.
  useLayoutEffect(() => { if (!enabled) setState('closed'); }, [enabled]);
  return {visible: enabled && state !== 'closed', closing: state === 'closing', show, close, onClosed};
}

type ModalProps = React.PropsWithChildren<{control: ReturnType<typeof useChoiceModal>; sheet?: boolean; cardStyle?: StyleProp<ViewStyle>;
  onLightweightEntry?: () => void; compactBottom?: boolean; diagnostic?: boolean; virtualizedBody?: boolean; compact?: boolean; instant?: boolean; floating?: boolean; backdropColor?: string; initialScale?: number; origin?: {x: number; y: number}; dragHeader?: React.ReactElement; staticContent?: boolean; scrollProps?: Pick<ScrollViewProps, 'style' | 'contentContainerStyle'>}>;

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

function ChoiceDialog({control, origin, instant, sheet = false, cardStyle, backdropColor, initialScale = 0.94, children}: ModalProps) {
  const {top, clearance} = useSheetInsets();
  const {width, height} = useWindowDimensions();
  const {closing, close, onClosed} = control;
  const phase = useRef(new Animated.Value(0)).current;
  // Offset the centered scale pivot to the touch point without measuring the panel every frame.
  const offset = (d: number) => phase.interpolate({inputRange: [0, 1], outputRange: [d * (1 - initialScale), 0]});
  useEffect(() => {
    if (instant) { phase.setValue(1); if (closing) onClosed(); return; }
    const motion = origin ? Animated.timing(phase, {toValue: closing ? 0 : 1, duration: 160,
      useNativeDriver: true, isInteraction: false}) : Animated.spring(phase, {toValue: closing ? 0 : 1, stiffness: closing ? 420 : 270,
      damping: closing ? 34 : 26, mass: 0.8, overshootClamping: true, useNativeDriver: true});
    motion.start(({finished}) => { if (finished && closing) onClosed(); });
    return () => motion.stop();
  }, [closing, instant, onClosed, phase, origin]);
  return <Modal visible transparent statusBarTranslucent={!Platform.isTV} navigationBarTranslucent={!Platform.isTV} animationType="none" onRequestClose={close}>
    <View style={[styles.layer, sheet && styles.bottom, !Platform.isTV && {paddingTop: top, paddingBottom: clearance}]}>
      <Animated.View pointerEvents="none" style={[styles.dim, backdropColor && {backgroundColor: backdropColor}, {opacity: phase}]} />
      <Pressable testID="choice-backdrop" accessible={false} focusable={false} onPress={close} style={StyleSheet.absoluteFill} />
      <Animated.View pointerEvents={closing ? 'none' : 'auto'} style={[sheet ? styles.sheet : styles.card, cardStyle,
        {opacity: phase}, sheet
          ? {transform: [{translateY: phase.interpolate({inputRange: [0, 1], outputRange: [64, 0]})}]}
          : {transform: [...(origin ? [{translateX: offset(origin.x - width / 2)}, {translateY: offset(origin.y - height / 2)}] : []),
            {scale: phase.interpolate({inputRange: [0, 1], outputRange: [initialScale, 1]})}]}]}>
        {children}
      </Animated.View>
    </View>
  </Modal>;
}

// Interactive rows already own touch-down. Give passive sheet content a responder
// below the pan handlers too, before the native Modal claims it in the bubble phase.
const claimStaticTouch = () => true;

function DraggableSheet({control, onLightweightEntry, compactBottom, virtualizedBody, compact, instant, sheet, backdropColor, dragHeader, staticContent, scrollProps, cardStyle, floating, children}: ModalProps) {
  const {top, bottom, clearance} = useSheetInsets();
  const {height: windowHeight} = useWindowDimensions();
  // Reserve the navigation strip outside the scrolling viewport, including
  // the virtualized log console. The filter is already above the entire dock.
  const insetStyle = !Platform.isTV && !floating && {
    paddingBottom: compactBottom ? Math.max(bottom, 18) : clearance,
    maxHeight: Math.min(windowHeight * (virtualizedBody ? .9 : .84), windowHeight - top - 8),
  };
  const content = insetStyle ? styles.insetContent : styles.scrollContent;
  const [extent, setExtent] = useState(0);
  const {translateY, height, scrollOffset, scroll, gestures} = useSheetDrag(control.close, control.onClosed, instant, !!(floating || compact), onLightweightEntry);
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
  return <Modal visible transparent statusBarTranslucent={!!floating || !Platform.isTV} navigationBarTranslucent={!!floating || !Platform.isTV} animationType="none" onRequestClose={control.close}>
    <View style={[styles.layer, styles.bottom]}>
      <Animated.View testID="sheet-scrim" pointerEvents="none" style={[styles.dim, backdropColor && {backgroundColor: backdropColor}, {opacity}]} />
      <Pressable testID="choice-backdrop" accessible={false} focusable={false} onPress={control.close} style={StyleSheet.absoluteFill} />
      <Animated.View testID="swipe-sheet" pointerEvents={control.closing ? 'none' : 'auto'} style={[styles.sheet, styles.dragSheet, cardStyle, insetStyle,
        {opacity: ready ? (floating ? opacity : 1) : 0, transform: [{translateY}]}]} onLayout={event => {
          const measured = event.nativeEvent.layout.height || 420;
          height.current = measured;
          setExtent(measured);
        }}>
        {!onLightweightEntry && <GlassSurface/>}
        <View collapsable={false} testID="sheet-drag-header" style={[styles.dragHeader, compact && styles.compactHeader]} {...gestures.header}>
          {staticContent
            ? <View collapsable={false} onStartShouldSetResponder={claimStaticTouch}>{dragHeader}</View>
            : dragHeader}
        </View>
        {/* The log console owns its virtualized scroll. Keep the sheet handle and actions fixed. */}
        {virtualizedBody ? children : <ScrollView ref={scroll} style={[styles.body, scrollProps?.style]} focusable={false}
          bounces={false} showsVerticalScrollIndicator={false} scrollEventThrottle={16}
          onScroll={event => { scrollOffset.current = event.nativeEvent.contentOffset.y; }}>
          <View collapsable={false} testID="sheet-drag-body" style={!staticContent && content}
            {...gestures.body} onTouchEnd={gestures.releaseScroll} onTouchCancel={gestures.releaseScroll}>
            <View collapsable={staticContent ? false : undefined}
              onStartShouldSetResponder={staticContent ? claimStaticTouch : undefined}
              style={[staticContent && content, scrollProps?.contentContainerStyle]}>{children}</View>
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
  insetContent: {paddingHorizontal: 18},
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
