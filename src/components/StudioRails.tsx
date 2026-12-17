import {heroAmbientColor, heroImageLoaded, markHeroImageLoaded, prefetchHeroImage} from './heroAmbient';
import {ObsidianShimmer} from './ObsidianShimmer';
import {HeroAmbientSource} from './HeroAmbientFrame';
import {useReducedMotion} from './OnyxGlass';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, DeviceEventEmitter, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {useTitleArtwork, type TitleArtwork} from './tmdbArtwork';
import {displayArtwork, largeArtworkScreen} from './imageSizing';
import {distinctBackdrop} from './tmdbBackdrops';
import {heroTextCache} from './heroTextDetection';

export interface HeroCard {
  key: string; title: string; image?: string; alternateImage?: string; artTarget?: string; showTitle?: boolean;
  certification?: string | null; genres?: string[]; year?: string; resolution?: string; rating?: number; details: (key: string) => void;
}
type ButtonType = React.ComponentType<any>;

interface SlideProps {
  id: string; title: string; target?: string; fallback?: string; alternateImage?: string; showTitle?: boolean; details: HeroCard['details'];
  width: number; large: boolean; warm: boolean; selected: boolean; slot: number; scrollX: Animated.Value;
  mobileMotion: boolean; reveal: Animated.Value;
}

const HeroSlide = React.memo(function HeroSlide(props: SlideProps) {
  const art = useTitleArtwork(props.target || '', undefined, false, props.warm);
  const landscape = distinctBackdrop(art?.heroBackdropUrl, art?.posterUrl);
  const primary = displayArtwork(landscape || props.fallback || art?.posterUrl, 'hero', props.large);
  const [failed, setFailed] = useState<string>();
  const image = primary && failed === primary && props.alternateImage ? props.alternateImage : primary;
  const retryWithPoster = useCallback(() => setFailed(primary), [primary]);
  const canRetry = props.alternateImage && props.alternateImage !== image;
  const logo = landscape && art?.heroBackdropIsTextless ? displayArtwork(art.logoUrl, 'thumbnail') : undefined;
  const ambient = React.useContext(HeroAmbientSource);
  useEffect(() => {
    if (!props.warm) return;
    if (image) void heroAmbientColor(image);
    if (logo) void prefetchHeroImage(logo);
    if (props.selected) ambient(image);
  }, [props.warm, props.selected, image, logo, ambient]);
  return <SlideArtwork key={JSON.stringify([image, logo, art?.heroBackdropIsTextless, art?.unverifiedTextlessBackdrop, props.title])}
    {...props} art={art} image={image} logo={logo} retryImage={canRetry ? retryWithPoster : undefined}/>;
});

function SlideArtwork({id, title, target, details, width, warm, selected, slot, scrollX, mobileMotion, reveal, art, image, logo, showTitle, retryImage}:
  SlideProps & {art?: TitleArtwork | null; image?: string; logo?: string; retryImage?: () => void}) {
  const backdrop = art?.heroBackdropIsTextless && distinctBackdrop(art.heroBackdropUrl, art.posterUrl);
  const [decision, setDecision] = useState(() => {
    if (!backdrop) return showTitle ? 'show' : 'hide';
    const baked = heroTextCache.cachedVerdict(backdrop);
    if (baked) return 'hide';
    return !logo || baked === false ? 'show' : 'pending';
  });
  // A remembered load avoids replaying the entrance. Still wait for both native
  // views to display their bitmaps: Fresco can evict a decoded image between visits.
  const [seen] = useState(() => heroImageLoaded(image) && (!logo || decision === 'hide' || heroImageLoaded(logo)));
  const [backdropReady, setBackdropReady] = useState(!image);
  useEffect(() => {
    if (!selected || !warm || backdropReady || !retryImage) return;
    const timeout = setTimeout(retryImage, 3500);
    return () => clearTimeout(timeout);
  }, [selected, warm, backdropReady, retryImage]);
  const [logoState, setLogoState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  useEffect(() => {
    if (!warm || !backdrop || decision !== 'pending') return;
    let live = true;
    // A zero vote count says nothing about text. Respect a positive OCR result,
    // otherwise use TMDB's explicit No Language tag even on devices without OCR.
    void heroTextCache.check(backdrop, title, false).then(baked => {
      if (live) setDecision(baked ? 'hide' : 'show');
    });
    return () => { live = false; };
  }, [warm, backdrop, title, decision]);

  const [timedOut, setTimedOut] = useState(false);
  const waitingForArtwork = !!(target && image && art === undefined);
  const titleReady = !waitingForArtwork && decision !== 'pending' && !(decision === 'show' && logo && logoState === 'loading');
  // Text-only titles can appear immediately while remote Plex artwork loads.
  const ready = (showTitle && !target) || (backdropReady && (titleReady || timedOut));
  // A slow scan or PNG must not leave a decoded backdrop hidden indefinitely.
  // Let a late clean scan reveal the logo on this visit without hiding the image again.
  useEffect(() => {
    if (!selected) { setTimedOut(false); return; }
    if (!warm || !backdropReady || ready) return;
    const timeout = setTimeout(() => setTimedOut(true), 1250);
    return () => clearTimeout(timeout);
  }, [warm, selected, backdropReady, ready]);
  const wasReady = useRef(ready);
  React.useLayoutEffect(() => {
    const entering = ready && !wasReady.current;
    wasReady.current = ready;
    if (!entering || seen || !mobileMotion) {
      reveal.setValue(ready ? 1 : 0);
      return;
    }
    const entrance = Animated.timing(reveal, {toValue: 1, duration: 220, isInteraction: false, useNativeDriver: true});
    entrance.start();
    return () => entrance.stop();
  }, [ready, seen, mobileMotion, reveal]);
  const open = useCallback(() => details(id), [details, id]);
  const motion = useMemo(() => {
    if (!mobileMotion) return;
    const inputRange = [(slot - 1) * width, slot * width, (slot + 1) * width];
    const offset = (outputRange: number[]) => scrollX.interpolate({inputRange, outputRange, extrapolate: 'clamp'});
    return {back: {transform: [{translateX: offset([-32, 0, 32])}]},
      front: {opacity: offset([0.35, 1, 0.35]), transform: [{translateX: offset([12, 0, -12])}]}};
  }, [mobileMotion, scrollX, slot, width]);
  const aspect = art?.logoAspectRatio;
  const ratio = aspect && Number.isFinite(aspect) && aspect > 0 ? aspect : 3;
  const logoWidth = Math.min(width * 0.70, 50 * ratio);
  return <View style={{width, aspectRatio: 16/9, overflow: 'hidden'}}>
    <Pressable testID={'hero-slide-' + slot} accessible={false} focusable={false} style={StyleSheet.absoluteFill} onPress={open}>
      {warm && !seen && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
        opacity: reveal.interpolate({inputRange: [0,1], outputRange: [1,0]}),
      }]}><ObsidianShimmer hero sweep={!ready}/></Animated.View>}
      <Animated.View testID={'hero-reveal-' + slot} style={[StyleSheet.absoluteFill, {opacity: reveal}]}>
        {!!image && <Animated.View testID={'hero-art-plane-' + slot} style={[StyleSheet.absoluteFill, motion?.back]}>
          <Image accessible={false} source={{uri: image}} resizeMode="cover" fadeDuration={0} style={StyleSheet.absoluteFill}
            onLoad={() => { markHeroImageLoaded(image); setBackdropReady(true); }}
            onError={() => { setBackdropReady(true); retryImage?.(); }}/>
        </Animated.View>}
        {decision === 'show' && <>
          <View pointerEvents="none" style={s.vignette} />
          <Animated.View testID={'hero-title-plane-' + slot} pointerEvents="none" style={[s.content, motion?.front]}>
            <Animated.View style={{width: width * 0.70, height: 50, justifyContent: 'flex-end',
              transform: [{translateY: reveal.interpolate({inputRange: [0,1], outputRange: [8,0]})}]}}>
              {(!logo || logoState === 'failed' || (timedOut && logoState === 'loading')) && <Text numberOfLines={2} adjustsFontSizeToFit style={s.title}>{title}</Text>}
              {!!logo && logoState !== 'failed' && <Image accessible={false} source={{uri: logo}} resizeMode="contain" fadeDuration={0}
                onLoad={() => { markHeroImageLoaded(logo); setLogoState('loaded'); }} onError={() => setLogoState('failed')}
                style={{position: 'absolute', left: 0, bottom: 0, opacity: logoState === 'loaded' ? 1 : 0, width: logoWidth, height: logoWidth / ratio,
                  filter: [{dropShadow: {offsetX: 0, offsetY: 1, standardDeviation: 2, color: '#07080C'}}]}}/>}
            </Animated.View>
          </Animated.View>
        </>}
      </Animated.View>
    </Pressable>
  </View>;
}

function HeroMetadata({card, selected}: {card: HeroCard; selected: boolean}) {
  const rating = card.rating && Number.isFinite(card.rating) && card.rating > 0 ? '★ ' + card.rating.toFixed(1) : '';
  const resolution = card.resolution?.trim();
  const uhd = /^(?:2160p|4k(?: uhd)?|uhd)$/i.test(resolution || '');
  const quality = uhd ? '4K' : resolution;
  const detail = [card.year, ...(card.genres ?? [])].filter(Boolean).join(' • ');
  return <View style={s.strip} testID={selected ? 'hero-metadata' : undefined}>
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

function footerMotion(scrollX: Animated.Value, width: number, count: number, parallax: boolean) {
  if (width <= 0 || count < 2) return;
  // The scroll view has a copy of the last title at slot zero and the first after the real titles.
  const offsets = Array.from({length: count + 2}, (_, i) => i * width);
  const rows = offsets.map(x => ({
    opacity: scrollX.interpolate({inputRange: [x - 0.35 * width, x, x + 0.35 * width], outputRange: [0, 1, 0], extrapolate: 'clamp'}),
    transform: parallax ? [
      {translateY: scrollX.interpolate({inputRange: [x - width, x, x + width], outputRange: [6, 0, -4], extrapolate: 'clamp'})},
      {translateX: scrollX.interpolate({inputRange: [x - width, x, x + width], outputRange: [12, 0, -12], extrapolate: 'clamp'})},
    ] : undefined,
  }));
  const dots = Array.from({length: count}, (_, i) => {
    const active = offsets.map((_, slot) => heroPosition(slot, count).real === i);
    return {
      opacity: scrollX.interpolate({inputRange: offsets, outputRange: active.map(on => on ? 1 : 0.35), extrapolate: 'clamp'}),
      transform: [{scaleX: scrollX.interpolate({inputRange: offsets, outputRange: active.map(on => on ? 2.5 : 1), extrapolate: 'clamp'})}],
    };
  });
  return {rows, dots};
}

function metadataHeight(fontScale: number) {
  return Math.max(30, Math.ceil(17 * fontScale) + 10);
}

export function HeroPlaceholder() {
  const {fontScale} = useWindowDimensions();
  return <View testID="hero-placeholder" style={s.section} pointerEvents="none"
    importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
    <View testID="hero-placeholder-art" style={s.hero}><ObsidianShimmer hero/></View>
    <View testID="hero-placeholder-metadata" style={{height: metadataHeight(fontScale)}}/>
    <View testID="hero-placeholder-dots" style={s.dots}/>
  </View>;
}

export function HeroCarousel({cards, active, artworkActive = true, Button, focused, restoreFocus}: {cards: HeroCard[]; active: boolean; artworkActive?: boolean; Button: ButtonType;
  focused: () => void; restoreFocus: () => void}) {
  const {width: windowWidth, height, fontScale} = useWindowDimensions();
  const large = largeArtworkScreen(windowWidth, height, Platform.isTV);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const width = measuredWidth || windowWidth || 360;
  const [page, setPage] = useState(0);
  const [touching, setTouching] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [tvFocus, setTvFocus] = useState(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const count = cards.length;
  const loop = count > 1;
  const reduced = useReducedMotion();
  const mobileMotion = !Platform.isTV && !reduced;
  const reveals = useMemo(() => Array.from({length: loop ? count + 2 : count}, () => new Animated.Value(0)), [count, loop]);
  const firstSlot = loop ? 1 : 0;
  const slots = loop ? [cards[count - 1], ...cards, cards[0]] : cards;
  const scrollX = useRef(new Animated.Value(firstSlot * width)).current;
  const motion = useMemo(() => footerMotion(scrollX, measuredWidth, count, mobileMotion), [scrollX, measuredWidth, count, mobileMotion]);
  const real = useRef(0);
  const movingTo = useRef<number | null>(null);
  const selected = Math.min(page, count - 1);
  const current = cards[selected];
  const settle = useCallback((slot: number) => {
    const position = heroPosition(slot, count);
    movingTo.current = null;
    real.current = position.real;
    setPage(position.real);
    if (slot !== position.canonical) {
      const x = position.canonical * width;
      scrollX.setValue(x);
      scroll.current?.scrollTo({x, animated: false});
    }
  }, [count, scrollX, width]);
  const onScroll = useMemo(() => Animated.event([{nativeEvent: {contentOffset: {x: scrollX}}}], {
    useNativeDriver: true, listener: (e: import('react-native').NativeSyntheticEvent<import('react-native').NativeScrollEvent>) => {
      // Some Android versions finish scrollTo without a momentum-end event.
      const slot = movingTo.current;
      if (slot !== null && Math.abs(e.nativeEvent.contentOffset.x - slot * width) < 1) settle(slot);
    },
  }), [scrollX, settle, width]);
  React.useLayoutEffect(() => {
    real.current = Math.max(0, Math.min(real.current, count - 1));
    setPage(real.current);
    movingTo.current = null;
    const x = (firstSlot + real.current) * width;
    scrollX.setValue(x);
    scroll.current?.scrollTo({x, animated: false});
  }, [width, count, firstSlot, scrollX]);
  useEffect(() => {
    if (active) return;
    setTouching(false);
    setDragging(false);
    // A covered ScrollView can miss momentum-end. Anchor the selected card so
    // the first timer after returning can advance without a pending native event.
    if (movingTo.current !== null) {
      movingTo.current = null;
      const x = (real.current + firstSlot) * width;
      scrollX.setValue(x);
      scroll.current?.scrollTo({x, animated: false});
    }
  }, [active, firstSlot, scrollX, width]);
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
  const openCurrent = useCallback(() => current?.details(current.key), [current?.details, current?.key]);
  if (!current) return null;
  return <View style={s.section} onLayout={e => setMeasuredWidth(Math.max(0, e.nativeEvent.layout.width))}>
    <Button catalog mediaCard focusScale={1} activeScale={1} glowBorderRadius={18}
      focusId="featured_details" accessibilityRole="button" accessibilityLabel={'Details • ' + current.title}
      onFocus={() => { focused(); setTvFocus(!!Platform.isTV); }} onBlur={() => setTvFocus(false)}
      style={s.hero} onPress={openCurrent}>
      <Animated.ScrollView horizontal focusable={false} accessible={false} importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden pointerEvents={Platform.isTV ? 'none' : 'auto'} pagingEnabled snapToInterval={width} decelerationRate="fast" ref={scroll}
        contentOffset={{x: firstSlot * width, y: 0}} scrollEnabled={loop} showsHorizontalScrollIndicator={false}
        onTouchStart={() => setTouching(true)} onTouchEnd={() => setTouching(false)} onTouchCancel={() => setTouching(false)}
        onScrollBeginDrag={() => { movingTo.current = null; setDragging(true); }} onScrollEndDrag={() => setDragging(false)}
        scrollEventThrottle={16} onScroll={onScroll}
        onMomentumScrollEnd={e => settle(Math.round(e.nativeEvent.contentOffset.x / width))}>
        {slots.map((card, i) => {
          const clone = loop && (i === 0 || i === count + 1);
          const index = heroPosition(i, count).real;
          const distance = Math.abs(selected - index);
          return <HeroSlide key={(clone ? 'edge-' + i : 'real') + card.key} id={card.key} title={card.title}
            target={card.artTarget} showTitle={card.showTitle} fallback={card.image} alternateImage={card.alternateImage}
            details={card.details} width={width} large={large}
            warm={artworkActive && Math.min(distance, count - distance) <= 1} selected={!clone && index === selected}
            mobileMotion={mobileMotion} reveal={reveals[i]} slot={i} scrollX={scrollX} />;
        })}
      </Animated.ScrollView>
    </Button>
    <View pointerEvents="none" testID="hero-metadata-strip" style={[s.stripWindow, {height: metadataHeight(fontScale)}]}>
      {(motion ? slots : [current]).map((card, slot) => {
        const isSelected = !motion || slot === selected + firstSlot;
        return <Animated.View testID="hero-metadata-layer" key={slot + ':' + card.key} pointerEvents="none" accessibilityElementsHidden={!isSelected}
          importantForAccessibility={isSelected ? 'auto' : 'no-hide-descendants'}
          style={[StyleSheet.absoluteFill, motion?.rows[slot] ?? s.stillRow]}>
          <Animated.View testID="hero-meta-reveal" style={{opacity: reveals[motion ? slot : selected + firstSlot],
            transform: [{translateY: reveals[motion ? slot : selected + firstSlot].interpolate({inputRange: [0,1], outputRange: [8,0]})}]}}>
            <HeroMetadata card={card} selected={isSelected} />
          </Animated.View>
        </Animated.View>;
      })}
    </View>
    <View pointerEvents="none" accessible focusable={false} accessibilityLabel={`Featured title ${selected + 1} of ${count}`} style={s.dots}>
      {cards.map((card, i) => <Animated.View key={card.key}
        style={[s.dot, motion?.dots[i] ?? (selected === i ? s.activeDot : s.inactiveDot)]} />)}
    </View>
  </View>;
}

const s = StyleSheet.create({
  section: {marginHorizontal: 5, marginBottom: 12},
  hero: {aspectRatio: 16 / 9, borderRadius: 18, overflow: 'hidden', backgroundColor: '#07080C'},
  content: {position: 'absolute', left: 16, bottom: 12},
  vignette: {...StyleSheet.absoluteFill,
    backgroundImage: 'linear-gradient(180deg, transparent 44%, rgba(7,8,12,0.12) 68%, rgba(7,8,12,0.62) 100%)'},
  title: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 24, color: '#FFFFFF', letterSpacing: -0.6},
  stripWindow: {overflow: 'hidden'},
  stillRow: {opacity: 1, transform: [{translateY: 0}]},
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
  dots: {height: 14, alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingVertical: 5},
  dot: {marginHorizontal: 3.5, width: 4, height: 4, borderRadius: 3, backgroundColor: 'white'},
  activeDot: {opacity: 1, transform: [{scaleX: 2.5}]},
  inactiveDot: {opacity: 0.35, transform: [{scaleX: 1}]},
});
