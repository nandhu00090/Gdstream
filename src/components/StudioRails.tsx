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

export function watchDragProgress(start: number, dy: number, height: number) {
  return Math.max(0, Math.min(1, start - dy / Math.max(1, height)));
}

export function watchSnapOpen(progress: number, vy: number) {
  return Math.abs(vy) >= 0.45 ? vy < 0 : progress >= 0.5;
}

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

// RN resets dy on grant. Keep the capture distance and pick up a running spring
// at its current native position, including moves received before that value arrives.
function watchPan(motion: WatchMotion, opening: boolean, begin: () => void, settle: (open: boolean) => void) {
  let captured = 0, dy = 0, sequence = 0;
  let dragging = false;
  let start: number | undefined;
  let releaseVelocity: number | undefined;
  const invalidate = () => { ++sequence; dragging = false; };
  const update = () => {
    if (!dragging || start === undefined) return;
    const progress = watchDragProgress(start, dy, motion.height);
    motion.phase.setValue(progress);
    if (releaseVelocity !== undefined) {
      invalidate();
      settle(watchSnapOpen(progress, releaseVelocity));
    }
  };
  const responder = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => {
      const distance = opening ? -g.dy : g.dy;
      if (g.numberActiveTouches !== 1 || distance < 8 || distance < Math.abs(g.dx) * 1.3) return false;
      captured = g.dy;
      return true;
    },
    onPanResponderGrant: () => {
      const gesture = ++sequence;
      dragging = true;
      start = releaseVelocity = undefined;
      dy = captured;
      begin();
      motion.phase.stopAnimation(value => {
        if (gesture !== sequence) return;
        start = value;
        update();
      });
    },
    onPanResponderMove: (_, g) => { dy = captured + g.dy; update(); },
    onPanResponderRelease: (_, g) => { dy = captured + g.dy; releaseVelocity = g.vy; update(); },
    onPanResponderTerminate: () => {
      if (dragging) { invalidate(); settle(!opening); }
    },
  });
  return {...responder, invalidate};
}

export function WatchTray({cards, motion, preview, closing, close, closed, Button, gutters, viewport}: {
  cards: StudioCard[]; motion: WatchMotion; preview: boolean; closing: boolean; close: () => void;
  closed: () => void; Button: ButtonType; gutters: {paddingLeft: number; paddingRight: number; paddingBottom: number};
  viewport: {width: number; height: number};
}) {
  const {phase} = motion;
  const cardWidth = Math.min(240, Math.max(132, viewport.width * 0.24), Math.max(96, (viewport.height - 78) * 16 / 9));
  const [height, setHeight] = useState(motion.height);
  const translateY = React.useMemo(() => phase.interpolate({
    inputRange: [0, 1], outputRange: [height, 0],
  }), [phase, height]);
  useEffect(() => {
    if (!preview) motion.snap(!closing, closing ? closed : undefined);
  }, [motion, closing, closed, preview]);
  useEffect(() => () => { phase.stopAnimation(); phase.setValue(0); }, [phase]);
  const swipe = React.useMemo(() => watchPan(motion, false, () => {}, open => {
    if (open) motion.snap(true);
    else close();
  }), [motion, close]);
  React.useLayoutEffect(() => swipe.invalidate, [swipe, closing]);
  const horizontal = {paddingLeft: gutters.paddingLeft, paddingRight: gutters.paddingRight};
  return <View style={s.overlay} pointerEvents={preview ? 'none' : 'auto'}
    importantForAccessibility={preview || closing ? 'no-hide-descendants' : 'auto'}>
    <Animated.View testID="watch-scrim" pointerEvents="none" style={[StyleSheet.absoluteFill, s.scrim, {opacity: phase}]} />
    <Pressable testID="watch-backdrop" accessible={false} focusable={false} style={StyleSheet.absoluteFill} disabled={closing} onPress={close} />
    <Animated.View pointerEvents={closing ? 'none' : 'auto'} {...swipe.panHandlers} testID="watch-tray" onLayout={e => {
      const measured = e.nativeEvent.layout.height;
      if (measured > 0) { motion.height = measured; setHeight(measured); }
    }} style={[s.tray, {paddingBottom: gutters.paddingBottom,
      transform: [{translateY}]}]}>
      <View testID="watch-heading" style={[s.heading, horizontal]}><Text style={s.headingText}>Watch Next</Text>
        <Button catalog touchScaleOnly disabled={closing} style={s.close} activeScale={0.92} focusId="watch_close" accessibilityLabel="Close Watch Next" onPress={close}>
          <Icon name="close" size={22} color="white" /></Button></View>
      {cards.length ? <FlatList horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={horizontal}
        data={cards} keyExtractor={card => card.key}
        renderItem={({item, index}) => <Button catalog touchScaleOnly disabled={closing} focusedStyle={s.focus} focusId={'watch_card_' + index}
          accessibilityLabel={[item.title, ...item.tags].join(', ')} activeScale={0.96} pressedOpacity={0.84}
          style={[s.poster, {width: cardWidth}]} onPress={item.play}>
          {!!item.image && <Image source={{uri: item.image}} style={StyleSheet.absoluteFill} />}<ArtShade />
          {item.next && <View style={s.badge}><Text style={s.badgeText}>{item.tags[0]}</Text></View>}
          <Text numberOfLines={1} style={s.cardTitle}>{item.title}</Text>
          {!item.next && !!item.tags.length && <Text numberOfLines={1} style={s.meta}>{item.tags.join(' • ')}</Text>}
        </Button>} /> : <Text style={[s.meta, horizontal]}>No other titles available</Text>}
    </Animated.View>
  </View>;
}

export function WatchPeek({motion, open, setPreview, children}: React.PropsWithChildren<{
  motion: WatchMotion; open: () => void; setPreview: (value: boolean) => void;
}>) {
  const pan = React.useMemo(() => watchPan(motion, true, () => setPreview(true), opened => {
    if (opened) open();
    else motion.snap(false, () => setPreview(false));
  }), [open, motion, setPreview]);
  React.useLayoutEffect(() => pan.invalidate, [pan]);
  // Leave the scrubber to its own responder and horizontal swipes to the card rail.
  return <View {...pan.panHandlers}>{children}</View>;
}
const s = StyleSheet.create({
  hero: {borderRadius: 18, overflow: 'hidden', backgroundColor: '#07080C', marginHorizontal: 5, marginBottom: 16},
  content: {padding: 18, gap: 6, alignItems: 'flex-start'}, tags: {flexDirection: 'row', gap: 6},
  title: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 24, color: 'white', letterSpacing: -0.6},
  play: {backgroundColor: 'white', flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 14, paddingVertical: 5, borderRadius: 24},
  playLabel: {fontFamily: 'PlusJakartaSans-SemiBold', color: '#07080C'}, dots: {position: 'absolute', bottom: 22, right: 15, flexDirection: 'row'},
  overlay: {...StyleSheet.absoluteFill, justifyContent: 'flex-end', zIndex: 155},
  scrim: {backgroundImage: 'linear-gradient(180deg, rgba(7,8,12,0) 0%, rgba(7,8,12,0.08) 18%, rgba(7,8,12,0.52) 55%, rgba(7,8,12,0.95) 100%)'},
  tray: {paddingTop: 4},
  close: {width: 44, height: 44, borderRadius: 22, justifyContent: 'center', alignItems: 'center'},
  focus: {borderColor: '#FFFFFF'},
  heading: {flexDirection: 'row', marginBottom: 4, alignItems: 'center', justifyContent: 'space-between'},
  headingText: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 18, color: 'white'},
  poster: {aspectRatio: 16/9, padding: 10, marginRight: 10, justifyContent: 'flex-end', overflow: 'hidden', borderRadius: 12,
    backgroundColor: '#101118', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)'},
  badge: {position: 'absolute', top: 8, left: 8, backgroundColor: 'white', borderRadius: 9, paddingHorizontal: 7, paddingVertical: 2},
  badgeText: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 10, color: '#07080C'},
  cardTitle: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 14, color: 'white'}, meta: {fontFamily: 'PlusJakartaSans-Medium', color: '#B8BAC1', fontSize: 11, fontVariant: ['tabular-nums'], marginTop: 2},
});
