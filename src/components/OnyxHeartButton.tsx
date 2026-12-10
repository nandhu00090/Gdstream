import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, DeviceEventEmitter, Easing, Modal, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {CrystalSparkles, glass, GlassFinish, GlassPressable, nativeMotion, useGlassFeedback, useReducedMotion, type CatalogButton} from './OnyxGlass';
import {onyxHaptics} from '../utils/onyxHaptics';

const reactions = [
  {label: 'Loved', icon: 'favorite', color: '#FB7185'},
  {label: 'Fire', icon: 'local-fire-department', color: '#FB923C'},
  {label: 'Masterpiece', icon: 'auto-awesome', color: '#C084FC'},
  {label: 'Saved', icon: 'bookmark', color: '#38BDF8'},
];
type Point = {x: number; y: number};
const orbStep = 54;
const fanWidth = orbStep * reactions.length;
const ruby = 'linear-gradient(150deg, #9F1239, #E11D48)';

function ReactionFan({anchor, reduced, close, save}: {anchor: Point; reduced: boolean; close: () => void; save: (reaction: string) => void}) {
  const {width, height} = useWindowDimensions();
  const center = Math.max(fanWidth / 2 + 6, Math.min(width - fanWidth / 2 - 6, anchor.x));
  const above = anchor.y > 120;
  const [picked, setPicked] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const busy = useRef(false);
  const [bloom] = useState(() => reactions.map(() => new Animated.Value(reduced ? 1 : 0)));
  const absorb = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) { bloom.forEach(v => v.setValue(1)); return; }
    const open = Animated.stagger(36, bloom.map(v => Animated.spring(v, {...nativeMotion,
      toValue: 1, stiffness: 245, damping: 19, mass: .8})));
    open.start();
    return () => open.stop();
  }, [bloom, reduced]);
  useEffect(() => () => absorb.stopAnimation(), [absorb]);
  function choose(i: number) {
    if (busy.current) return;
    busy.current = true;
    save(reactions[i].label);
    if (reduced) { close(); return; }
    setPicked(i);
    Animated.timing(absorb, {...nativeMotion, toValue: 1, duration: 320, easing: Easing.inOut(Easing.quad)})
      .start(({finished}) => { if (finished) close(); });
  }
  return <Modal visible transparent statusBarTranslucent navigationBarTranslucent animationType="none" onRequestClose={close}>
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
      <Pressable testID="reaction-backdrop" style={[StyleSheet.absoluteFill, s.scrim]} accessible={false} focusable={false} onPress={close}/>
      {reactions.map(({label, icon, color}, i) => {
        const x = center + (i - 1.5) * orbStep;
        const y = Math.min(height - 42, Math.max(42, anchor.y + (above ? -1 : 1) * (i === 0 || i === 3 ? 65 : 88)));
        const visible = bloom[i];
        const enter = (delta: number) => visible.interpolate({inputRange: [0, 1], outputRange: [delta, 0]});
        const selected = picked === i;
        const lift = selected ? absorb.interpolate({inputRange: [0, .34, 1], outputRange: [0, -12, anchor.y - y]}) : 0;
        const returnX = selected ? absorb.interpolate({inputRange: [0, .34, 1], outputRange: [0, 0, anchor.x - x]}) : 0;
        return <Animated.View key={label} style={[s.choice, {left: x - orbStep / 2, top: y - 22,
          opacity: picked === null ? visible : absorb.interpolate({inputRange: [0, selected ? .6 : .25, 1], outputRange: [1, selected ? 1 : 0, 0]}),
          transform: [{translateX: Animated.add(enter(anchor.x - x), returnX)}, {translateY: Animated.add(enter(anchor.y - y), lift)},
            {scale: selected ? absorb.interpolate({inputRange: [0, .34, 1], outputRange: [1, 1.12, .35]}) :
              visible.interpolate({inputRange: [0, 1], outputRange: [.5, 1]})}]}]}>
          <Pressable android_disableSound accessibilityRole="button" accessibilityLabel={label} hasTVPreferredFocus={i === 0} focusable
            onFocus={() => { setFocused(i); onyxHaptics.tick(); }} onBlur={() => setFocused(null)} onPress={() => choose(i)} style={s.orbTarget}>
            <View style={[s.orb, focused === i && glass.focus]}><Icon name={icon} size={19} color={color}/></View>
            <Text numberOfLines={1} adjustsFontSizeToFit style={s.caption}>{label}</Text>
          </Pressable>
        </Animated.View>;
      })}
    </View>
  </Modal>;
}

export function OnyxHeartButton({saved, onToggle, onReaction, Button, buttonId}: {
  saved: boolean; onToggle: () => void; onReaction?: (reaction: string) => void; Button: CatalogButton; buttonId: string;
}) {
  const reduced = useReducedMotion();
  const feedback = useGlassFeedback(reduced);
  const tile = useRef<React.ComponentRef<typeof View>>(null);
  const [anchor, setAnchor] = useState<Point | null>(null);
  const [tvFocus, setTvFocus] = useState(false);
  const held = useRef(false);
  const open = useCallback(() => {
    tile.current?.measureInWindow((x, y, w, h) => {
      if (w > 0 && h > 0) {
        onyxHaptics.impact();
        setAnchor({x: x + w / 2, y: y + h / 2});
      }
    });
  }, []);
  // A TV remote reports Select down/up separately from the native button click.
  useEffect(() => {
    if (!Platform.isTV || !tvFocus || anchor) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = DeviceEventEmitter.addListener('onHWKeyEvent', ({eventType, eventKeyAction}) => {
      if (eventType !== 'select') return;
      if (eventKeyAction === 0 && timer === undefined) {
        held.current = false;
        timer = setTimeout(() => { held.current = true; open(); }, 500);
      } else if (eventKeyAction === 1) {
        clearTimeout(timer);
        timer = undefined;
      }
    });
    return () => { clearTimeout(timer); sub.remove(); };
  }, [tvFocus, anchor, open]);
  function save(reaction?: string) {
    if (reaction && onReaction) onReaction(reaction);
    else if (!saved) onToggle();
    if (!saved) onyxHaptics.confirm();
    feedback.celebrate();
  }
  return <View style={glass.slot} collapsable={false} ref={tile}>
    <Animated.View style={[s.fill, {transform: [{scale: feedback.scale}]}]}>
      <Button catalog Component={GlassPressable} focusId={buttonId} style={glass.tile} focusedStyle={glass.focus}
        accessibilityRole="button" accessibilityLabel="My List" accessibilityHint="Hold to choose a reaction"
        accessibilityActions={[{name: 'longpress', label: 'Choose a reaction'}]}
        onAccessibilityAction={({nativeEvent}: {nativeEvent: {actionName: string}}) => { if (nativeEvent.actionName === 'longpress') open(); }}
        accessibilityState={{selected: saved}} onPressIn={feedback.press} onPressOut={feedback.release}
        onFocus={Platform.isTV ? () => setTvFocus(true) : undefined} onBlur={Platform.isTV ? () => setTvFocus(false) : undefined}
        onLongPress={open} onPress={() => {
          if (held.current) { held.current = false; return; }
          if (saved) onToggle(); else save();
        }}>
        <GlassFinish active={saved} gradient={ruby} reduced={reduced}/>
        <Icon name={saved ? 'favorite' : 'favorite-border'} size={20} color={saved ? '#FFFFFF' : '#FB7185'}/>
        <Text numberOfLines={1} style={glass.label}>My List</Text>
      </Button>
      {!reduced && <CrystalSparkles phase={feedback.crystals}/>}
    </Animated.View>
    {anchor && <ReactionFan anchor={anchor} close={() => setAnchor(null)} save={save} reduced={reduced}/>}
  </View>;
}

const s = StyleSheet.create({
  fill: {flexGrow: 1}, scrim: {backgroundColor: 'rgba(5,6,10,0.42)'},
  choice: {position: 'absolute', width: orbStep}, orbTarget: {alignItems: 'center', gap: 3, minHeight: 48},
  orb: {alignItems: 'center', justifyContent: 'center', backgroundColor: '#181820', width: 40, height: 40, borderRadius: 20,
    borderWidth: 1, borderColor: '#FFFFFF30', borderTopColor: '#FFFFFF63',
    backgroundImage: 'linear-gradient(150deg, #38353F, #14151E 65%)'},
  caption: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 10, color: '#F8F7FC'},
});
