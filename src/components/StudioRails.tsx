import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, DeviceEventEmitter, Easing, FlatList, Image, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {ArtShade, MicroPill} from './CatalogArt';

export type StudioCard = {key: string; title: string; image?: string; tags: string[]; next?: boolean; play: () => void; details?: () => void};
type ButtonType = React.ComponentType<any>;

function Dot({active}: {active: boolean}) {
  const phase = useRef(new Animated.Value(active ? 1 : 0)).current;
  useEffect(() => {
    const motion = Animated.timing(phase, {toValue: active ? 1 : 0, duration: 230, easing: Easing.out(Easing.cubic), useNativeDriver: true});
    motion.start();
    return () => motion.stop();
  }, [active, phase]);
  return <Animated.View style={{marginHorizontal: 5, width: 6, height: 4, borderRadius: 3, backgroundColor: 'white',
    opacity: phase.interpolate({inputRange: [0, 1], outputRange: [0.35, 1]}),
    transform: [{scaleX: phase.interpolate({inputRange: [0, 1], outputRange: [1, 2.5]})}]}} />;
}

export function heroPosition(slot: number, count: number) {
  if (count < 2) return {real: 0, canonical: 0};
  const real = (Math.max(0, Math.min(count + 1, slot)) - 1 + count) % count;
  return {real, canonical: real + 1};
}

export function HeroCarousel({cards, active, Button, focused, restoreFocus}: {cards: StudioCard[]; active: boolean; Button: ButtonType;
  focused: () => void; restoreFocus: () => void}) {
  const [width, setWidth] = useState(useWindowDimensions().width || 360);
  const [page, setPage] = useState(0);
  const [touching, setTouching] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [tvFocus, setTvFocus] = useState(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const count = cards.length;
  const loop = count > 1;
  const firstSlot = loop ? 1 : 0;
  const slots = loop ? [cards[count - 1], ...cards, cards[0]] : cards;
  const scrollX = useRef(new Animated.Value(firstSlot * width)).current;
  const real = useRef(0);
  const movingTo = useRef<number | null>(null);
  const current = cards[Math.min(page, count - 1)];
  const settle = (slot: number) => {
    const position = heroPosition(slot, count);
    movingTo.current = null;
    real.current = position.real;
    setPage(position.real);
    if (slot !== position.canonical) scroll.current?.scrollTo({x: position.canonical * width, animated: false});
  };
  React.useLayoutEffect(() => {
    real.current = Math.max(0, Math.min(real.current, count - 1));
    setPage(real.current);
    movingTo.current = null;
    scroll.current?.scrollTo({x: (firstSlot + real.current) * width, animated: false});
  }, [width, count, firstSlot]);
  const step = useCallback((direction: number) => {
    if (count < 2 || movingTo.current !== null) return;
    const slot = real.current + 1 + direction;
    movingTo.current = slot;
    real.current = heroPosition(slot, count).real;
    setPage(real.current);
    scroll.current?.scrollTo({x: slot * width, animated: true});
  }, [count, width]);
  useEffect(() => {
    if (!active || touching || dragging || tvFocus || !loop) return;
    const timer = setTimeout(() => step(1), 5500);
    return () => clearTimeout(timer);
  }, [active, touching, dragging, tvFocus, loop, page, step]);
  useEffect(() => {
    if (!Platform.isTV || !tvFocus || !active || !loop) return;
    const sub = DeviceEventEmitter.addListener('onTVRemoteKey', ({keyCode}) => {
      if (keyCode !== 21 && keyCode !== 22) return;
      step(keyCode === 22 ? 1 : -1);
      requestAnimationFrame(restoreFocus);
    });
    return () => sub.remove();
  }, [active, tvFocus, loop, step, restoreFocus]);
  if (!current) return null;
  return <View style={s.hero} onLayout={e => { if (e.nativeEvent.layout.width) setWidth(e.nativeEvent.layout.width); }}>
    <Animated.ScrollView horizontal focusable={false} pagingEnabled snapToInterval={width} decelerationRate="fast" ref={scroll}
      contentOffset={{x: firstSlot * width, y: 0}} scrollEnabled={loop} showsHorizontalScrollIndicator={false}
      onTouchStart={() => setTouching(true)} onTouchEnd={() => setTouching(false)} onTouchCancel={() => setTouching(false)}
      onScrollBeginDrag={() => { movingTo.current = null; setDragging(true); }} onScrollEndDrag={() => setDragging(false)}
      scrollEventThrottle={16} onScroll={Animated.event([{nativeEvent: {contentOffset: {x: scrollX}}}], {
        useNativeDriver: true, listener: (e: import('react-native').NativeSyntheticEvent<import('react-native').NativeScrollEvent>) => {
          // Some Android versions finish scrollTo without a momentum-end event.
          const slot = movingTo.current;
          if (slot !== null && Math.abs(e.nativeEvent.contentOffset.x - slot * width) < 1) settle(slot);
        },
      })}
      onMomentumScrollEnd={e => settle(Math.round(e.nativeEvent.contentOffset.x / width))}>
      {slots.map((card, i) => {
        const clone = loop && (i === 0 || i === count + 1);
        const inputRange = [(i - 1) * width, i * width, (i + 1) * width];
        return <Animated.View key={(clone ? 'edge-' + i : 'real') + card.key}
          importantForAccessibility={!clone && i === real.current + firstSlot ? 'auto' : 'no-hide-descendants'}
          style={{width, aspectRatio: 16/9, justifyContent: 'flex-end',
            opacity: scrollX.interpolate({inputRange, outputRange: [0.83, 1, 0.83], extrapolate: 'clamp'}),
            transform: [{scale: scrollX.interpolate({inputRange, outputRange: [0.985, 1, 0.985], extrapolate: 'clamp'})}]}}>
          <Pressable focusable={false} accessibilityLabel={'Details • ' + card.title} style={StyleSheet.absoluteFill} onPress={card.details}>
            {!!card.image && <Image source={{uri: card.image}} resizeMode="cover" style={StyleSheet.absoluteFill} />}<ArtShade />
          </Pressable>
          <View pointerEvents="none" style={[s.content, {paddingBottom: 54}]}>
            <View pointerEvents="none" style={s.tags}>{card.tags.map(tag => <MicroPill key={tag} label={tag} />)}</View>
            <Text numberOfLines={2} style={s.title}>{card.title}</Text>
          </View>
        </Animated.View>;
      })}
    </Animated.ScrollView>
    <Button catalog touchScaleOnly focusId="featured_play" accessibilityLabel={'Play ' + current.title} accessibilityRole="button"
      activeScale={0.96} style={[s.play, {position: 'absolute', left: 18, bottom: 18}]}
      onFocus={() => {focused(); setTvFocus(!!Platform.isTV);}} onBlur={() => setTvFocus(false)} onPress={current.play}>
      <Icon name="play-arrow" size={18} color="#07080C" /><Text style={s.playLabel}>Play</Text>
    </Button>
    <View pointerEvents="none" style={s.dots}>{cards.map((card, i) => <Dot key={card.key} active={page === i} />)}</View>
  </View>;
}

export function watchGesture(dy: number, dx: number, vy: number, opening: boolean) {
  const distance = opening ? -dy : dy;
  return {capture: distance >= 24 && distance > Math.abs(dx) * 1.25,
    commit: distance >= 36 || (distance >= 12 && (opening ? -vy : vy) >= 0.35)};
}

// Peek and drawer share a value so crossing the release threshold continues from the finger.
export function useWatchMotion() {
  return React.useMemo(() => {
    const phase = new Animated.Value(0);
    return {
      phase, height: 180,
      snap(open: boolean, done?: () => void) {
        Animated.spring(phase, {toValue: open ? 1 : 0, damping: 26, stiffness: 275, mass: 0.85,
          overshootClamping: true, useNativeDriver: true}).start(({finished}) => { if (finished) done?.(); });
      },
    };
  }, []);
}
type WatchMotion = ReturnType<typeof useWatchMotion>;

function WatchPoster({index, children}: React.PropsWithChildren<{index: number}>) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const motion = Animated.timing(phase, {toValue: 1, duration: 190, delay: Math.min(index, 5) * 30,
      easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false});
    motion.start();
    return () => motion.stop();
  }, [index, phase]);
  return <Animated.View style={{opacity: phase, transform: [{translateY: phase.interpolate({inputRange: [0,1], outputRange: [8,0]})}]}}>{children}</Animated.View>;
}

// RN resets dy on responder grant. Carry the distance traveled before capture
// so a 36dp swipe doesn't need to travel another 36dp after the initial 24dp.
function watchPan(opening: boolean, begin: () => void, move: (dy: number) => void,
  commit: () => void, cancel: () => void) {
  let captured = 0;
  return PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => {
      if (g.numberActiveTouches !== 1 || !watchGesture(g.dy, g.dx, g.vy, opening).capture) return false;
      captured = g.dy;
      return true;
    },
    onPanResponderGrant: () => { begin(); move(captured); },
    onPanResponderMove: (_, g) => move(captured + g.dy),
    onPanResponderRelease: (_, g) => watchGesture(captured + g.dy, g.dx, g.vy, opening).commit ? commit() : cancel(),
    onPanResponderTerminate: cancel,
  });
}

export function WatchTray({cards, motion, preview, closing, close, closed, Button}: {cards: StudioCard[];
  motion: WatchMotion; preview: boolean; closing: boolean; close: () => void; closed: () => void; Button: ButtonType}) {
  const {phase} = motion;
  const {width} = useWindowDimensions();
  const cardWidth = Math.max(142, Math.min(242, width * 0.255));
  const [height, setHeight] = useState(motion.height);
  useEffect(() => {
    if (!preview) motion.snap(!closing, closing ? closed : undefined);
  }, [motion, closing, closed, preview]);
  useEffect(() => () => { phase.stopAnimation(); phase.setValue(0); }, [phase]);
  const swipe = React.useMemo(() => {
    let start = 1;
    return watchPan(false, () => phase.stopAnimation(v => { start = v; }),
      dy => phase.setValue(Math.max(0, Math.min(1, start - dy / motion.height))), close, () => motion.snap(true));
  }, [motion, phase, close]);
  return <View style={s.overlay} pointerEvents={preview ? "none" : "auto"} importantForAccessibility={preview ? "no-hide-descendants" : "auto"}>
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, s.scrim, {opacity: phase}]} />
    <Pressable accessible={false} focusable={false} style={StyleSheet.absoluteFill} onPress={close} />
    <Animated.View {...swipe.panHandlers} testID="watch-tray" onLayout={e => {
      const measured = e.nativeEvent.layout.height;
      if (measured > 0) { motion.height = measured; setHeight(measured); }
    }} style={[s.tray, {transform: [{translateY: phase.interpolate({inputRange: [0,1], outputRange: [height,0]})}]}]}>
      <View style={s.handle} /><View style={s.heading}><Text style={s.headingText}>Watch Next</Text>
        <Button catalog touchScaleOnly focusId="watch_close" accessibilityLabel="Close Watch Next" onPress={close}><Icon name="close" size={23} color="white" /></Button></View>
      {cards.length ? <FlatList horizontal showsHorizontalScrollIndicator={false} data={cards} keyExtractor={card => card.key}
        renderItem={({item, index}) => <WatchPoster index={index}><Button catalog touchScaleOnly focusedStyle={s.focus} hasTVPreferredFocus={index === 0} focusId={'watch_card_' + index} accessibilityLabel={item.title}
          activeScale={0.96} style={[s.poster, {width: cardWidth}]} onPress={item.play}>
          {!!item.image && <Image source={{uri: item.image}} style={StyleSheet.absoluteFill} />}<ArtShade />
          {item.next && <View style={s.badge}><Text style={s.badgeText}>{item.tags[0]}</Text></View>}
          <Text numberOfLines={1} style={s.cardTitle}>{item.title}</Text>
          {!item.next && <Text numberOfLines={1} style={s.meta}>{item.tags.join(' • ')}</Text>}
        </Button></WatchPoster>} /> : <Text style={s.meta}>No other titles available</Text>}
    </Animated.View>
  </View>;
}
export function WatchPeek({cards, motion, open, setPreview, children}: React.PropsWithChildren<{
  cards: StudioCard[]; motion: WatchMotion; open: () => void; setPreview: (value: boolean) => void;
}>) {
  const pan = React.useMemo(() => {
    const move = (dy: number) => motion.phase.setValue(Math.max(0, Math.min(1, -dy / motion.height)));
    const cancel = () => motion.snap(false, () => setPreview(false));
    return watchPan(true, () => { motion.phase.stopAnimation(); setPreview(true); }, move, open, cancel);
  }, [open, motion, setPreview]);
  // Only the actions and this bottom strip capture vertical drags. The scrubber is a sibling.
  return <View {...pan.panHandlers}>{children}<Pressable testID="watch-handle" accessible={false} focusable={false}
    onPress={open} style={s.peek}><View style={s.handle} /><View style={s.peekCards}>
    {cards.slice(0, 5).map(card => <View key={card.key} style={s.peekCard}>
      {!!card.image && <Image source={{uri: card.image}} style={StyleSheet.absoluteFill} />}
    </View>)}
  </View></Pressable></View>;
}
const s = StyleSheet.create({
  hero: {borderRadius: 18, overflow: 'hidden', backgroundColor: '#07080C', marginHorizontal: 5, marginBottom: 16},
  content: {padding: 18, gap: 6, alignItems: 'flex-start'}, tags: {flexDirection: 'row', gap: 6},
  title: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 24, color: 'white', letterSpacing: -0.6},
  play: {backgroundColor: 'white', flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 14, paddingVertical: 5, borderRadius: 24},
  playLabel: {fontFamily: 'PlusJakartaSans-SemiBold', color: '#07080C'}, dots: {position: 'absolute', bottom: 22, right: 15, flexDirection: 'row'},
  overlay: {...StyleSheet.absoluteFill, justifyContent: 'flex-end', zIndex: 155},
  scrim: {backgroundColor: 'rgba(0,0,0,0.18)'},
  tray: {backgroundColor: 'rgba(10,12,18,0.64)', padding: 14, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.16)'},
  handle: {width: 34, height: 3, backgroundColor: '#FFFFFF', alignSelf: 'center', borderRadius: 4},
  focus: {borderColor: '#FFFFFF'},
  heading: {flexDirection: 'row', marginVertical: 9, alignItems: 'center', justifyContent: 'space-between'},
  headingText: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 18, color: 'white'},
  poster: {aspectRatio: 16/9, padding: 10, marginRight: 10, justifyContent: 'flex-end', overflow: 'hidden', borderRadius: 12,
    backgroundColor: '#101118', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)'},
  badge: {position: 'absolute', top: 8, left: 8, backgroundColor: 'white', borderRadius: 9, paddingHorizontal: 7, paddingVertical: 2},
  badgeText: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 10, color: '#07080C'},
  cardTitle: {fontFamily: 'PlusJakartaSans-SemiBold', color: 'white'}, meta: {fontFamily: 'PlusJakartaSans-Medium', color: '#B8BAC1', fontSize: 11},
  peek: {height: 34, gap: 6, paddingTop: 5, overflow: 'hidden'}, peekCards: {flexDirection: 'row', gap: 9}, peekCard: {width: '24%', aspectRatio: 16/9, borderRadius: 12, overflow: 'hidden', backgroundColor: '#16171D', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)'},
});
