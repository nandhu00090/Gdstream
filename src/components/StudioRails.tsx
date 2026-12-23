import {useCatalogWindow} from './CatalogWindow';
import {heroAmbientColor, heroImageLoaded, markHeroImageLoaded, prefetchHeroImage} from './heroAmbient';
import {ObsidianShimmer} from './ObsidianShimmer';
import {LiveBackdrop} from './GlassSurface';
import {HeroAmbientSource} from './HeroAmbientFrame';
import {useReducedMotion} from './OnyxGlass';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, DeviceEventEmitter, FlatList, Image, Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {useTitleArtwork, type TitleArtwork} from './tmdbArtwork';
import {artworkResizeMethod, displayArtwork, largeArtworkScreen} from './imageSizing';
import {distinctBackdrop} from './tmdbBackdrops';
import {heroTextCache} from './heroTextDetection';

export interface HeroCard {
  key: string; title: string; image?: string; artTarget?: string;
  certification?: string | null; genres?: string[]; year?: string; resolution?: string; rating?: number; details: (key: string) => void;
}
type ButtonType = React.ComponentType<any>;

interface SlideProps {
  id: string; title: string; target?: string; fallback?: string; details: HeroCard['details'];
  width: number; large: boolean; warm: boolean; selected: boolean; slot: number; offset: ReturnType<typeof Animated.modulo> | undefined; canonical: boolean;
  mobileMotion: boolean; reveal: Animated.Value;
}

const HeroSlide = React.memo(function HeroSlide(props: SlideProps) {
  const art = useTitleArtwork(props.target || '', undefined, false, props.warm, true);
  const landscape = distinctBackdrop(art?.heroBackdropUrl, art?.posterUrl);
  const image = displayArtwork(landscape || props.fallback || art?.posterUrl, 'hero', props.large);
  const logo = landscape && art?.heroBackdropIsTextless ? displayArtwork(art.logoUrl, 'thumbnail') : undefined;
  const ambient = React.useContext(HeroAmbientSource);
  useEffect(() => {
    if (!props.warm) return;
    if (image) void heroAmbientColor(image);
    if (logo) void prefetchHeroImage(logo);
    if (props.canonical && props.selected) ambient(image);
  }, [props.warm, props.canonical, props.selected, image, logo, ambient]);
  return <SlideArtwork key={image}
    {...props} art={art} image={image} logo={logo}/>;
});

type ArtworkProps = SlideProps & {art?: TitleArtwork | null; image?: string; logo?: string};

// A late logo, OCR result or retry should never remount an already decoded backdrop.
function SlideTitle({title, image, width, warm, selected, mobileMotion, art, logo, slot, backdropReady, style}:
  ArtworkProps & {backdropReady: boolean; style: React.ComponentProps<typeof Animated.View>['style']}) {
  const backdrop = art?.heroBackdropIsTextless && distinctBackdrop(art.heroBackdropUrl, art.posterUrl);
  const [decision, setDecision] = useState(() => {
    if (!backdrop) return 'hide';
    const baked = heroTextCache.cachedVerdict(backdrop);
    if (baked) return 'hide';
    return !logo || baked === false ? 'show' : 'pending';
  });
  const [seen] = useState(() => heroImageLoaded(image) && (!logo || heroImageLoaded(logo)));
  const [logoState, setLogoState] = useState<'loading' | 'loaded' | 'failed' | 'retrying' | 'unavailable'>('loading');
  useEffect(() => {
    if (!warm || !logo || logoState !== 'failed') return;
    const timer = setTimeout(() => setLogoState('retrying'), 1500);
    return () => clearTimeout(timer);
  }, [warm, logo, logoState]);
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
  const titleReady = !logo || logoState !== 'loading';
  const showTitle = decision === 'show' && backdropReady && (titleReady || timedOut);
  const titleOpacity = useRef(new Animated.Value(0)).current;
  React.useLayoutEffect(() => {
    if (!showTitle || seen || !mobileMotion) {
      titleOpacity.setValue(showTitle ? 1 : 0);
      return;
    }
    const animation = Animated.timing(titleOpacity, {toValue: 1, duration: 140, isInteraction: false, useNativeDriver: true});
    animation.start();
    return () => animation.stop();
  }, [showTitle, titleOpacity, seen, mobileMotion]);
  // Text may stand in for a slow PNG only after the artwork passes the baked-title check.
  useEffect(() => {
    if (!selected) { setTimedOut(false); return; }
    if (!warm || !backdropReady || decision !== 'show' || titleReady || timedOut) return;
    const timeout = setTimeout(() => setTimedOut(true), 1250);
    return () => clearTimeout(timeout);
  }, [warm, selected, decision, backdropReady, titleReady, timedOut]);
  const aspect = art?.logoAspectRatio;
  const ratio = aspect && Number.isFinite(aspect) && aspect > 0 ? aspect : 3;
  const logoWidth = Math.min(width * 0.70, 50 * ratio);
  if (decision !== 'show') return null;
  return <>
    <View pointerEvents="none" style={s.vignette} />
    <Animated.View testID={'hero-title-plane-' + slot} pointerEvents="none" style={[s.content, style]}>
      <Animated.View style={{width: width * 0.70, height: 50, justifyContent: 'flex-end',
        opacity: titleOpacity, transform: [{translateY: titleOpacity.interpolate({inputRange: [0,1], outputRange: [6,0]})}]}}>
        {(!logo || (logoState !== 'loaded' && (logoState !== 'loading' || timedOut))) && <Text numberOfLines={2} adjustsFontSizeToFit style={s.title}>{title}</Text>}
        {!!logo && logoState !== 'failed' && logoState !== 'unavailable' && <Image resizeMethod={artworkResizeMethod(logo)} accessible={false} source={{uri: logo}} resizeMode="contain" fadeDuration={0}
          onLoad={() => { markHeroImageLoaded(logo); setLogoState('loaded'); }}
          onError={() => setLogoState(logoState === 'retrying' ? 'unavailable' : 'failed')}
          style={{position: 'absolute', left: 0, bottom: 0, opacity: logoState === 'loaded' ? 1 : 0, width: logoWidth, height: logoWidth / ratio,
            filter: [{dropShadow: {offsetX: 0, offsetY: 1, standardDeviation: 2, color: '#07080C'}}]}}/>}
      </Animated.View>
    </Animated.View>
  </>;
}

function SlideArtwork(props: ArtworkProps) {
  const {id, title, details, width, warm, slot, offset: phase, mobileMotion, reveal, art, image, logo} = props;
  // History can suppress a repeated entrance but never proves a native decode.
  const [seen] = useState(() => heroImageLoaded(image));
  const [ready, setBackdropReady] = useState(!image);
  const wasReady = useRef(ready);
  React.useLayoutEffect(() => {
    const entering = ready && !wasReady.current;
    wasReady.current = ready;
    if (!entering || seen || !mobileMotion) {
      reveal.setValue(ready ? 1 : 0);
      return;
    }
    const entrance = Animated.timing(reveal, {toValue: 1, duration: 180, isInteraction: false, useNativeDriver: true});
    entrance.start();
    return () => entrance.stop();
  }, [ready, seen, mobileMotion, reveal]);
  const open = useCallback(() => details(id), [details, id]);
  const depth = React.useContext(LiveBackdrop);
  const motion = useMemo(() => {
    if (!mobileMotion || !phase) return;
    const offset = (outputRange: number[]) => phase.interpolate({inputRange: [0, width, width * 2], outputRange, extrapolate: 'clamp'});
    return {back: {transform: [{translateX: offset([-32, 0, 32])}, ...(depth ? [{scale: offset([0.985, 1, 0.985])}] : [])]},
      front: {opacity: offset([0.35, 1, 0.35]), transform: [{translateX: offset([12, 0, -12])}]}};
  }, [mobileMotion, phase, width, depth]);
  return <View style={{width, aspectRatio: 16/9, overflow: 'hidden'}}>
    <Pressable testID={'hero-slide-' + slot} accessible={false} focusable={false} style={StyleSheet.absoluteFill} onPress={open}>
      {warm && (!seen || !ready) && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
        opacity: reveal.interpolate({inputRange: [0,1], outputRange: [1,0]}),
      }]}><ObsidianShimmer hero sweep={!ready}/></Animated.View>}
      <Animated.View testID={'hero-reveal-' + slot} style={[StyleSheet.absoluteFill, {opacity: reveal}]}>
        {!!image && <Animated.View testID={'hero-art-plane-' + slot} style={[StyleSheet.absoluteFill, motion?.back]}>
          <Image resizeMethod={artworkResizeMethod(image)} accessible={false} source={{uri: image}} resizeMode="cover" fadeDuration={0} style={StyleSheet.absoluteFill}
            onLoad={() => { markHeroImageLoaded(image); setBackdropReady(true); }} onError={() => setBackdropReady(true)}/>
        </Animated.View>}
        <SlideTitle key={JSON.stringify([logo, art?.heroBackdropIsTextless, art?.unverifiedTextlessBackdrop, title])}
          {...props} backdropReady={ready} style={motion?.front}/>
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
  const real = ((slot % count) + count) % count;
  return {real, canonical: count + real};
}

function footerMotion(scrollX: Animated.Value, width: number, count: number, parallax: boolean) {
  if (width <= 0 || count < 2) return;
  const offsets = Array.from({length: count * 3}, (_, i) => i * width);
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

export function HeroPlaceholder({empty = false}: {empty?: boolean} = {}) {
  const {fontScale} = useCatalogWindow();
  return <View testID={empty ? "hero-empty" : "hero-placeholder"} style={s.section} pointerEvents="none"
    importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
    <View testID="hero-placeholder-art" style={s.hero}>{empty ? <View style={s.emptyHero}><Text style={s.title}>ONYX</Text></View> : <ObsidianShimmer hero/>}</View>
    <View testID="hero-placeholder-metadata" style={{height: metadataHeight(fontScale)}}/>
    <View testID="hero-placeholder-dots" style={s.dots}/>
  </View>;
}

export function HeroCarousel({cards, active, focusedHome = active, docked, hidden, artworkActive = true, Button, focused, restoreFocus}: {cards: HeroCard[]; active: boolean; focusedHome?: boolean; docked?: boolean; hidden?: boolean; artworkActive?: boolean; Button: ButtonType;
  focused: () => void; restoreFocus: () => void}) {
  const {width: windowWidth, height, fontScale} = useCatalogWindow();
  const large = largeArtworkScreen(windowWidth, height, Platform.isTV);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const width = measuredWidth || windowWidth || 360;
  const [page, setPage] = useState(0);
  const [touching, setTouching] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [tvFocus, setTvFocus] = useState(false);
  const scroll = useRef<FlatList<HeroCard>>(null);
  const count = cards.length;
  const loop = count > 1;
  const reduced = useReducedMotion();
  const mobileMotion = !Platform.isTV && !reduced;
  const firstSlot = loop ? count : 0;
  const slots = useMemo(() => loop ? [...cards, ...cards, ...cards] : cards, [cards, loop]);
  const reveals = useMemo(() => Array.from({length: slots.length}, () => new Animated.Value(0)), [slots.length]);
  const getItemLayout = useCallback((_: unknown, index: number) =>
    ({length: width, offset: width * index, index}), [width]);
  const scrollX = useRef(new Animated.Value(firstSlot * width)).current;
  // All copies of a title must already be at the same parallax position
  // when Android jumps the scroll offset, before the next native scroll event.
  const phases = useMemo(() => loop && mobileMotion ? Array.from({length: count}, (_, i) =>
    Animated.modulo(Animated.add(scrollX, (count + 1 - i) * width), count * width)) : [],
    [loop, mobileMotion, count, scrollX, width]);
  const motion = useMemo(() => footerMotion(scrollX, measuredWidth, count, mobileMotion), [scrollX, measuredWidth, count, mobileMotion]);
  const real = useRef(0);
  const keys = useMemo(() => cards.map(card => card.key), [cards]);
  const order = JSON.stringify(keys);
  const previousKeys = useRef(keys);
  const wasFocused = useRef(focusedHome);
  const dragStart = useRef<number | null>(null);
  const movingTo = useRef<number | null>(null);
  const selected = Math.min(page, count - 1);
  // React Native can reapply contentOffset after a hidden host regains width.
  // Refresh the seed only on re-entry, never during an interactive swipe.
  const contentOffset = useMemo(() => {
    // Let fresh release metadata update the leading title on first load.
    // Preserve the visible title across tabs, player handoffs and later pages.
    const preserve = !wasFocused.current || !focusedHome || real.current > 0;
    const index = preserve ? keys.indexOf(previousKeys.current[real.current]) : 0;
    const slot = index < 0 ? Math.max(0, Math.min(real.current, count - 1)) : index;
    return {x: (firstSlot + slot) * width, y: 0};
  }, [width, count, firstSlot, order, focusedHome, docked]);
  const current = cards[selected];
  const settle = useCallback((landed: number) => {
    const start = dragStart.current;
    const slot = start === null ? landed : Math.max(start - 1, Math.min(start + 1, landed));
    const position = heroPosition(slot, count);
    dragStart.current = null;
    setDragging(false);
    setTouching(false);
    movingTo.current = null;
    real.current = position.real;
    setPage(position.real);
    if (landed !== position.canonical) {
      // Let the native scroll event update parallax and dots together. Writing
      // scrollX before the offset changes briefly moves the outgoing artwork.
      scroll.current?.scrollToOffset({offset: position.canonical * width, animated: false});
    }
  }, [count, width]);
  const onScroll = useMemo(() => Animated.event([{nativeEvent: {contentOffset: {x: scrollX}}}], {
    useNativeDriver: true, listener: (e: import('react-native').NativeSyntheticEvent<import('react-native').NativeScrollEvent>) => {
      // Some Android versions finish a programmatic scroll without momentum-end.
      // Never perform a seam jump from an intermediate scroll event.
      if (dragStart.current !== null) {
        const start = dragStart.current;
        const nearest = Math.round(e.nativeEvent.contentOffset.x / width);
        const index = heroPosition(Math.max(start - 1, Math.min(start + 1, nearest)), count).real;
        if (index !== real.current) {
          real.current = index;
          setPage(index);
        }
      }
      const slot = movingTo.current;
      if (slot !== null && slot >= count && slot < count * 2 &&
        Math.abs(e.nativeEvent.contentOffset.x - slot * width) < 1) movingTo.current = null;
    },
  }), [scrollX, count, width]);
  React.useLayoutEffect(() => {
    // A hidden Android list can restore an older native offset, even when
    // momentum already ended. Rebind artwork, accessibility and footer together.
    wasFocused.current = focusedHome;
    previousKeys.current = keys;
    real.current = Math.round(contentOffset.x / width) - firstSlot;
    setPage(real.current);
    dragStart.current = null;
    setDragging(false);
    movingTo.current = null;
    const x = contentOffset.x;
    scrollX.setValue(x);
    scroll.current?.scrollToOffset({offset: x, animated: false});
  }, [width, firstSlot, scrollX, contentOffset]);
  useEffect(() => {
    if (!active) setTouching(false);
  }, [active]);
  const step = useCallback((direction: number) => {
    if (count < 2 || movingTo.current !== null || dragStart.current !== null) return;
    const slot = real.current + count + direction;
    movingTo.current = slot;
    real.current = heroPosition(slot, count).real;
    setPage(real.current);
    scroll.current?.scrollToOffset({offset: slot * width, animated: true});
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
  if (!current) return <HeroPlaceholder empty/>;
  return <View style={s.section} onLayout={e => setMeasuredWidth(Math.max(0, e.nativeEvent.layout.width))}>
    <Button catalog mediaCard focusScale={1} activeScale={1} glowBorderRadius={18}
      disabled={hidden} focusId={hidden ? undefined : 'featured_details'} accessibilityRole="button" accessibilityLabel={'Details • ' + current.title}
      onFocus={() => { focused(); setTvFocus(!!Platform.isTV); }} onBlur={() => setTvFocus(false)}
      style={s.hero} onPress={openCurrent}>
      <Animated.FlatList<HeroCard> horizontal focusable={false} accessible={false} importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden pointerEvents={Platform.isTV ? 'none' : 'auto'} pagingEnabled snapToInterval={width}
        disableIntervalMomentum snapToAlignment="start" bounces={false} decelerationRate="fast" ref={scroll}
        data={slots} getItemLayout={getItemLayout} keyExtractor={(card, i) => Math.floor(i / count) + ':' + card.key}
        removeClippedSubviews={false} initialNumToRender={slots.length} maxToRenderPerBatch={slots.length} windowSize={slots.length * 2 + 1}
        contentOffset={contentOffset} scrollEnabled={loop} showsHorizontalScrollIndicator={false}
        onTouchStart={() => setTouching(true)} onTouchEnd={() => setTouching(false)} onTouchCancel={() => setTouching(false)}
        onScrollBeginDrag={() => {
          dragStart.current = firstSlot + real.current;
          movingTo.current = null;
          setDragging(true);
        }}
        scrollEventThrottle={16} onScroll={onScroll}
        onMomentumScrollEnd={e => settle(Math.round(e.nativeEvent.contentOffset.x / width))}
        renderItem={({item: card, index: i}) => {
          const index = heroPosition(i, count).real;
          const distance = Math.abs(selected - index);
          // Keep native image views mounted across both seams. Restrict
          // prefetch, text detection and ambient sampling to nearby titles.
          const warm = artworkActive && Math.min(distance, count - distance) <= 1;
          return <HeroSlide id={card.key} title={card.title}
            target={card.artTarget} fallback={card.image} details={card.details} width={width} large={large}
            warm={warm} selected={index === selected} canonical={i === firstSlot + index}
            mobileMotion={mobileMotion} reveal={reveals[i]} slot={i} offset={phases[index]} />;
        }}/>
    </Button>
    <View pointerEvents="none" testID="hero-metadata-strip" style={[s.stripWindow, {height: metadataHeight(fontScale)}]}>
      {(motion ? slots : [current]).map((_, slot) => {
        const card = cards[motion ? heroPosition(slot, count).real : selected];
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
  emptyHero: {flex: 1, alignItems: 'center', justifyContent: 'center',
    backgroundImage: 'linear-gradient(160deg, #1E2330, #07080C)'},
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
