import {TMDB_IMAGES} from '../tmdbEndpoints';
import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, Dimensions, Image, Pressable, ScrollView, StyleSheet, Text} from 'react-native';
import {CatalogArtMotion} from '../src/components/ObsidianShimmer';
import {DetailBackdrops} from '../src/components/DetailBackdrops';

jest.setTimeout(20000);

const NextButton = (props: React.ComponentProps<typeof Pressable>) => <Pressable {...props} />;
let tree: Renderer.ReactTestRenderer | undefined;
let scroll: Animated.Value;
const originalSize = {window: Dimensions.get('window'), screen: Dimensions.get('screen')};

beforeEach(() => {
  jest.useFakeTimers();
  const phone = {width: 390, height: 844, fontScale: 1, scale: 2};
  Dimensions.set({window: phone, screen: phone});
  scroll = new Animated.Value(0);
  jest.spyOn(Animated, 'timing').mockImplementation((_value, config) => {
    let timer: ReturnType<typeof setTimeout>;
    return {start: done => { timer = setTimeout(() => done?.({finished: true}), config.duration); },
      stop: () => clearTimeout(timer), reset: jest.fn()} as Animated.CompositeAnimation;
  });
});
afterEach(async () => {
  await act(async () => tree?.unmount());
  tree = undefined;
  Dimensions.set(originalSize);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function render(stills: string[], fallback?: string, active = true) {
  const header = <DetailBackdrops stills={stills} fallback={fallback} active={active}
    scrollY={scroll} height={225} Button={NextButton}><Text>T</Text></DetailBackdrops>;
  await act(async () => { if (tree) tree.update(header); else tree = Renderer.create(header); });
}
const image = (role: 'base' | 'incoming') =>
  tree!.root.findAllByType(Image).find(node => node.props.testID === 'backdrop-' + role);
const decode = () => act(async () => {
  const incoming = image('incoming')!;
  incoming.props.onLoad!({} as any);
  incoming.props.onLoadEnd!();
});
const load = async () => {
  const first = !image('base');
  await decode();
  if (first) await tick(180);
};
const fail = () => act(async () => image('incoming')!.props.onError!({} as any));
const tap = () => act(async () => tree!.root.findByType(NextButton).props.onPress());
const tick = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
const fades = () => jest.mocked(Animated.timing).mock.calls.filter(([, config]) => config.duration === 900);
const monograms = () => tree!.root.findAllByType(Text);

test('first decoded backdrop fades over a touch-transparent shimmer even after Fresco evicts a remembered URI', async () => {
  const scene = <CatalogArtMotion active><DetailBackdrops stills={['fresh-detail.jpg']} active
    scrollY={scroll} height={240} Button={NextButton}/></CatalogArtMotion>;
  await act(async () => { tree = Renderer.create(scene); });
  expect(tree!.root.findByProps({testID: 'obsidian-shimmer'}).props.pointerEvents).toBe('none');
  expect(image('incoming')?.props.pointerEvents).toBe('none');
  await decode();
  expect(tree!.root.findByProps({testID: 'obsidian-shimmer'})).toBeTruthy();
  expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    duration: 180, useNativeDriver: true, toValue: 1,
  }));
  await tick(200);
  expect(tree!.root.findAllByProps({testID: 'obsidian-shimmer'})).toHaveLength(0);
  await act(async () => tree!.unmount());
  await act(async () => { tree = Renderer.create(scene); });
  expect(tree!.root.findByProps({testID: 'obsidian-shimmer'})).toBeTruthy();
  await act(async () => image('incoming')!.props.onLoadEnd!());
  expect(tree!.root.findByProps({testID: 'obsidian-shimmer'})).toBeTruthy();
  await load();
  expect(tree!.root.findAllByProps({testID: 'obsidian-shimmer'})).toHaveLength(0);
});

test('the five-second timer keeps the loaded base opaque until the staged image decodes and finishes its fade', async () => {
  await render(['a', 'b', 'c']);
  expect(monograms()).toHaveLength(1);
  await load();
  const first = image('base')!;
  const second = image('incoming')!;
  expect(first.props.source.uri).toBe('a');
  expect(second.props.source.uri).toBe('b');
  expect(StyleSheet.flatten(second.props.style).opacity).toBe(0);
  expect(tree!.root.findAllByType(ScrollView)).toHaveLength(0);
  expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({toValue: 1.05, useNativeDriver: true}));

  await tick(5000);
  expect(fades()).toHaveLength(0);
  expect(image('base')).toBe(first);
  expect(StyleSheet.flatten(first.props.style).opacity).toBe(1);
  expect(monograms()).toHaveLength(0);
  await load();
  expect(fades()).toHaveLength(1);
  expect(fades()[0][1]).toMatchObject({toValue: 1, useNativeDriver: true});
  await tick(899);
  expect(image('base')).toBe(first);
  expect(StyleSheet.flatten(first.props.style).opacity).toBe(1);
  await tick(1);
  expect(image('base')).toBe(second);
  expect(StyleSheet.flatten(second.props.style).opacity).toBe(1);
  expect(image('incoming')?.props.source.uri).toBe('c');
  expect(monograms()).toHaveLength(0);
});

test('a tap waits for decode, and returning to a still in the other buffer needs no second load event', async () => {
  await render(['a', 'b']);
  await load();
  const first = image('base');
  await tap();
  expect(fades()).toHaveLength(0);
  await load();
  await tick(900);
  expect(image('base')?.props.source.uri).toBe('b');
  expect(image('incoming')).toBe(first);
  await tap();
  expect(fades()).toHaveLength(2);
  await tick(900);
  expect(image('base')).toBe(first);
});

test.each(['error', 'timeout'])('an incoming %s skips the URI, holds the base and advances to the next decoded still', async reason => {
  await render(['a', 'broken', 'c']);
  await load();
  const first = image('base')!;
  const broken = image('incoming')!;
  const lateLoad = broken.props.onLoad!;
  expect(broken.props.source.uri).toBe('broken');
  if (reason === 'error') await fail();
  else await tick(7000);
  await act(async () => lateLoad({} as any));
  expect(fades()).toHaveLength(0);
  expect(image('base')).toBe(first);
  expect(StyleSheet.flatten(first.props.style).opacity).toBe(1);
  expect(image('incoming')?.props.source.uri).toBe('c');
  expect(monograms()).toHaveLength(0);
  await load();
  expect(fades()).toHaveLength(1);
  await tick(900);
  expect(image('base')?.props.source.uri).toBe('c');
  expect(image('incoming')?.props.source.uri).toBe('a');
  await load();
  await tap();
  await tick(900);
  expect(image('incoming')?.props.source.uri).toBe('c');
});

test('one surviving backdrop stays mounted with cycling stopped even after the list refreshes', async () => {
  await render(['a', 'bad']);
  await load();
  const first = image('base');
  await fail();
  await render(['bad', 'a']);
  expect(image('incoming')).toBeUndefined();
  expect(tree!.root.findAllByType(NextButton)).toHaveLength(0);
  await tick(30000);
  expect(image('base')).toBe(first);
  expect(fades()).toHaveLength(0);
  expect(monograms()).toHaveLength(0);
});

test('the monogram remains throughout failed requests, retries and timeouts', async () => {
  await render(['', ' ']);
  expect(monograms()).toHaveLength(1);
  await render(['broken', 'broken', 'stalled'], 'backup');
  expect(monograms()).toHaveLength(1);
  await fail();
  expect(image('incoming')?.props.source.uri).toBe('stalled');
  await tick(7000);
  expect(image('incoming')?.props.source.uri).toBe('backup');
  expect(monograms()).toHaveLength(1);
  await fail();
  expect(tree!.root.findAllByType(Image)).toHaveLength(0);
  expect(monograms()).toHaveLength(1);
});

test('a cached original and its w1280 URL share one mobile-sized image and a decoded backup survives list replacement', async () => {
  const cdn = TMDB_IMAGES + '/';
  await render([], 'https://image.tmdb.org/t/p/original/backup.jpg');
  expect(image('incoming')?.props.source.uri).toBe(cdn + 'w780/backup.jpg');
  await load();
  const backup = image('base');
  await render(['https://image.tmdb.org/t/p/original/still.jpg', cdn + 'w1280/still.jpg']);
  expect(image('base')).toBe(backup);
  expect(image('incoming')?.props.source.uri).toBe(cdn + 'w780/still.jpg');
  await load();
  await tick(900);
  expect(image('base')?.props.source.uri).toBe(cdn + 'w780/still.jpg');
  expect(image('incoming')).toBeUndefined();
});

test('scrolling offscreen, blurring and unmounting cancel timers and in-progress fades', async () => {
  const stills = ['a', 'b'];
  await render(stills);
  await load();
  const first = image('base');
  await act(async () => scroll.setValue(226));
  await tick(9000);
  expect(image('base')).toBe(first);
  expect(image('incoming')).toBeUndefined();
  await act(async () => scroll.setValue(0));
  await load();
  await tap();
  await render(stills, undefined, false);
  await tick(9000);
  expect(image('base')).toBe(first);
  expect(tree!.root.findAllByType(NextButton)).toHaveLength(0);
  await render(stills);
  expect(image('incoming')?.props.source.uri).toBe('b');
  await load();
  await tick(5000);
  expect(fades()).toHaveLength(2);
  await act(async () => tree!.unmount());
  tree = undefined;
  Dimensions.set(originalSize);
  const count = jest.mocked(Animated.timing).mock.calls.length;
  await tick(12000);
  expect(Animated.timing).toHaveBeenCalledTimes(count);
});

test('cached poster and scrim cover a cold backdrop until its decode and dissolve finish', async () => {
  await act(async () => { tree = Renderer.create(<DetailBackdrops poster="cached.jpg" stills={['cold.jpg']}
    active scrollY={scroll} height={225} Button={NextButton}/>); });
  await tick(1250);
  expect(tree!.root.findByProps({testID: 'backdrop-poster'}).props).toMatchObject({
    resizeMode: 'cover', fadeDuration: 0, source: {uri: 'cached.jpg', cache: 'force-cache'},
  });
  await decode();
  await tick(179);
  expect(tree!.root.findByProps({testID: 'backdrop-scrim'})).toBeTruthy();
  await tick(1);
  expect(tree!.root.findAllByProps({testID: 'backdrop-poster'})).toHaveLength(0);
  expect(image('base')?.props.source.uri).toBe('cold.jpg');
});
