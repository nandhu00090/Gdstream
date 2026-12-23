import {TMDB_IMAGES} from '../tmdbEndpoints';
import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {AccessibilityInfo, Animated, FlatList, Image, Text, View, Platform, DeviceEventEmitter, Pressable, ScrollView, StyleSheet, NativeModules} from 'react-native';
import {HeroAmbientFrame, HeroAmbientSource} from '../src/components/HeroAmbientFrame';
import {cinemaTint, defaultAmbient, heroAmbientColor} from '../src/components/heroAmbient';
import {HeroCarousel, HeroPlaceholder, heroPosition} from '../src/components/StudioRails';

import AsyncStorage from '@react-native-async-storage/async-storage';
import {HeroTextCache, matchesBakedTitle} from '../src/components/heroTextDetection';
jest.mock('@react-native-async-storage/async-storage', () => {
  const disk = new Map<string, string>();
  return {getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); }};
});

import {useTitleArtwork} from '../src/components/tmdbArtwork';
jest.mock('../src/components/tmdbArtwork', () => ({useTitleArtwork: jest.fn()}));

import {useWatchMotion, watchDragProgress, watchSnapOpen} from '../src/player/verticalSwipes';
import {WatchTray} from '../src/components/PlayerTray';

const trayProps = {episodes: [], open: true, visible: true, tab: 'watch' as const,
  selectTab: jest.fn(), choose: jest.fn(), openPeek: jest.fn()};

jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');
beforeEach(() => { jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false); });
afterEach(() => { jest.restoreAllMocks(); });

test('hero paging pauses during touch and while Home is covered', async () => {
  jest.useFakeTimers();
  const cards = ['Aster', 'Orbit'].map(title => ({key: title, title, details: jest.fn()}));
  const Button = (props: React.ComponentProps<typeof Pressable> & {focusId?: string}) => <Pressable {...props} />;
  const render = (active: boolean) => <HeroCarousel active={active} cards={cards} Button={Button}
    focused={jest.fn()} restoreFocus={jest.fn()} />;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render(true)); });
    const current = () => tree.root.findAllByType(Button).find(b => b.props.focusId === 'featured_details')!.props.accessibilityLabel;
    const scroll = tree.root.findByType(ScrollView);
    await act(async () => scroll.props.onTouchStart!({} as any));
    await act(async () => { jest.advanceTimersByTime(7000); });
    expect(current()).toBe('Details • Aster');
    await act(async () => scroll.props.onTouchEnd!({} as any));
    await act(async () => { jest.advanceTimersByTime(5500); });
    expect(current()).toBe('Details • Orbit');
    await act(async () => tree.update(render(false)));
    await act(async () => { jest.advanceTimersByTime(7000); });
    expect(current()).toBe('Details • Orbit');
    await act(async () => tree.update(render(true)));
    await act(async () => { jest.advanceTimersByTime(5500); });
    expect(current()).toBe('Details • Aster');
  } finally {
    await act(async () => tree?.unmount());
    jest.useRealTimers();
  }
}, 20000);

test('three cycles wrap 1 → 7 → 1 → 2 with fixed offsets, one-step flings and paused auto-advance', async () => {
  expect(heroPosition(6, 7)).toEqual({real: 6, canonical: 13});
  expect(heroPosition(14, 7)).toEqual({real: 0, canonical: 7});
  expect(heroPosition(8, 7)).toEqual({real: 1, canonical: 8});
  expect(heroPosition(0, 1)).toEqual({real: 0, canonical: 0});
  jest.useFakeTimers();
  const cards = Array.from({length: 7}, (_, i) => ({key: String(i), title: String(i + 1), image: 'https://art.example/' + i + '.jpg', details: jest.fn()}));
  const glow = jest.fn();
  const render = (items = cards) => <HeroAmbientSource.Provider value={glow}>
    <HeroCarousel active cards={items} Button={Pressable} focused={jest.fn()} restoreFocus={jest.fn()} />
  </HeroAmbientSource.Provider>;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render()); });
    const list = tree.root.findByType(FlatList);
    const go = jest.spyOn(list.instance, 'scrollToOffset').mockImplementation(() => {});
    const width = list.props.snapToInterval!;
    expect(list.props).toMatchObject({pagingEnabled: true, disableIntervalMomentum: true, bounces: false,
      snapToAlignment: 'start', decelerationRate: 'fast', removeClippedSubviews: false});
    expect(list.props.data).toEqual([...cards, ...cards, ...cards]);
    expect(list.props.initialNumToRender).toBe(21);
    expect(list.props.maxToRenderPerBatch).toBe(21);
    expect(list.props.windowSize).toBeGreaterThanOrEqual(21);
    const artwork = (slot: number) => tree.root.findByProps({testID: 'hero-slide-' + slot}).findByType(Image);
    const mounted = Array.from({length: 21}, (_, slot) => artwork(slot));
    expect(mounted.every(image => image.props.fadeDuration === 0)).toBe(true);
    expect(mounted.every(image => image.props.resizeMethod === 'resize')).toBe(true);
    for (const [clone, center] of [[6, 13], [14, 7]]) {
      expect(artwork(clone).props.source).toEqual(artwork(center).props.source);
      expect(artwork(clone).props.fadeDuration).toBe(0);
      expect(artwork(center).props.fadeDuration).toBe(0);
    }
    expect(list.props.contentOffset?.x).toBe(width * 7);
    expect(list.props.getItemLayout(null, 13)).toEqual({length: width, offset: 13 * width, index: 13});
    const end = async (slot: number) => act(async () => list.props.onMomentumScrollEnd({nativeEvent: {contentOffset: {x: slot * width}}}));
    const title = () => tree.root.findByProps({focusId: 'featured_details'}).props.accessibilityLabel;
    const drag = async () => act(async () => list.props.onScrollBeginDrag());
    const move = (slot: number) => act(async () => list.props.onScroll!({nativeEvent: {contentOffset: {x: slot * width}}} as any));
    await drag();
    await move(6.1);
    expect(title()).toBe('Details • 7');
    expect(glow).toHaveBeenLastCalledWith(cards[6].image);
    glow.mockClear();
    await end(6);
    await move(13);
    expect(glow).not.toHaveBeenCalled();
    expect(go).toHaveBeenLastCalledWith({offset: 13 * width, animated: false});
    expect(title()).toBe('Details • 7');
    const first = tree.root.findByProps({testID: 'hero-slide-7'});
    await drag();
    const second = tree.root.findByProps({testID: 'hero-slide-8'});
    go.mockClear();
    await act(async () => { jest.advanceTimersByTime(6000); });
    expect(go).not.toHaveBeenCalled();
    await move(13.9);
    expect(title()).toBe('Details • 1');
    expect(glow).toHaveBeenLastCalledWith(cards[0].image);
    glow.mockClear();
    await end(14);
    await move(7);
    expect(glow).not.toHaveBeenCalled();
    expect(go).toHaveBeenLastCalledWith({offset: width * 7, animated: false});
    expect(title()).toBe('Details • 1');
    expect(tree.root.findByProps({testID: 'hero-slide-7'})).toBe(first);
    expect(tree.root.findByProps({testID: 'hero-slide-8'})).toBe(second);
    await drag();
    await end(8);
    expect(title()).toBe('Details • 2');
    expect(go).toHaveBeenCalledTimes(1);
    await drag();
    await end(11);
    expect(title()).toBe('Details • 3');
    mounted.forEach((node, slot) => expect(artwork(slot)).toBe(node));
    expect(go).toHaveBeenLastCalledWith({offset: 9 * width, animated: false});
    await act(async () => { jest.advanceTimersByTime(5500); });
    expect(go).toHaveBeenLastCalledWith({offset: 10 * width, animated: true});
    await act(async () => tree.update(render(cards.slice(0, 1))));
    expect(list.props.scrollEnabled).toBe(false);
    expect(list.props.contentOffset?.x).toBe(0);
    const calls = go.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(11000); });
    expect(go).toHaveBeenCalledTimes(calls);
  } finally {
    await act(async () => tree?.unmount());
    jest.useRealTimers();
  }
});

test('Watch Next snaps by release velocity or a quarter of travel and clamps both ends of a drag', () => {
  expect(watchDragProgress(0.2, -500, 200)).toBe(1);
  expect(watchDragProgress(0.2, 500, 200)).toBe(0);
  expect(watchDragProgress(0.8, 40, 200)).toBeCloseTo(0.6);
  expect(watchSnapOpen(0.18, -410, false)).toBe(true);
  expect(watchSnapOpen(0.82, 410, true)).toBe(false);
  expect(watchSnapOpen(0.24, 0, false)).toBe(false);
  expect(watchSnapOpen(0.26, 0, false)).toBe(true);
  expect(watchSnapOpen(0.76, 0, true)).toBe(true);
  expect(watchSnapOpen(0.74, 0, true)).toBe(false);
});

test('the watch drawer and its dim layer track the same live fraction and block taps while closing', async () => {
  const close = jest.fn(), closed = jest.fn();
  let motion!: ReturnType<typeof useWatchMotion>;
  function Tray({preview, closing = false}: {preview: boolean; closing?: boolean}) {
    motion = useWatchMotion();
    return <WatchTray {...trayProps} open={!preview} motion={motion} cards={[]} Button={Pressable} preview={preview}
      gutters={{paddingLeft: 48, paddingRight: 24, paddingBottom: 8}} viewport={{width: 840, height: 360}}
      closing={closing} close={close} closed={closed} />;
  }
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<Tray preview />); });
    const sheet = tree.root.findByProps({testID: 'watch-tray'});
    const scrim = tree.root.findByProps({testID: 'watch-scrim'});
    expect(StyleSheet.flatten(scrim.props.style).backgroundImage).toContain('linear-gradient');
    for (const progress of [0, 0.36, 0.82, 1]) {
      motion.phase.value = progress;
      expect(StyleSheet.flatten(sheet.props.style).transform[0].translateY).toBeCloseTo((1 - progress) * motion.travel.value);
      expect(StyleSheet.flatten(scrim.props.style).opacity).toBe(progress);
    }
    expect(tree.root.findAllByProps({importantForAccessibility: 'no-hide-descendants'}).length).toBeGreaterThan(0);
    await act(async () => tree.update(<Tray preview={false} />));
    expect(tree.root.findAllByProps({importantForAccessibility: 'no-hide-descendants'})).toHaveLength(0);
    expect(tree.root.findByProps({testID: 'tray-card-list'}).props.scrollEnabled).toBe(true);
    tree.root.findByProps({testID: 'watch-backdrop'}).props.onPress();
    expect(close).toHaveBeenCalledTimes(1);
    await act(async () => tree.update(<Tray preview={false} closing />));
    expect(closed).toHaveBeenCalledTimes(1);
    expect(tree.root.findByProps({testID: 'watch-backdrop'}).props.disabled).toBe(true);
    expect(tree.root.findByProps({focusId: 'watch_close'}).props.disabled).toBe(true);
    expect(tree.root.findByProps({importantForAccessibility: 'no-hide-descendants'}).props.pointerEvents).toBe('auto');
  } finally { await act(async () => tree?.unmount()); }
});

test('Hero shows the approved logo, falls back on PNG failure and keeps titled backdrops clear', async () => {
  const hook = jest.mocked(useTitleArtwork);
  NativeModules.HeroTextDetector = {detectTextInImage: jest.fn().mockResolvedValue({hasText: false, blocks: [], maxTextHeightRatio: 0})};
  const art = {heroBackdropIsTextless: true, unverifiedTextlessBackdrop: false, heroBackdropUrl: 'clean-wide.jpg', detailBackdrops: [], posterUrl: 'poster.jpg',
    logoUrl: 'tamil.png', logoAspectRatio: 12};
  const cache = React.createContext<ReturnType<typeof useTitleArtwork>>(art);
  let snapshot: ReturnType<typeof useTitleArtwork> = art;
  hook.mockImplementation(() => React.useContext(cache));
  const card = {key: 'film', artTarget: 'movie/42', title: 'Example', image: 'old-poster.jpg', details: jest.fn()};
  const render = () => <cache.Provider value={snapshot}><HeroCarousel cards={[card]} active={false} Button={Pressable} focused={jest.fn()} restoreFocus={jest.fn()} /></cache.Provider>;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render()); });
    const image = (uri: string) => tree.root.findAllByType(Image).find(node => (node.props.source as any).uri === uri);
    const title = () => tree.root.findAllByType(Text).find(node => node.props.children === 'Example');
    expect(image(art.heroBackdropUrl)).toBeDefined();
    expect(image('old-poster.jpg')).toBeUndefined();
    expect(title()).toBeUndefined();
    const logo = image('tamil.png')!;
    expect(logo.props.resizeMode).toBe('contain');
    const width = tree.root.findByType(ScrollView).props.snapToInterval!;
    const style = StyleSheet.flatten(logo.props.style)!;
    expect(style.width).toBeLessThanOrEqual(width * 0.70);
    expect(style.height).toBeLessThanOrEqual(50);
    expect(Number(style.width) / Number(style.height)).toBeCloseTo(12);
    const vignette = () => tree.root.findAllByType(View).filter(node =>
      String(StyleSheet.flatten(node.props.style)?.backgroundImage).includes('linear-gradient'));
    expect(vignette().length).toBeGreaterThan(0);
    await act(async () => logo.props.onLoad!({} as any));
    expect(title()).toBeUndefined();
    await act(async () => logo.props.onError!({} as any));
    expect(title()).toBeDefined();
    snapshot = {...art, logoUrl: null};
    await act(async () => tree.update(render()));
    expect(image('tamil.png')).toBeUndefined();
    expect(title()).toBeDefined();
    snapshot = {...art, heroBackdropIsTextless: false};
    await act(async () => tree.update(render()));
    expect(image(art.heroBackdropUrl)).toBeDefined();
    expect(image('tamil.png')).toBeUndefined();
    expect(title()).toBeUndefined();
    expect(vignette()).toHaveLength(0);
    card.image = 'landscape.jpg';
    snapshot = {...art, heroBackdropUrl: 'poster.jpg', heroBackdropIsTextless: false};
    await act(async () => tree.update(render()));
    expect(image('landscape.jpg')).toBeDefined();
    expect(image('poster.jpg')).toBeUndefined();
    card.image = 'old-poster.jpg';
    snapshot = undefined;
    await act(async () => tree.update(render()));
    expect(image('old-poster.jpg')).toBeDefined();
    expect(title()).toBeUndefined();
    expect(vignette()).toHaveLength(0);
  } finally { await act(async () => tree?.unmount()); hook.mockReset(); }
});

test.each(['baked', 'clean', 'unverified', 'unavailable'])('Hero handles a %s backdrop before displaying any title overlay', async kind => {
  const title = 'Summer Holidays', url = TMDB_IMAGES + '/w1280/' + kind + '.jpg';
  const logo = TMDB_IMAGES + '/w500/title.png';
  const hook = jest.mocked(useTitleArtwork);
  hook.mockReturnValue({heroBackdropUrl: url, heroBackdropIsTextless: true, detailBackdrops: [url], posterUrl: null,
    logoUrl: logo, logoAspectRatio: 4, unverifiedTextlessBackdrop: kind === 'unverified'});
  let finish!: (value: unknown) => void;
  const detection = new Promise(resolve => { finish = resolve; });
  const detect = jest.fn(() => detection);
  NativeModules.HeroTextDetector = kind === 'unavailable' ? undefined : {detectTextInImage: detect};
  const content = <HeroCarousel active={false} Button={Pressable} focused={jest.fn()} restoreFocus={jest.fn()}
    cards={[{key: kind, title, details: jest.fn()}]} />;
  let tree!: Renderer.ReactTestRenderer;
  const image = (uri: string) => tree.root.findAllByType(Image).find(n => (n.props.source as any)?.uri === uri);
  const timing = jest.spyOn(Animated, 'timing');
  const motion = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  try {
    await act(async () => { tree = Renderer.create(content); });
    expect(image(url)).toBeDefined();
    if (kind === 'unavailable') {
      expect(image(logo)).toBeDefined();
      return;
    }
    expect(image(logo)).toBeUndefined();
    expect(tree.root.findAllByType(Text).some(n => n.props.children === title)).toBe(false);
    await act(async () => { finish({hasText: kind === 'baked', blocks: kind === 'baked' ? ['SUMMER HOLIDAYS'] : [], maxTextHeightRatio: 0.02}); });
    if (kind !== 'baked') {
      expect(image(logo)).toBeDefined();
      await act(async () => { image(url)!.props.onLoad!({} as any); });
      expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({duration: 180, useNativeDriver: true}));
      expect(timing).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({duration: 140}));
      await act(async () => { image(logo)!.props.onLoad!({} as any); });
      expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({toValue: 1, useNativeDriver: true, duration: 140}));
    } else expect(image(logo)).toBeUndefined();
    expect(detect).toHaveBeenCalledWith(TMDB_IMAGES + '/w780/' + kind + '.jpg');
    const rows = JSON.parse((await AsyncStorage.getItem('onyx.hero.bakedTitles.v1'))!);
    expect(rows).toContainEqual({url, hasBakedTitle: kind === 'baked'});
    await act(async () => tree.unmount());
    await act(async () => { tree = Renderer.create(content); });
    expect(await new HeroTextCache().check(url, title, false)).toBe(kind === 'baked');
    expect(detect).toHaveBeenCalledTimes(1);
  } finally { await act(async () => tree?.unmount()); hook.mockReset(); timing.mockRestore(); motion.mockRestore(); delete NativeModules.HeroTextDetector; }
});

test('a slow clean scan can reveal a logo after the backdrop timeout without doubling the fallback title', async () => {
  jest.useFakeTimers();
  const hook = jest.mocked(useTitleArtwork);
  const url = TMDB_IMAGES + '/w1280/slow.jpg', logo = TMDB_IMAGES + '/w500/slow.png';
  hook.mockReturnValue({heroBackdropUrl: url, heroBackdropIsTextless: true, detailBackdrops: [url], posterUrl: null,
    logoUrl: logo, logoAspectRatio: 3, unverifiedTextlessBackdrop: false});
  let finish!: (value: unknown) => void;
  const scan = new Promise(resolve => { finish = resolve; });
  NativeModules.HeroTextDetector = {detectTextInImage: () => scan};
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<HeroCarousel active={false} Button={Pressable} focused={jest.fn()} restoreFocus={jest.fn()}
      cards={[{key: 'slow', title: 'Slow', details: jest.fn()}]} />); });
    const image = (uri: string) => tree.root.findAllByType(Image).find(n => (n.props.source as any)?.uri === uri);
    await act(async () => image(url)!.props.onLoad!({} as any));
    await act(async () => { jest.advanceTimersByTime(1300); });
    expect(image(logo)).toBeUndefined();
    await act(async () => finish({hasText: false, blocks: [], maxTextHeightRatio: 0}));
    await act(async () => image(logo)!.props.onLoad!({} as any));
    expect(StyleSheet.flatten(image(logo)!.props.style)?.opacity).toBe(1);
    expect(tree.root.findAllByType(Text).some(n => n.props.children === 'Slow')).toBe(false);
  } finally {
    await act(async () => tree?.unmount());
    hook.mockReset();
    delete NativeModules.HeroTextDetector;
    jest.useRealTimers();
  }
});

test('an existing direct-CDN OCR verdict applies across proxied Hero and thumbnail sizes after restart', async () => {
  await AsyncStorage.setItem('onyx.hero.bakedTitles.v1', JSON.stringify([
    {url: 'https://image.tmdb.org/t/p/w1280/regional.jpg', hasBakedTitle: true},
  ]));
  const cache = new HeroTextCache();
  const detect = jest.fn();
  NativeModules.HeroTextDetector = {detectTextInImage: detect};
  try {
    expect(await cache.check(TMDB_IMAGES + '/w780/regional.jpg', 'Regional', false)).toBe(true);
    expect(cache.allowsOverlay(TMDB_IMAGES + '/w500/regional.jpg')).toBe(false);
    expect(detect).not.toHaveBeenCalled();
  } finally { delete NativeModules.HeroTextDetector; }
});

test('loop clones share an in-flight scan, transient failures retry, and disk entries are capped at 100', async () => {
  const cache = new HeroTextCache();
  let finish!: (result: unknown) => void;
  const clean = {complete: true, hasText: false, blocks: [], maxTextHeightRatio: 0};
  const detect = jest.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({complete: false, hasText: false, blocks: [], maxTextHeightRatio: 0}).mockResolvedValue(clean);
  NativeModules.HeroTextDetector = {detectTextInImage: detect};
  try {
    const clone = () => cache.check('clone.jpg', 'Clone', false);
    const results = Promise.all([clone(), clone()]);
    await act(async () => {});
    expect(detect).toHaveBeenCalledTimes(1);
    finish(clean);
    expect(await results).toEqual([false, false]);
    expect(await cache.check('retry.jpg', 'Retry', false)).toBeUndefined();
    expect(await cache.check('retry.jpg', 'Retry', false)).toBe(false);
    for (let i = 0; i < 100; i++) await cache.check('guarded-' + i, 'Regional', true);
    const saved = JSON.parse((await AsyncStorage.getItem('onyx.hero.bakedTitles.v1'))!);
    expect(saved).toHaveLength(100);
    expect(saved[0].url).toBe('guarded-0');
    expect(saved[99].url).toBe('guarded-99');
  } finally { delete NativeModules.HeroTextDetector; }
});

test('OCR tolerates a mistyped title word and large display text but ignores small unrelated credits', () => {
  const read = (block: string, height: number) => matchesBakedTitle('Summer Holidays', {hasText: true, blocks: [block], maxTextHeightRatio: height});
  expect(read('HOLIDAVS', 0.03)).toBe(true);
  expect(read('OTHER SCRIPT', 0.09)).toBe(true);
  expect(read('With thanks', 0.02)).toBe(false);
});

async function measureHero(tree: Renderer.ReactTestRenderer, width: number) {
  const section = tree.root.findByType(HeroCarousel).findAllByType(View)[0];
  await act(async () => section.props.onLayout!({nativeEvent: {layout: {width}}} as any));
}
const numeric = (value: number | {__getValue: () => number}) => typeof value === 'number' ? value : value.__getValue();

test('Hero has a static readable strip with zero width or a single title', async () => {
  const cards = ['One', 'Two'].map(title => ({key: title, title, year: '2026', details: jest.fn()}));
  const render = (count: number) => <HeroCarousel cards={cards.slice(0, count)} active={false}
    Button={Pressable} focused={jest.fn()} restoreFocus={jest.fn()} />;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render(2)); });
    const strip = () => tree.root.findByProps({testID: 'hero-metadata-strip'});
    const layers = () => strip().findAllByType(Animated.View).filter(node => node.props.testID === 'hero-metadata-layer');
    const expectStatic = () => {
      expect(layers()).toHaveLength(1);
      expect(StyleSheet.flatten(layers()[0].props.style)).toMatchObject({opacity: 1, transform: [{translateY: 0}]});
    };
    expectStatic();
    await measureHero(tree, 0);
    expectStatic();
    await measureHero(tree, 320);
    expect(layers()).toHaveLength(6);
    const style = StyleSheet.flatten(strip().props.style);
    expect(style.overflow).toBe('hidden');
    expect(style.height).toBeGreaterThanOrEqual(30);
    await act(async () => tree.update(render(1)));
    expectStatic();
    expect(tree.root.findByProps({accessibilityLabel: 'Featured title 1 of 1'}).findAllByType(Animated.View)).toHaveLength(1);
  } finally { await act(async () => tree?.unmount()); }
});

test('the native scroll binding drives both layers and dots through a fractional swipe and both loop seams', async () => {
  const reduced = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  // Deliver scroll frames through the JS implementation of the same mapping in the renderer.
  const event = Animated.event;
  const binding = jest.spyOn(Animated, 'event').mockImplementation((mapping, config) =>
    event(mapping, {...config, useNativeDriver: false}));
  const cards = ['One', 'Two', 'Three'].map(title => ({key: title, title, image: 'https://art.example/' + title + '.jpg', details: jest.fn()}));
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<HeroCarousel cards={cards} active={false}
      Button={Pressable} focused={jest.fn()} restoreFocus={jest.fn()} />); });
    await measureHero(tree, 320);
    const pager = tree.root.findByType(FlatList);
    const go = jest.spyOn(pager.instance, 'scrollToOffset').mockImplementation(() => {});
    const step = pager.props.snapToInterval!;
    expect(step).toBe(320);
    expect(pager.props.scrollEventThrottle).toBe(16);
    expect(binding).toHaveBeenLastCalledWith([{nativeEvent: {contentOffset: {x: expect.any(Animated.Value)}}}],
      expect.objectContaining({useNativeDriver: true}));
    const frame = (slot: number) => ({nativeEvent: {contentOffset: {x: slot * step}}} as any);
    const swipe = (slot: number) => act(async () => pager.props.onScroll!(frame(slot)));
    const settle = (slot: number) => act(async () => pager.props.onMomentumScrollEnd!(frame(slot)));
    const layers = () => tree.root.findByProps({testID: 'hero-metadata-strip'}).findAllByType(Animated.View).filter(node => node.props.testID === 'hero-metadata-layer');
    const dots = () => tree.root.find(n => n.type === View && /^Featured title [0-9]/.test(n.props.accessibilityLabel))
      .findAllByType(Animated.View);
    const style = (node: Renderer.ReactTestInstance) => StyleSheet.flatten(node.props.style);
    const opacity = (node: Renderer.ReactTestInstance) => numeric(style(node).opacity);
    const lift = (slot: number) => numeric(style(layers()[slot]).transform[0].translateY);
    const scale = (i: number) => numeric(style(dots()[i]).transform[0].scaleX);
    expect(layers().filter(layer => !layer.props.accessibilityElementsHidden)).toHaveLength(1);
    expect(opacity(layers()[3])).toBe(1);
    await swipe(3.2);
    expect(opacity(layers()[3])).toBeGreaterThan(0);
    expect(opacity(layers()[4])).toBe(0);
    await swipe(3.8);
    expect(opacity(layers()[3])).toBe(0);
    expect(opacity(layers()[4])).toBeGreaterThan(0);
    for (const position of [3.35, 3.65, 3.5]) {
      await swipe(position);
      expect(opacity(layers()[3])).toBeCloseTo(0);
      expect(opacity(layers()[4])).toBeCloseTo(0);
    }
    expect(lift(3)).toBeCloseTo(-2);
    expect(lift(4)).toBeCloseTo(3);
    for (const i of [0, 1]) {
      expect(opacity(dots()[i])).toBeCloseTo(0.675);
      expect(scale(i)).toBeCloseTo(1.75);
    }
    await swipe(4);
    await settle(4);
    expect(opacity(layers()[4])).toBe(1);
    expect(scale(1)).toBe(2.5);
    const button = tree.root.findByProps({focusId: 'featured_details'});
    await act(async () => button.props.onPress());
    expect(cards[1].details).toHaveBeenCalledTimes(1);
    for (const [clone, real, canonical] of [[2, 2, 5], [6, 0, 3]]) {
      const shift = (slot: number) => numeric(style(tree.root.findByProps({testID: 'hero-art-plane-' + slot})).transform[0].translateX);
      await swipe(clone);
      expect(shift(clone)).toBeCloseTo(0);
      expect(shift(canonical)).toBeCloseTo(0);
      expect(opacity(layers()[clone])).toBe(1);
      expect(scale(real)).toBe(2.5);
      await settle(clone);
      expect(go).toHaveBeenLastCalledWith({offset: canonical * step, animated: false});
      await swipe(canonical);
      expect(opacity(layers()[canonical])).toBe(1);
      expect(scale(real)).toBe(2.5);
      expect(button.props.accessibilityLabel).toBe('Details • ' + cards[real].title);
    }
  } finally { await act(async () => tree?.unmount()); binding.mockRestore(); reduced.mockRestore(); }
});

test('Hero keeps quality at the right and centers the active page dots below the metadata', async () => {
  const cards = [
    {key: 'scene', title: 'Scene', certification: 'U/A 13+', year: '2026', genres: ['Action', 'Fantasy'],
      resolution: '2160p', rating: 8.06, details: jest.fn()},
    {key: 'haiku', title: 'Haiku', year: '2025', resolution: '1080p', details: jest.fn()},
    {key: 'other', title: 'Other', certification: 'TV-14', genres: ['Sci-Fi'], rating: 0, details: jest.fn()},
    {key: 'bare', title: 'Bare', details: jest.fn()},
  ];
  const Button = (props: React.ComponentProps<typeof Pressable>) => <Pressable {...props} />;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<HeroCarousel cards={cards} active={false} Button={Button}
      focused={jest.fn()} restoreFocus={jest.fn()} />); });
    const action = tree.root.findByType(Button);
    const pager = action.findByType(FlatList);
    await measureHero(tree, 375);
    const row = () => tree.root.findByProps({testID: 'hero-metadata'});
    const labels = () => row().findAllByType(Text).map(n => n.props.children);
    const chip = (label: string) => row().findAllByType(Text).find(n => n.props.children === label)!;
    const dots = (page: number) => tree.root.findByProps({accessibilityLabel: `Featured title ${page} of 4`});
    expect(action.findAllByType(Text)).toHaveLength(0);
    expect(tree.root.findAllByType(Button)).toHaveLength(1);
    expect(labels()).toEqual(['U/A 13+', '★ 8.1', '2026 • Action • Fantasy', '4K']);
    expect(chip('2026 • Action • Fantasy').props).toMatchObject({numberOfLines: 1, ellipsizeMode: 'tail'});
    expect(StyleSheet.flatten(row().props.style)).toMatchObject({flexDirection: 'row', justifyContent: 'space-between'});
    const left = row().props.children[0];
    expect(StyleSheet.flatten(left.props.style)).toMatchObject({flex: 1, marginRight: 10});
    expect(StyleSheet.flatten(row().props.children[1].props.style)).toMatchObject({flexShrink: 0});
    const warm = StyleSheet.flatten(chip('4K').props.style)?.color;
    expect(row().findAllByProps({accessibilityLabel: 'Featured title 1 of 4'})).toHaveLength(0);
    expect(StyleSheet.flatten(dots(1).props.style)).toMatchObject({flexDirection: 'row', justifyContent: 'center'});
    const section = tree.toJSON() as Renderer.ReactTestRendererJSON;
    const rows = section.children as Renderer.ReactTestRendererJSON[];
    expect(rows.map(node => node.props.testID || node.props.accessibilityLabel))
      .toEqual(['Details • Scene', 'hero-metadata-strip', 'Featured title 1 of 4']);
    const width = pager.props.snapToInterval!;
    for (const [i, meta] of [['2025', '1080p'], ['TV-14', 'Sci-Fi'], []].entries()) {
      await act(async () => pager.props.onMomentumScrollEnd!({nativeEvent: {contentOffset: {x: (i + cards.length + 1) * width}}} as any));
      expect(labels()).toEqual(meta);
      expect(dots(i + 2).findAllByType(Animated.View)).toHaveLength(cards.length);
      expect(action.props.accessibilityLabel).toBe('Details • ' + cards[i + 1].title);
      if (i === 0) expect(StyleSheet.flatten(chip('1080p').props.style)?.color).not.toBe(warm);
    }
    // With no fields, only the structural left group remains. Neither chip leaves an empty box.
    expect(row().findAllByType(Text)).toHaveLength(0);
    expect(React.Children.toArray(row().props.children)).toHaveLength(1);
    expect(React.Children.toArray(row().props.children[0].props.children)).toHaveLength(0);
    expect(cards.every(card => !card.details.mock.calls.length)).toBe(true);
    await act(async () => action.props.onPress!({} as any));
    expect(cards[3].details).toHaveBeenCalledTimes(1);
    // Move back to the second title before tapping its visible slide.
    for (const slot of [6, 5]) {
      await act(async () => pager.props.onMomentumScrollEnd({nativeEvent: {contentOffset: {x: slot * width}}}));
    }
    await act(async () => pager.findByProps({testID: 'hero-slide-5'}).props.onPress());
    expect(cards[1].details).toHaveBeenCalledTimes(1);
  } finally { await act(async () => tree?.unmount()); }
});

test('Fire TV keeps the same Details target while Right changes the title opened by Select', async () => {
  const tv = jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
  jest.useFakeTimers();
  let tree!: Renderer.ReactTestRenderer;
  const cards = ['First', 'Second'].map(title => ({key: title, title, details: jest.fn()}));
  try {
    await act(async () => { tree = Renderer.create(<HeroCarousel cards={cards} active Button={Pressable}
      focused={jest.fn()} restoreFocus={jest.fn()} />); });
    const button = tree.root.findByProps({focusId: 'featured_details'});
    await act(async () => button.props.onFocus());
    await act(async () => DeviceEventEmitter.emit('onTVRemoteKey', {keyCode: 22}));
    expect(tree.root.findByProps({focusId: 'featured_details'})).toBe(button);
    expect(button.props.accessibilityLabel).toBe('Details • Second');
    await act(async () => button.props.onPress());
    expect(cards[0].details).not.toHaveBeenCalled();
    expect(cards[1].details).toHaveBeenCalledTimes(1);
  } finally { await act(async () => tree?.unmount()); tv.mockRestore(); jest.useRealTimers(); }
});

test('loading and populated Hero slots reserve identical banner, metadata and pagination space', async () => {
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<HeroPlaceholder/>); });
    const placeholder = tree.root.findAllByType(View)[0];
    const [banner, strip, dots] = ['art', 'metadata', 'dots'].map(part =>
      placeholder.findByProps({testID: 'hero-placeholder-' + part}));
    expect(banner.findByProps({testID: 'obsidian-shimmer'})).toBeTruthy();
    const style = (node: Renderer.ReactTestInstance) => StyleSheet.flatten(node.props.style);
    const reserved = [style(placeholder).marginBottom, style(placeholder).marginHorizontal,
      style(banner).aspectRatio, style(strip).height, style(dots).height];
    expect(reserved).toEqual([12, 5, 16 / 9, expect.any(Number), 14]);
    await act(async () => tree.update(<HeroCarousel cards={[{key: 'one', title: 'One', details: jest.fn()}]}
      active={false} Button={Pressable} focused={jest.fn()} restoreFocus={jest.fn()}/>));
    const section = tree.root.findAllByType(View)[0];
    expect([style(section).marginBottom, style(section).marginHorizontal,
      style(tree.root.findByProps({focusId: 'featured_details'})).aspectRatio,
      style(tree.root.findByProps({testID: 'hero-metadata-strip'})).height,
      style(tree.root.findByProps({accessibilityLabel: 'Featured title 1 of 1'})).height]).toEqual(reserved);
  } finally { await act(async () => tree?.unmount()); }
});

test('ambient sampling coalesces requests by display URI, caps bright saturated art, and caches a safe fallback', async () => {
  const prefetch = jest.spyOn(Image, 'prefetch').mockResolvedValue(true);
  const sample = jest.fn().mockResolvedValueOnce('#00FFFF').mockRejectedValueOnce(new Error('no cached image'));
  NativeModules.HeroAmbient = {sample};
  try {
    const a = 'https://art.example/palette/cyan', b = 'https://art.example/palette/missing';
    expect(await Promise.all([heroAmbientColor(a), heroAmbientColor(a)])).toEqual(['#216868', '#216868']);
    expect(await heroAmbientColor(a)).toBe('#216868');
    expect(await heroAmbientColor(b)).toBe(defaultAmbient);
    expect(await heroAmbientColor(b)).toBe(defaultAmbient);
    expect(sample.mock.calls).toEqual([[a], [b]]);
    expect(prefetch).toHaveBeenCalledTimes(2);
    expect(cinemaTint('#FFFFFF')).toBe('#686868');
    expect(cinemaTint('invalid')).toBe(defaultAmbient);
  } finally { delete NativeModules.HeroAmbient; prefetch.mockRestore(); }
});

test('Home warms the adjacent loop pages and blends the selected backdrop under the header; cached artwork revisits together', async () => {
  const prefetch = jest.spyOn(Image, 'prefetch').mockResolvedValue(true);
  const motion = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const animate = Animated.timing;
  let finishBlend: (() => void) | undefined;
  const timing = jest.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    const animation = animate(value, config);
    if (config.duration === 420) animation.start = done => { finishBlend = () => done?.({finished: true}); };
    return animation;
  });
  NativeModules.HeroTextDetector = {detectTextInImage: jest.fn().mockResolvedValue({hasText: false, blocks: [], maxTextHeightRatio: 0})};
  NativeModules.HeroAmbient = {sample: jest.fn(async (uri: string) => uri.includes('Amber') ? '#FFA000' : '#0088FF')};
  const base = 'https://art.example/warm/';
  const cards = ['Amber', 'Blue', 'Green', 'Rose'].map(key => ({key, title: key, artTarget: key, details: jest.fn()}));
  const hook = jest.mocked(useTitleArtwork).mockImplementation(key => ({
    heroBackdropUrl: base + key + '.jpg', logoUrl: base + key + '.png', unverifiedTextlessBackdrop: false,
    heroBackdropIsTextless: true, logoAspectRatio: 3, detailBackdrops: [], posterUrl: null,
  }));
  const render = () => <HeroAmbientFrame headerHeight={70}><HeroCarousel cards={cards} active={false}
    Button={Pressable} focused={jest.fn()} restoreFocus={jest.fn()}/></HeroAmbientFrame>;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render()); });
    expect(StyleSheet.flatten(tree.root.findByProps({testID: 'hero-ambient-frame'}).props.style).paddingTop).toBe(70);
    expect(prefetch.mock.calls.map(([uri]) => uri).sort()).toEqual(
      ['Amber','Blue','Rose'].flatMap(title => ['.jpg','.png'].map(ext => base + title + ext)).sort());
    const byId = (testID: string) => tree.root.findByProps({testID});
    const incoming = () => StyleSheet.flatten(byId('hero-ambient-blend').props.style).backgroundImage;
    expect(incoming()).toContain(cinemaTint('#FFA000'));
    await act(async () => finishBlend!());
    const image = (ext: string) => byId('hero-slide-4').findAllByType(Image)
      .find(node => (node.props.source as any)?.uri === base + 'Amber' + ext)!;
    const opacity = () => numeric(StyleSheet.flatten(byId('hero-reveal-4').props.style).opacity);
    await act(async () => image('.jpg').props.onLoad!({} as any));
    expect(timing).toHaveBeenCalledWith(StyleSheet.flatten(byId('hero-reveal-4').props.style).opacity,
      expect.objectContaining({duration: 180, toValue: 1, useNativeDriver: true}));
    expect(image('.png').props.fadeDuration).toBe(0);
    await act(async () => image('.png').props.onLoad!({} as any));
    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({duration: 140, useNativeDriver: true}));
    const pager = tree.root.findByType(ScrollView);
    await act(async () => pager.props.onMomentumScrollEnd!({nativeEvent: {contentOffset: {x: 5 * pager.props.snapToInterval!}}} as any));
    expect(incoming()).toContain(cinemaTint('#0088FF'));
    expect(NativeModules.HeroAmbient.sample).toHaveBeenCalledWith(base + 'Blue.jpg');
    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({duration: 420, useNativeDriver: true}));
    await act(async () => tree.unmount());
    prefetch.mockClear();
    await act(async () => { tree = Renderer.create(render()); });
    expect(prefetch).not.toHaveBeenCalled();
    expect(image('.png')).toBeDefined();
    timing.mockClear();
    await act(async () => image('.jpg').props.onLoad!({} as any));
    expect(opacity()).toBe(1);
    await act(async () => image('.png').props.onLoad!({} as any));
    expect(opacity()).toBe(1);
    expect(timing).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({duration: 140}));
  } finally {
    await act(async () => tree?.unmount());
    hook.mockReset(); motion.mockRestore(); timing.mockRestore(); prefetch.mockRestore();
    delete NativeModules.HeroAmbient; delete NativeModules.HeroTextDetector;
  }
});

test.each([[false, false], [false, true], [true, false]])('swipe depth on TV=%s with reduced motion=%s', async (tv, reduced) => {
  const platform = jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(tv);
  const preference = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduced);
  const binding = jest.spyOn(Animated, 'event');
  const hook = jest.mocked(useTitleArtwork).mockImplementation(key => ({
    heroBackdropUrl: 'https://art.example/depth/' + key, logoUrl: null,
    heroBackdropIsTextless: true, logoAspectRatio: null, detailBackdrops: [], posterUrl: null,
  }));
  const cards = ['Left','Right'].map(key => ({key, title: key, artTarget: key, details: jest.fn()}));
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<HeroCarousel cards={cards} active={false} Button={Pressable}
      focused={jest.fn()} restoreFocus={jest.fn()}/>); });
    await measureHero(tree, 320);
    const back = StyleSheet.flatten(tree.root.findByProps({testID: 'hero-art-plane-2'}).props.style);
    const front = StyleSheet.flatten(tree.root.findByProps({testID: 'hero-title-plane-2'}).props.style);
    if (tv || reduced) {
      expect(back.transform).toBeUndefined();
      expect(front.transform).toBeUndefined();
    } else {
      const [mapping, config] = binding.mock.calls[binding.mock.calls.length - 1];
      expect(config?.useNativeDriver).toBe(true);
      (mapping[0] as any).nativeEvent.contentOffset.x.setValue(800);
      expect(numeric(back.transform[0].translateX)).toBe(16);
      expect(numeric(back.transform[1].scale)).toBeCloseTo(.9925);
      expect(numeric(front.transform[0].translateX)).toBe(-6);
      expect(numeric(front.opacity)).toBeCloseTo(0.675);
    }
  } finally {
    await act(async () => tree?.unmount());
    hook.mockReset(); platform.mockRestore(); preference.mockRestore(); binding.mockRestore();
  }
});

test('Hero retries a transient PNG once, keeps text visible and clears failure on a new logo URL', async () => {
  jest.useFakeTimers();
  NativeModules.HeroTextDetector = {detectTextInImage: jest.fn().mockResolvedValue({hasText: false, blocks: [], maxTextHeightRatio: 0})};
  const art = {heroBackdropIsTextless: true, heroBackdropUrl: 'retry-scene.jpg', detailBackdrops: [], posterUrl: null,
    logoUrl: TMDB_IMAGES + '/original/first.png', logoAspectRatio: 3};
  const hook = jest.mocked(useTitleArtwork).mockReturnValue(art);
  const render = () => <HeroCarousel active cards={[{key: 'retry', artTarget: 'retry', title: 'Retry', details: jest.fn()}]}
    Button={Pressable} focused={jest.fn()} restoreFocus={jest.fn()}/>;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render()); });
    const logo = (name: string) => tree.root.findAllByType(Image).find(n => (n.props.source as any).uri === TMDB_IMAGES + '/w500/' + name + '.png');
    const text = () => tree.root.findAllByType(Text).some(n => n.props.children === 'Retry');
    const scene = () => tree.root.findAllByType(Image).find(n => (n.props.source as any)?.uri === art.heroBackdropUrl)!;
    const firstScene = scene();
    await act(async () => firstScene.props.onLoad!({} as any));
    await act(async () => logo('first')!.props.onError!({} as any));
    expect(text()).toBe(true);
    await act(async () => { jest.advanceTimersByTime(1500); });
    expect(text()).toBe(true);
    await act(async () => logo('first')!.props.onError!({} as any));
    await act(async () => { jest.advanceTimersByTime(3000); });
    expect(logo('first')).toBeUndefined();
    hook.mockReturnValue({...art, logoUrl: TMDB_IMAGES + '/original/updated.png'});
    await act(async () => tree.update(render()));
    expect(scene()).toBe(firstScene);
    await act(async () => logo('updated')!.props.onLoad!({} as any));
    expect(text()).toBe(false);
  } finally {
    await act(async () => tree?.unmount());
    delete NativeModules.HeroTextDetector;
    hook.mockReset();
    jest.useRealTimers();
  }
});

test('Home return after PiP restores the same ranked Hero artwork, metadata and native offset', async () => {
  const cards = ['One', 'Two', 'Three'].map((title, i) => ({key: title, title, year: String(2020+i),
    image: 'https://art.example/' + title + '.jpg', details: jest.fn()}));
  const render = (active: boolean, docked: boolean, rows = cards) =>
    <HeroCarousel active={active} docked={docked} cards={rows} Button={Pressable} focused={jest.fn()} restoreFocus={jest.fn()}/>;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render(true, false)); });
    await measureHero(tree, 320);
    const list = tree.root.findByType(FlatList);
    const go = jest.spyOn(list.instance, 'scrollToOffset').mockImplementation(() => {});
    await act(async () => list.props.onMomentumScrollEnd({nativeEvent: {contentOffset: {x: 4 * 320}}}));
    await act(async () => tree.update(render(false, false)));
    go.mockClear();
    await act(async () => tree.update(render(true, true, [cards[1], cards[0], cards[2]])));
    expect(go).toHaveBeenLastCalledWith({offset: 3 * 320, animated: false});
    expect(tree.root.findByProps({testID: 'hero-slide-3'}).findByType(Image).props.source).toMatchObject({uri: cards[1].image});
    expect(tree.root.findByProps({testID: 'hero-metadata'}).findByType(Text).props.children).toBe('2021');
    expect(tree.root.findByProps({focusId: 'featured_details'}).props.accessibilityLabel).toBe('Details • Two');
  } finally { await act(async () => tree?.unmount()); }
});
