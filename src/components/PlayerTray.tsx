import {displayArtwork} from './imageSizing';
import React, {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, FlatList, Image, PanResponder, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {MiniEqualizerPulse} from '../../LoadingAnimations';
import {ArtShade, MicroPill} from './CatalogArt';
import {useTitleArtwork, type TitleArtwork} from './tmdbArtwork';
import {heroTextCache} from './heroTextDetection';

export type PlayerTrayTab = 'watch' | 'episodes';
export type TrayCard = {
  key: string; title: string; tags: string[]; image?: string; fallbackImage?: string; synopsis?: string;
  quality?: string; artTarget?: string; badge?: string; progress?: number; current?: boolean; season?: number; episode?: number;
};
type ButtonType = React.ComponentType<any>;
type Gutters = {paddingLeft: number; paddingRight: number; paddingBottom: number; paddingTop?: number};
type Viewport = {width: number; height: number};
const GAP = 12;

export function trayPeekHeight(height: number) {
  return Math.min(44, Math.round(height * 0.10));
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
function watchPan(motion: WatchMotion, opening: boolean, begin: () => void, settle: (open: boolean) => void, canDrag = () => true) {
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
      if (!canDrag() || g.numberActiveTouches !== 1 || distance < 8 || distance < Math.abs(g.dx) * 1.3) return false;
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

type TabOption = {key: string; label: string};
function TrayTabs({options, selected, select, seasons = false, slot, disabled, Button}: {
  options: TabOption[]; selected: string; select: (key: string) => void; seasons?: boolean; slot: number; disabled: boolean; Button: ButtonType;
}) {
  const index = Math.max(0, options.findIndex(option => option.key === selected));
  const x = useRef(new Animated.Value(index * slot)).current;
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    const motion = Animated.timing(x, {toValue: index * slot, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true});
    motion.start();
    if (seasons) scroll.current?.scrollTo({x: Math.max(0, (index - 1) * slot), animated: true});
    return () => motion.stop();
  }, [index, slot, x, seasons]);
  const row = <View style={s.tabRow} accessibilityRole="tablist">
    {options.map(option => <Button key={option.key} catalog touchScaleOnly disabled={disabled}
      focusId={(seasons ? 'tray_season_' : 'tray_tab_') + option.key} accessibilityRole="tab"
      accessibilityState={{selected: selected === option.key}} style={[s.tab, {width: slot, height: seasons ? 36 : 44}]}
      onPress={() => select(option.key)}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[seasons ? s.seasonTitle : s.tabTitle, selected === option.key && s.selected]}>{option.label}</Text>
    </Button>)}
    <Animated.View pointerEvents="none" style={[s.underline, {width: slot - 20, transform: [{translateX: x}]}]} />
  </View>;
  return seasons ? <ScrollView horizontal ref={scroll} focusable={false} showsHorizontalScrollIndicator={false}>{row}</ScrollView> : row;
}

function WatchLogo({backdrop, logo}: {backdrop: string; logo: string}) {
  const allowed = React.useSyncExternalStore(heroTextCache.subscribe, () => heroTextCache.allowsOverlay(backdrop));
  useEffect(() => { void heroTextCache.hydrate(); }, []);
  return allowed ? <View pointerEvents="none" style={s.logoSlot}>
    <Image accessible={false} source={{uri: displayArtwork(logo, 'thumbnail')}} resizeMode="contain" style={s.logo} />
  </View> : null;
}

function WatchThumbnail({card, metadataEnabled}: {card: TrayCard; metadataEnabled: boolean}) {
  const artwork = useTitleArtwork(card.artTarget || '', metadataEnabled, true);
  return <TrayThumbnail card={card} artwork={artwork} />;
}

function TrayThumbnail({card, artwork, playable = true, animateBadge = false}: {card: TrayCard; artwork?: TitleArtwork | null; playable?: boolean; animateBadge?: boolean}) {
  const [failed, setFailed] = useState<string[]>([]);
  const watchBackdrop = displayArtwork(artwork?.watchBackdropUrl, 'thumbnail');
  const heroBackdrop = displayArtwork(artwork?.heroBackdropUrl, 'thumbnail');
  const uri = [watchBackdrop, artwork?.detailBackdrops.length ? heroBackdrop : undefined,
    displayArtwork(card.image, 'thumbnail'), displayArtwork(card.fallbackImage, 'thumbnail'), displayArtwork(artwork?.posterUrl, 'thumbnail')]
    .find(src => src && !failed.includes(src));
  return <View testID="tray-thumbnail" style={[s.thumbnail, card.current && s.activeThumbnail]}>
    {uri ? <Image source={{uri}} resizeMode="cover" style={StyleSheet.absoluteFill}
      onError={() => {
        setFailed(old => old.includes(uri) ? old : [...old, uri]);
      }} /> :
      <View style={s.fallback}><Image source={require('../../assets/onyx-logo.png')} resizeMode="contain" style={s.watermark} /></View>}
    <ArtShade subtle />
    <View pointerEvents="none" style={s.thumbnailLabels}>
      <View style={s.badgeRow}>
        {!!card.badge && <View style={s.badge}>
          {card.current && <MiniEqualizerPulse active={animateBadge} color="#FFFFFF" />}
          <Text numberOfLines={1} style={s.badgeText}>{card.badge}</Text>
        </View>}
        {!!card.quality && <View style={s.quality}><MicroPill label={card.quality} /></View>}
      </View>
      {!!uri && uri === heroBackdrop && uri !== watchBackdrop && artwork?.heroBackdropIsTextless &&
        artwork.unverifiedTextlessBackdrop === false && !!artwork.logoUrl && <WatchLogo backdrop={uri} logo={artwork.logoUrl} />}
    </View>
    {playable && <View style={s.playMark}><Icon name="play-arrow" size={19} color="white" /></View>}
    {!!card.progress && <View style={s.track}><View style={[s.progress, {width: `${Math.min(100, card.progress)}%`}]} /></View>}
  </View>;
}

const MAIN_TABS = [{key: 'watch', label: 'Watch Next'}, {key: 'episodes', label: 'Episodes'}];
export const WatchTray = React.memo(function WatchTray({cards, episodes, tab, selectTab, choose, motion, open, preview, visible, openPeek, setPreview,
  closing, close, closed, Button, gutters, viewport, emptyImage, artworkEnabled = false, playing = false}: {
  cards: TrayCard[]; episodes: TrayCard[]; tab: PlayerTrayTab; selectTab: (tab: PlayerTrayTab) => void; choose: (card: TrayCard) => void;
  motion: WatchMotion; open: boolean; preview: boolean; visible: boolean; openPeek: () => void; setPreview: (value: boolean) => void;
  closing: boolean; close: () => void; closed: () => void; Button: ButtonType; gutters: Gutters; viewport: Viewport; emptyImage?: string; artworkEnabled?: boolean; playing?: boolean;
}) {
  const {phase} = motion;
  const groups = useMemo(() => {
    const seasons = new Map<number, TrayCard[]>();
    for (const card of episodes) {
      const n = card.season ?? 1;
      if (!seasons.has(n)) seasons.set(n, []);
      seasons.get(n)!.push(card);
    }
    return seasons;
  }, [episodes]);
  const episodeTab = episodes.length > 0 && tab === 'episodes';
  const activeSeason = episodes.find(card => card.current)?.season ?? episodes[0]?.season ?? 1;
  const [season, setSeason] = useState(activeSeason);
  const selectedSeason = groups.has(season) ? season : activeSeason;
  const rail = episodeTab ? groups.get(selectedSeason)! : cards;
  const railKey = episodeTab ? 'season-' + selectedSeason : 'watch';
  const availableWidth = viewport.width - gutters.paddingLeft - gutters.paddingRight;
  const top = Math.max((gutters.paddingTop || 0) + 4, Math.round(viewport.height * 0.055));
  const copyHeight = 88;
  // Both tabs use the same card dimensions, including space for the taller season header.
  const headerHeight = 44 + StyleSheet.hairlineWidth;
  const seasonsHeight = 36 + StyleSheet.hairlineWidth;
  const cardWidth = Math.max(68, Math.floor(Math.min(
    (availableWidth - GAP * 3) / (viewport.width > viewport.height ? 3.27 : 1.65),
    Math.max(52, viewport.height - top - headerHeight - seasonsHeight - 8 - gutters.paddingBottom - copyHeight) * 16 / 9,
  )));
  const stride = cardWidth + GAP;
  const railHeight = Math.ceil(cardWidth * 9 / 16) + copyHeight + 4;
  const peek = trayPeekHeight(viewport.height);
  const railTop = top + headerHeight + (episodeTab ? seasonsHeight : 0) + 4;
  const bodyHeight = viewport.height - top - gutters.paddingBottom;
  const scrollBody = railTop - top + railHeight > bodyHeight;
  const body = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const bodyOffset = useRef(0);
  useLayoutEffect(() => {
    bodyOffset.current = 0;
    body.current?.scrollTo({y: 0, animated: false});
  }, [railKey, closing, scrollBody]);
  const travel = Math.max(1, viewport.height - gutters.paddingBottom - peek - railTop);
  useLayoutEffect(() => { motion.height = travel; }, [motion, travel]);
  const translateY = useMemo(() => phase.interpolate({inputRange: [0, 1], outputRange: [travel, 0]}), [phase, travel]);
  const showing = visible || open || preview;
  const shown = useRef(new Animated.Value(showing ? 1 : 0)).current;
  const [fading, setFading] = useState(showing);
  useEffect(() => {
    if (showing) setFading(true);
    const animation = Animated.timing(shown, {toValue: showing ? 1 : 0, duration: 220, useNativeDriver: true});
    animation.start(({finished}) => { if (finished && !showing) setFading(false); });
    return () => animation.stop();
  }, [showing, shown]);
  useEffect(() => {
    if (!open || preview) return;
    motion.snap(!closing, closing ? closed : undefined);
  }, [motion, closing, closed, open, preview]);
  useEffect(() => () => { phase.stopAnimation(); phase.setValue(0); }, [phase]);

  const swipe = useMemo(() => watchPan(motion, false, () => {}, expand => {
    if (expand) motion.snap(true);
    else close();
  }, () => bodyOffset.current <= 1), [motion, close]);
  useLayoutEffect(() => swipe.invalidate, [swipe, closing]);
  const list = useRef<FlatList<TrayCard>>(null);
  const activeIndex = episodeTab ? Math.max(0, rail.findIndex(card => card.current)) : 0;
  useLayoutEffect(() => {
    if (!episodeTab || (!open && !preview)) setSeason(activeSeason);
  }, [episodeTab, open, preview, activeSeason]);
  useLayoutEffect(() => {
    if (episodeTab) list.current?.scrollToOffset({offset: activeIndex * stride, animated: false});
  }, [episodeTab, railKey, activeIndex, stride, open]);
  const content = useRef(new Animated.Value(1)).current;
  const previousRail = useRef(railKey);
  useLayoutEffect(() => {
    if (previousRail.current === railKey) return;
    previousRail.current = railKey;
    content.setValue(0.35);
    const animation = Animated.timing(content, {toValue: 1, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true});
    animation.start();
    return () => animation.stop();
  }, [railKey, content]);

  const horizontal = {paddingLeft: gutters.paddingLeft, paddingRight: gutters.paddingRight};
  const interactive = open && !closing;
  const tabs = episodes.length ? MAIN_TABS : MAIN_TABS.slice(0, 1);
  const tabWidth = Math.max(1, Math.min(104, Math.floor((availableWidth - 44) / tabs.length)));
  const expanded = open || preview;
  const renderCard = React.useCallback(({item, index}: {item: TrayCard; index: number}) => (
    <Button catalog mediaCard disabled={!interactive} activeScale={0.96} pressedOpacity={0.86}
      accessibilityRole="button" accessibilityLabel={[item.title, item.badge, ...item.tags, item.quality].filter(Boolean).join(', ')}
      focusId={(episodeTab ? 'episode_card_' : 'watch_card_') + index} glowBorderRadius={9}
      style={[s.card, {width: cardWidth, height: railHeight - 4}]} onPress={() => choose(item)}>
      {!episodeTab && item.artTarget
        ? <WatchThumbnail card={item} metadataEnabled={interactive && artworkEnabled} />
        : <TrayThumbnail card={item} animateBadge={episodeTab && interactive && playing} />}
      {expanded && <>
        <Text numberOfLines={1} ellipsizeMode="tail" style={s.cardTitle}>{item.title}</Text>
        {!!item.tags.length && <Text numberOfLines={1} ellipsizeMode="tail" style={s.meta}>{item.tags.join(' • ')}</Text>}
        {episodeTab && !!item.synopsis && <Text numberOfLines={3} ellipsizeMode="tail" style={s.synopsis}>{item.synopsis}</Text>}
      </>}
    </Button>
  ), [Button, interactive, episodeTab, choose, cardWidth, railHeight, expanded, artworkEnabled, playing]);
  if (!showing && !fading) return null;
  const sheetContent = <>
      <Animated.View style={{opacity: phase, height: headerHeight + (episodeTab ? seasonsHeight : 0)}}>
        {expanded && <>
          <View testID="watch-heading" style={[s.heading, s.divider, horizontal]}>
            <TrayTabs options={tabs} slot={tabWidth} selected={episodeTab ? 'episodes' : 'watch'}
              select={key => selectTab(key as PlayerTrayTab)} Button={Button} disabled={!interactive} />
            <Button catalog touchScaleOnly disabled={!interactive} style={s.close} activeScale={0.92} focusId="watch_close"
              accessibilityLabel="Close tray" onPress={close}><Icon name="close" size={22} color="white" /></Button>
          </View>
          {episodeTab && <View style={[s.divider, horizontal]}>
            <TrayTabs seasons slot={90} options={Array.from(groups.keys(), n => ({key: String(n), label: 'Season ' + n}))}
              selected={String(selectedSeason)} select={key => setSeason(Number(key))} Button={Button} disabled={!interactive} />
          </View>}
        </>}
      </Animated.View>
      <Animated.View style={{height: railHeight, paddingTop: 4, opacity: content}}>
        <FlatList key={railKey} ref={list} testID="tray-card-list" horizontal focusable={false} scrollEnabled={interactive}
          removeClippedSubviews={false} showsHorizontalScrollIndicator={false} data={rail} keyExtractor={card => card.key}
          initialScrollIndex={activeIndex || undefined} getItemLayout={(_, index) => ({index, length: stride, offset: index * stride})}
          initialNumToRender={5} windowSize={5} contentContainerStyle={[horizontal, s.cardRow]}
          renderItem={renderCard}
          ListEmptyComponent={<View style={{width: cardWidth}}>
            <TrayThumbnail playable={false} card={{key: 'empty', title: '', tags: [], image: emptyImage}} />
            <Text style={s.cardTitle}>No other titles available</Text>
          </View>} />
      </Animated.View>
  </>;
  return <Animated.View testID="player-tray-viewport" pointerEvents={open ? 'auto' : 'box-none'}
    accessibilityViewIsModal={open} importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
    style={[s.overlay, {opacity: shown}]}>
    <Animated.View testID="watch-scrim" pointerEvents="none" style={[StyleSheet.absoluteFill, s.scrim, {opacity: phase}]} />
    {open && <Pressable testID="watch-backdrop" accessible={false} focusable={false} style={StyleSheet.absoluteFill} disabled={closing} onPress={close} />}
    <Animated.View pointerEvents={interactive ? 'auto' : 'none'} {...swipe.panHandlers} testID={open || preview ? 'watch-tray' : 'watch-collapsed'}
      style={[s.sheet, {top, transform: [{translateY}]}]}>
      {scrollBody ? <ScrollView ref={body} testID="tray-vertical-scroll" focusable={false} scrollEnabled={interactive}
        style={{maxHeight: bodyHeight}} showsVerticalScrollIndicator={false} scrollEventThrottle={16}
        onScroll={event => { bodyOffset.current = event.nativeEvent.contentOffset.y; }}>{sheetContent}</ScrollView> : sheetContent}
    </Animated.View>
    {!open && visible && <View testID="tray-peek" style={[s.peek, {height: peek + gutters.paddingBottom}]}>
      <WatchPeek motion={motion} open={openPeek} setPreview={setPreview}>
        <Pressable testID="tray-peek-button" accessible={false} focusable={false} style={{height: peek + gutters.paddingBottom}} onPress={openPeek} />
      </WatchPeek>
    </View>}
  </Animated.View>;
});

const s = StyleSheet.create({
  overlay: {...StyleSheet.absoluteFill, width: '100%', height: '100%', justifyContent: 'flex-end', zIndex: 155},
  scrim: {backgroundImage: 'linear-gradient(180deg, rgba(7,8,12,0.68) 0%, rgba(7,8,12,0.77) 24%, rgba(7,8,12,0.90) 58%, rgba(7,8,12,0.98) 100%)'},
  sheet: {position: 'absolute', left: 0, right: 0, width: '100%'},
  heading: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  divider: {borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(255,255,255,0.17)'},
  close: {width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center'},
  tabRow: {flexDirection: 'row', alignSelf: 'flex-start'},
  tab: {justifyContent: 'center', borderRadius: 6},
  tabTitle: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 16, color: '#AAABB2'},
  seasonTitle: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 13, color: '#AAABB2'},
  selected: {color: '#FFFFFF'},
  underline: {position: 'absolute', left: 0, bottom: 0, height: 2, borderRadius: 1, backgroundColor: '#FFFFFF'},
  peek: {position: 'absolute', left: 0, right: 0, bottom: 0},
  cardRow: {gap: GAP, alignItems: 'flex-start'},
  card: {borderRadius: 9},
  thumbnail: {width: '100%', aspectRatio: 16/9, borderRadius: 9, overflow: 'hidden', backgroundColor: '#141722'},
  activeThumbnail: {borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.85)'},
  fallback: {...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundImage: 'linear-gradient(130deg, #30374A 0%, #151824 54%, #272234 100%)'},
  watermark: {width: '58%', height: '65%', opacity: 0.65},
  thumbnailLabels: {...StyleSheet.absoluteFill, justifyContent: 'space-between'},
  logoSlot: {marginLeft: 32, marginRight: 12, marginBottom: 7, height: '36%', flexShrink: 1},
  logo: {width: '100%', height: '100%'},
  badgeRow: {marginTop: 5, marginHorizontal: 5, flexDirection: 'row', alignItems: 'flex-start', gap: 3},
  quality: {marginLeft: 'auto'},
  badge: {flexShrink: 1, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(7,8,12,0.78)', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2},
  badgeText: {flexShrink: 1, fontFamily: 'PlusJakartaSans-SemiBold', color: 'white', fontSize: 10},
  playMark: {position: 'absolute', left: 7, bottom: 6},
  track: {position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, backgroundColor: 'rgba(255,255,255,0.2)'},
  progress: {height: '100%', backgroundColor: '#FFFFFF'},
  cardTitle: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 14, lineHeight: 19, color: '#FFFFFF', marginTop: 4},
  meta: {fontFamily: 'PlusJakartaSans-Medium', fontSize: 11, lineHeight: 16, color: '#D1D3D9', fontVariant: ['tabular-nums']},
  synopsis: {fontFamily: 'PlusJakartaSans-Medium', fontSize: 11, lineHeight: 15, color: '#ADB0BC', marginTop: 2},
});
