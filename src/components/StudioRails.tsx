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

export function HeroCarousel({cards, active, Button, focused, restoreFocus}: {cards: StudioCard[]; active: boolean; Button: ButtonType;
  focused: () => void; restoreFocus: () => void}) {
  const [width, setWidth] = useState(useWindowDimensions().width || 360);
  const [page, setPage] = useState(0);
  const [touching, setTouching] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [tvFocus, setTvFocus] = useState(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const index = Math.min(page, cards.length - 1);
  const go = useCallback((i: number, animated = true) => {
    setPage(i);
    scroll.current?.scrollTo({x: i * width, animated});
  }, [width]);
  useEffect(() => {
    scroll.current?.scrollTo({x: Math.max(0, index) * width, animated: false});
  }, [width]); // Preserve the page across rotations.
  useEffect(() => {
    if (page >= cards.length && cards.length) go(0, false);
  }, [cards.length, page, go]);
  useEffect(() => {
    if (!active || touching || dragging || tvFocus || cards.length < 2) return;
    const timer = setTimeout(() => go((index + 1) % cards.length), 5500);
    return () => clearTimeout(timer);
  }, [active, touching, dragging, tvFocus, cards.length, index, go]);
  useEffect(() => {
    if (!Platform.isTV || !tvFocus || !active || cards.length < 2) return;
    const sub = DeviceEventEmitter.addListener('onTVRemoteKey', ({keyCode}) => {
      if (keyCode !== 21 && keyCode !== 22) return;
      go((index + (keyCode === 22 ? 1 : -1) + cards.length) % cards.length);
      requestAnimationFrame(restoreFocus);
    });
    return () => sub.remove();
  }, [active, tvFocus, cards.length, index, go, restoreFocus]);
  return <View style={s.hero} onLayout={e => { if (e.nativeEvent.layout.width) setWidth(e.nativeEvent.layout.width); }}>
    <ScrollView horizontal pagingEnabled snapToInterval={width} decelerationRate="fast" ref={scroll} showsHorizontalScrollIndicator={false}
      onTouchStart={() => setTouching(true)} onTouchEnd={() => setTouching(false)} onTouchCancel={() => setTouching(false)}
      onScrollBeginDrag={() => setDragging(true)} onScrollEndDrag={() => setDragging(false)}
      onMomentumScrollEnd={e => setPage(Math.min(cards.length - 1, Math.max(0, Math.round(e.nativeEvent.contentOffset.x / width))))}>
      {cards.map((card, i) => <View key={card.key} style={{width, aspectRatio: 16/9, justifyContent: 'flex-end'}}
        importantForAccessibility={index === i ? 'auto' : 'no-hide-descendants'}>
        <Pressable focusable={false} accessibilityLabel={'Details • ' + card.title} style={StyleSheet.absoluteFill} onPress={card.details}>
          {!!card.image && <Image source={{uri: card.image}} resizeMode="cover" style={StyleSheet.absoluteFill} />}<ArtShade />
        </Pressable>
        <View pointerEvents="box-none" style={s.content}>
          <View pointerEvents="none" style={s.tags}>{card.tags.map(tag => <MicroPill key={tag} label={tag} />)}</View>
          <Text onPress={card.details} numberOfLines={2} style={s.title}>{card.title}</Text>
          <Button catalog touchScaleOnly disabled={i !== index} focusId={i === index ? 'featured_play' : undefined}
            accessibilityLabel={'Play ' + card.title} accessibilityRole="button" activeScale={0.96} style={s.play}
            onFocus={() => {focused(); setTvFocus(!!Platform.isTV);}} onBlur={() => setTvFocus(false)} onPress={card.play}>
            <Icon name="play-arrow" size={18} color="#07080C" /><Text style={s.playLabel}>Play</Text>
          </Button>
        </View>
      </View>)}
    </ScrollView>
    <View pointerEvents="none" style={s.dots}>{cards.map((card, i) => <Dot key={card.key} active={index === i} />)}</View>
  </View>;
}

export function WatchTray({cards, closing, close, closed, Button}: {cards: StudioCard[]; closing: boolean; close: () => void; closed: () => void; Button: ButtonType}) {
  const phase = useRef(new Animated.Value(0)).current;
  const {width} = useWindowDimensions();
  const cardWidth = Math.max(142, Math.min(242, width * 0.255));
  useEffect(() => {
    const motion = Animated.spring(phase, {toValue: closing ? 0 : 1, damping: 28, stiffness: 265, mass: 0.8, overshootClamping: true, useNativeDriver: true});
    motion.start(({finished}) => { if (finished && closing) closed(); });
    return () => motion.stop();
  }, [phase, closing, closed]);
  const swipe = React.useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => g.dy > 12 && g.dy > Math.abs(g.dx) * 1.4,
    onPanResponderRelease: (_, g) => { if (g.dy > 30) close(); },
  }), [close]);
  return <View style={s.overlay}>
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, s.scrim, {opacity: phase}]} />
    <Pressable accessible={false} focusable={false} style={StyleSheet.absoluteFill} onPress={close} />
    <Animated.View {...swipe.panHandlers} style={[s.tray, {opacity: phase, transform: [{translateY: phase.interpolate({inputRange: [0,1], outputRange: [176,0]})}]}]}>
      <View style={s.handle} /><View style={s.heading}><Text style={s.headingText}>Watch Next</Text>
        <Button touchScaleOnly focusId="watch_close" accessibilityLabel="Close Watch Next" onPress={close}><Icon name="close" size={23} color="white" /></Button></View>
      {cards.length ? <FlatList horizontal showsHorizontalScrollIndicator={false} data={cards} keyExtractor={card => card.key}
        renderItem={({item, index}) => <Button catalog touchScaleOnly hasTVPreferredFocus={index === 0} focusId={'watch_card_' + index} accessibilityLabel={item.title}
          activeScale={0.96} style={[s.poster, {width: cardWidth}]} onPress={item.play}>
          {!!item.image && <Image source={{uri: item.image}} style={StyleSheet.absoluteFill} />}<ArtShade />
          {item.next && <View style={s.badge}><Text style={s.badgeText}>{item.tags[0]}</Text></View>}
          <Text numberOfLines={1} style={s.cardTitle}>{item.title}</Text>
          {!item.next && <Text numberOfLines={1} style={s.meta}>{item.tags.join(' • ')}</Text>}
        </Button>} /> : <Text style={s.meta}>No other titles available</Text>}
    </Animated.View>
  </View>;
}
export function WatchPeek({cards, open, children}: React.PropsWithChildren<{cards: StudioCard[]; open: () => void}>) {
  const pan = React.useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => g.numberActiveTouches === 1 && g.dy < -6 && -g.dy > Math.abs(g.dx),
    onPanResponderRelease: (_, g) => {if (g.dy < -16) open();},
  }), [open]);
  return <View {...pan.panHandlers}>{children}<View style={s.peek} pointerEvents="none">
    {cards.slice(0, 5).map(card => <View key={card.key} style={s.peekCard}>
      {!!card.image && <Image source={{uri: card.image}} style={StyleSheet.absoluteFill} />}
    </View>)}
  </View></View>;
}
const s = StyleSheet.create({
  hero: {borderRadius: 18, overflow: 'hidden', backgroundColor: '#07080C', marginHorizontal: 5, marginBottom: 16},
  content: {padding: 18, gap: 6, alignItems: 'flex-start'}, tags: {flexDirection: 'row', gap: 6},
  title: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 24, color: 'white', letterSpacing: -0.6},
  play: {backgroundColor: 'white', flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 14, paddingVertical: 5, borderRadius: 24},
  playLabel: {fontFamily: 'PlusJakartaSans-SemiBold', color: '#07080C'}, dots: {position: 'absolute', bottom: 22, right: 15, flexDirection: 'row'},
  overlay: {...StyleSheet.absoluteFill, justifyContent: 'flex-end', zIndex: 155},
  scrim: {backgroundImage: 'linear-gradient(180deg, transparent, rgba(7,8,12,0.36) 35%, rgba(7,8,12,0.96))'},
  tray: {backgroundColor: 'rgba(10,11,16,0.94)', padding: 14, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderTopWidth: 1, borderColor: 'rgba(255,255,255,0.1)'},
  handle: {width: 34, height: 3, backgroundColor: '#86878C', alignSelf: 'center', borderRadius: 4},
  heading: {flexDirection: 'row', marginVertical: 9, alignItems: 'center', justifyContent: 'space-between'},
  headingText: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 18, color: 'white'},
  poster: {aspectRatio: 16/9, padding: 10, marginRight: 10, justifyContent: 'flex-end', overflow: 'hidden', borderRadius: 12,
    backgroundColor: '#101118', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)'},
  badge: {position: 'absolute', top: 8, left: 8, backgroundColor: 'white', borderRadius: 9, paddingHorizontal: 7, paddingVertical: 2},
  badgeText: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 10, color: '#07080C'},
  cardTitle: {fontFamily: 'PlusJakartaSans-SemiBold', color: 'white'}, meta: {fontFamily: 'PlusJakartaSans-Medium', color: '#B8BAC1', fontSize: 11},
  peek: {height: 16, overflow: 'hidden', flexDirection: 'row', gap: 9}, peekCard: {width: '24%', aspectRatio: 16/9, borderRadius: 12, overflow: 'hidden', backgroundColor: '#16171D', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)'},
});
