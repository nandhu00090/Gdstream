import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, DeviceEventEmitter, Easing, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {useTitleArtwork} from './tmdbArtwork';
import {ArtShade, MicroPill} from './CatalogArt';

export type StudioCard = {key: string; title: string; image?: string; artTarget?: string; tags: string[]; play: () => void; details?: () => void};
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

function HeroTitle({title, logo, aspect, width}: {title: string; logo?: string | null; aspect?: number | null; width: number}) {
  const [loaded, setLoaded] = useState(false);
  return <View style={{width, height: 52, justifyContent: 'center'}}>
    {!loaded && <Text numberOfLines={2} adjustsFontSizeToFit style={s.title}>{title}</Text>}
    {!!logo && <Image accessible={false} source={{uri: logo}} resizeMode="contain"
      onLoad={() => setLoaded(true)} onError={() => setLoaded(false)}
      style={{position: 'absolute', left: 0, width: Math.min(width, 52 * (aspect || 3)), height: 52,
        opacity: loaded ? 1 : 0, filter: [{dropShadow: {offsetX: 0, offsetY: 1, standardDeviation: 2, color: '#07080C'}}]}} />}
  </View>;
}

function HeroArt({card, width}: {card: StudioCard; width: number}) {
  const art = useTitleArtwork(card.artTarget || '');
  const image = art?.heroBackdropUrl || card.image;
  return <>
    <Pressable focusable={false} accessibilityLabel={'Details • ' + card.title} style={StyleSheet.absoluteFill} onPress={card.details}>
      {!!image && <Image source={{uri: image}} resizeMode="cover" style={StyleSheet.absoluteFill} />}<ArtShade />
    </Pressable>
    <View pointerEvents="none" style={[s.content, {paddingBottom: 54}]}>
      <View style={s.tags}>{card.tags.map(tag => <MicroPill key={tag} label={tag} />)}</View>
      <HeroTitle key={art?.logoUrl || 'text'} title={card.title} logo={art?.logoUrl} aspect={art?.logoAspectRatio} width={width * 0.68} />
    </View>
  </>;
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
          <HeroArt card={card} width={width} />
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

const s = StyleSheet.create({
  hero: {borderRadius: 18, overflow: 'hidden', backgroundColor: '#07080C', marginHorizontal: 5, marginBottom: 16},
  content: {padding: 18, gap: 6, alignItems: 'flex-start'}, tags: {flexDirection: 'row', gap: 6},
  title: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 24, color: 'white', letterSpacing: -0.6},
  play: {backgroundColor: 'white', flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 14, paddingVertical: 5, borderRadius: 24},
  playLabel: {fontFamily: 'PlusJakartaSans-SemiBold', color: '#07080C'}, dots: {position: 'absolute', bottom: 22, right: 15, flexDirection: 'row'},
});
