import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, DeviceEventEmitter, Easing, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {useTitleArtwork} from './tmdbArtwork';

export interface HeroCard {
  key: string; title: string; image?: string; artTarget?: string;
  certification?: string | null; genres?: string[]; year?: string; resolution?: string; rating?: number; details: () => void;
}
type ButtonType = React.ComponentType<any>;

function Dot({active}: {active: boolean}) {
  const phase = useRef(new Animated.Value(active ? 1 : 0)).current;
  useEffect(() => {
    const motion = Animated.timing(phase, {toValue: active ? 1 : 0, duration: 230, easing: Easing.out(Easing.cubic), useNativeDriver: true});
    motion.start();
    return () => motion.stop();
  }, [active, phase]);
  return <Animated.View style={{marginHorizontal: 3.5, width: 4, height: 4, borderRadius: 3, backgroundColor: 'white',
    opacity: phase.interpolate({inputRange: [0, 1], outputRange: [0.35, 1]}),
    transform: [{scaleX: phase.interpolate({inputRange: [0, 1], outputRange: [1, 2.5]})}]}} />;
}

function HeroTitle({title, logo, aspect, width}: {title: string; logo?: string | null; aspect?: number | null; width: number}) {
  const [loaded, setLoaded] = useState(false);
  const ratio = aspect && Number.isFinite(aspect) && aspect > 0 ? aspect : 3;
  const logoWidth = Math.min(width, 50 * ratio);
  return <View style={{width, height: 50, justifyContent: 'flex-end'}}>
    {!loaded && <Text numberOfLines={2} adjustsFontSizeToFit style={s.title}>{title}</Text>}
    {!!logo && <Image accessible={false} source={{uri: logo}} resizeMode="contain"
      onLoad={() => setLoaded(true)} onError={() => setLoaded(false)}
      style={{position: 'absolute', left: 0, bottom: 0, width: logoWidth, height: logoWidth / ratio,
        opacity: loaded ? 1 : 0, filter: [{dropShadow: {offsetX: 0, offsetY: 1, standardDeviation: 2, color: '#07080C'}}]}} />}
  </View>;
}

function HeroArt({card, width}: {card: HeroCard; width: number}) {
  const art = useTitleArtwork(card.artTarget || '');
  const image = art?.heroBackdropUrl || card.image;
  return <Pressable accessible={false} focusable={false} style={StyleSheet.absoluteFill} onPress={card.details}>
    {!!image && <Image accessible={false} source={{uri: image}} resizeMode="cover" style={StyleSheet.absoluteFill} />}
    {!!art?.heroBackdropUrl && art.heroBackdropIsTextless === true && <>
      <View pointerEvents="none" style={s.vignette} />
      <View pointerEvents="none" style={s.content}>
        <HeroTitle key={art.logoUrl || 'text'} title={card.title} logo={art.logoUrl} aspect={art.logoAspectRatio}
          width={Math.min(width * 0.70, Math.max(0, width - 32))} />
      </View>
    </>}
  </Pressable>;
}

function HeroMetadata({card}: {card: HeroCard}) {
  const rating = card.rating && Number.isFinite(card.rating) && card.rating > 0 ? '★ ' + card.rating.toFixed(1) : '';
  const resolution = card.resolution?.trim();
  const uhd = /^(?:2160p|4k(?: uhd)?|uhd)$/i.test(resolution || '');
  const quality = uhd ? '4K' : resolution;
  const detail = [card.year, ...(card.genres ?? [])].filter(Boolean).join(' • ');
  return <View style={s.strip} testID="hero-metadata">
    <View style={s.metaLeft}>
      {!!card.certification && <View style={s.certificationBox}>
        <Text numberOfLines={1} style={s.chipText}>{card.certification}</Text>
      </View>}
      {!!rating && <Text numberOfLines={1} style={[s.metaText, s.rating]}>{rating}</Text>}
      {!!detail && <Text numberOfLines={1} ellipsizeMode="tail" style={[s.metaText, s.description]}>{detail}</Text>}
    </View>
    {!!quality && <View style={[s.qualityBox, uhd && s.uhdBox]}>
      <Text numberOfLines={1} style={[s.chipText, uhd && s.uhdText]}>{quality}</Text>
    </View>}
  </View>;
}

export function heroPosition(slot: number, count: number) {
  if (count < 2) return {real: 0, canonical: 0};
  const real = (Math.max(0, Math.min(count + 1, slot)) - 1 + count) % count;
  return {real, canonical: real + 1};
}

export function HeroCarousel({cards, active, Button, focused, restoreFocus}: {cards: HeroCard[]; active: boolean; Button: ButtonType;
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
  return <View style={s.section} onLayout={e => { if (e.nativeEvent.layout.width) setWidth(e.nativeEvent.layout.width); }}>
    <Button catalog touchScaleOnly focusScale={1} activeScale={1} glowBorderRadius={18}
      focusId="featured_details" accessibilityRole="button" accessibilityLabel={'Details • ' + current.title}
      onFocus={() => { focused(); setTvFocus(!!Platform.isTV); }} onBlur={() => setTvFocus(false)}
      style={s.hero} onPress={current.details}>
      <Animated.ScrollView horizontal focusable={false} accessible={false} importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden pointerEvents={Platform.isTV ? 'none' : 'auto'} pagingEnabled snapToInterval={width} decelerationRate="fast" ref={scroll}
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
            style={{width, aspectRatio: 16/9, justifyContent: 'flex-end',
              opacity: scrollX.interpolate({inputRange, outputRange: [0.83, 1, 0.83], extrapolate: 'clamp'}),
              transform: [{scale: scrollX.interpolate({inputRange, outputRange: [0.985, 1, 0.985], extrapolate: 'clamp'})}]}}>
            <HeroArt card={card} width={width} />
          </Animated.View>;
        })}
      </Animated.ScrollView>
    </Button>
    <HeroMetadata card={current} />
    <View pointerEvents="none" accessible focusable={false} accessibilityLabel={`Featured title ${page + 1} of ${count}`} style={s.dots}>
      {cards.map((card, i) => <Dot key={card.key} active={page === i} />)}
    </View>
  </View>;
}

const s = StyleSheet.create({
  section: {marginHorizontal: 5, marginBottom: 12},
  hero: {borderRadius: 18, overflow: 'hidden', backgroundColor: '#07080C'},
  content: {position: 'absolute', left: 16, bottom: 12},
  vignette: {...StyleSheet.absoluteFill,
    backgroundImage: 'linear-gradient(180deg, transparent 44%, rgba(7,8,12,0.12) 68%, rgba(7,8,12,0.62) 100%)'},
  title: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 24, color: '#FFFFFF', letterSpacing: -0.6},
  strip: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 30,
    paddingHorizontal: 4, paddingTop: 6},
  metaLeft: {flex: 1, minWidth: 0, marginRight: 10, flexDirection: 'row', alignItems: 'center', gap: 7},
  metaText: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 12, fontVariant: ['tabular-nums']},
  rating: {color: '#F6D69C'},
  description: {flexShrink: 1, minWidth: 0, color: '#C4C5CD'},
  certificationBox: {maxWidth: '44%', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: 'rgba(255,255,255,0.10)', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1},
  qualityBox: {flexShrink: 0, borderWidth: StyleSheet.hairlineWidth, borderColor: '#828794', borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.04)', paddingHorizontal: 6, paddingVertical: 1},
  chipText: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 11, fontVariant: ['tabular-nums'], color: '#E2E3E8'},
  uhdBox: {borderColor: '#AD9066', backgroundColor: 'rgba(222,183,113,0.07)'},
  uhdText: {color: '#F6D69C'},
  dots: {alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingVertical: 5},
});
