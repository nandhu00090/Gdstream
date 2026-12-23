import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, View} from 'react-native';
import {createPosterBridge, usePosterBinding, PosterAnchor, PosterOverlay, canFlyPoster} from '../src/components/PosterFlight';
import {playbackFraction, timelineMix} from '../src/components/FloatingPlayer';
import {browseFrame, useBrowseMotion} from '../src/components/useBrowseMotion';
import {enteredBoost} from '../src/player/verticalSwipes';

jest.mock('react-native-vector-icons/Feather', () => 'Icon');

const timing = require('react-native-reanimated').withTiming;
const originalTiming = timing.getMockImplementation();
beforeEach(() => { jest.clearAllMocks(); });
afterEach(() => { timing.mockClear().mockImplementation(originalTiming); });

test('flight requires a still-bound, fully visible source outside PiP and reduced motion', () => {
  const rect = {x: 8, y: 52, width: 104, height: 156};
  const bounds = {width: 360, height: 740};
  expect(canFlyPoster(rect, bounds, true, false, false)).toBe(true);
  expect(canFlyPoster(rect, bounds, true, true, false)).toBe(false);
  expect(canFlyPoster(rect, bounds, true, false, true)).toBe(false);
  expect(canFlyPoster(rect, bounds, false, false, false)).toBe(false);
  expect(canFlyPoster({...rect, y: 660}, bounds, true, false, false)).toBe(false);
});

test.each([true, false])('the cached overlay reverses only to a visible bound cell (recycled %s)', async recycled => {
  jest.useFakeTimers();
  const bridge = createPosterBridge();
  const node = React.createRef<React.ComponentRef<typeof View>>();
  const card = {measureInWindow: jest.fn(cb => cb(10, 12, 70, 105))};
  const target = {measureInWindow: jest.fn(cb => cb(32, 50, 80, 120))};
  const rect = {x: 10, y: 12, width: 70, height: 105};
  const destination = {x: 32, y: 50, width: 80, height: 120};
  bridge.source = {keys: ['movie'], uri: 'https://art.example/a.jpg', node, rect};
  timing.mockImplementation((...args: any[]) => args[0] === 1 ? .6 : .4);
  const close = jest.fn();
  let root!: Renderer.ReactTestRenderer;
  try {
    await act(async () => {
      root = Renderer.create(<>
        <View testID="cell" ref={node}/>
        <PosterOverlay bridge={bridge}/>
        <PosterAnchor bridge={bridge} identity="movie" destination={destination} lightweight={false}><View/></PosterAnchor>
      </>);
    });
    const measure = (id: string) => root.root.findAllByType(View).find(view => view.props.testID === id)!.instance.measureInWindow;
    expect(measure('cell')).not.toHaveBeenCalled();
    expect(measure('poster-anchor')).not.toHaveBeenCalled();
    expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 230}), expect.any(Function));
    expect(root.root.findByProps({testID: 'poster-destination'}).props.style[1].opacity).toBe(0);
    const plane = root.root.findByProps({testID: 'poster-flight'});
    expect(plane.props.pointerEvents).toBe('none');
    expect(plane.props.source.cache).toBe('only-if-cached');
    if (recycled) node.current = null;
    else {
      measure('cell').mockImplementationOnce(card.measureInWindow);
      measure('poster-anchor').mockImplementationOnce(target.measureInWindow);
    }
    const anim = jest.spyOn(Animated, 'timing');
    await act(async () => bridge.dismiss?.(close));
    if (recycled) expect(anim).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({duration: 140, toValue: 0}));
    else expect(timing).toHaveBeenCalledWith(0, expect.objectContaining({duration: 230}), expect.any(Function));
    expect(root.root.findAllByProps({testID: 'poster-flight'}).length > 0).toBe(!recycled);
    await act(async () => { jest.advanceTimersByTime(300); });
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root?.unmount());
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});

test('the full and mini timelines hand off one playback fraction in both directions', () => {
  expect(playbackFraction(9, 0)).toBe(0);
  expect(playbackFraction(102, 100)).toBe(1);
  const fraction = playbackFraction(75, 300);
  expect(fraction).toBe(.25);
  expect([-.1, 0, .175, .35, 1, .175, 0].map(timelineMix)).toEqual([0, 0, .5, 1, 1, .5, 0]);
});

test('volume crosses boost once on the rising edge, never when already boosted', () => {
  expect(enteredBoost(.9, 1)).toBe(false);
  expect(enteredBoost(1, 1.001)).toBe(true);
  expect(enteredBoost(1.1, 2)).toBe(false);
  expect(enteredBoost(1.2, 1)).toBe(false);
});

test('catalog and related bindings snapshot poster geometry synchronously before a Series hero replaces the rail', async () => {
  const bridge = createPosterBridge();
  const layout = {x: 3, y: 5, width: 104, height: 156};
  const touch = {nativeEvent: {pageX: 85, pageY: 126, locationX: 48, locationY: 31}};
  let binding!: ReturnType<typeof usePosterBinding>;
  function Card() {
    binding = usePosterBinding('series', 'series.jpg');
    return <View ref={binding.node}/>;
  }
  timing.mockReturnValue(.4);
  let root!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { root = Renderer.create(<><PosterOverlay bridge={bridge}/><Card/></>); });
    binding.onLayout({nativeEvent: {layout}} as any);
    binding.onLoad();
    const source = binding.capture(touch as any)!;
    expect(source.rect).toEqual({...layout, x: 40, y: 100});
    expect(source.node.current?.measureInWindow).not.toHaveBeenCalled();
    bridge.source = {...source, keys: ['series']};
    await act(async () => root.update(<><PosterOverlay bridge={bridge}/><PosterAnchor bridge={bridge}
      destination={{x: 0, y: 24, width: 320, height: 180}} series identity="series" lightweight={false}/></>));
    expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 220}), expect.any(Function));
    expect(root.root.findByProps({testID: 'poster-flight'}).props.source.uri).toBe('series.jpg');
    expect(root.root.findByProps({testID: 'poster-destination'}).props.style[1].opacity).toBe(.4);
  } finally {
    await act(async () => root?.unmount());
  }
});

test.each([
  ['series', 24, 1, 18, .94],
  ['episode', 18, .96, 18, .94],
] as const)('%s glides in and reverses with a transform-free PiP / reduced motion fallback', (page, up, initial, down, end) => {
  const frame = (opacity: number, translateY: number, scale: number) => ({opacity, transform: [{translateY}, {scale}]});
  expect(browseFrame(page, 0, 0, false)).toEqual(frame(0, up, initial));
  expect(browseFrame(page, 1, 0, false)).toEqual(frame(1, 0, 1));
  expect(browseFrame(page, 1, 1, false)).toEqual(frame(0, down, end));
  expect(browseFrame(page, .25, 0, true)).toEqual(frame(.25, 0, 1));
  expect(browseFrame(page, 1, .25, true)).toEqual(frame(.75, 0, 1));
});

test.each([
  ['episode', false, 160], ['episode', true, 140], ['series', false, 140], ['series', true, 140],
] as const)('%s offscreen Back with lightweight mode %s never launches a stale overlay', async (page, lightweight, duration) => {
  const bridge = createPosterBridge();
  const close = jest.fn();
  const paint = jest.fn();
  const measure = jest.fn(cb => cb(12, 9000, 112, 63));
  const target = {uri: 'card.jpg', node: {current: {measureInWindow: measure} as any}};
  bridge.paint = paint;
  bridge.hero = {node: {current: {measureInWindow: (cb: Function) => cb(0, 0, 320, 180)} as any},
    returning: false, target: () => target, phase: {value: 1} as any};
  let back!: () => void;
  function Screen() {
    const motion = useBrowseMotion(page, 'show', lightweight, bridge);
    back = () => motion.dismiss(close);
    return <View/>;
  }
  let root!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { root = Renderer.create(<Screen/>); });
    await act(async () => back());
    expect(measure).toHaveBeenCalledTimes(lightweight ? 0 : 1);
    expect(paint).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
    expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration}), expect.any(Function));
  } finally { await act(async () => root?.unmount()); }
});
