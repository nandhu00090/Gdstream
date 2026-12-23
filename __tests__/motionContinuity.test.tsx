import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, View} from 'react-native';
import {createPosterBridge, PosterAnchor, PosterOverlay, canFlyPoster, returnHero} from '../src/components/PosterFlight';
import {playbackFraction, timelineMix} from '../src/components/FloatingPlayer';
import {useSeriesMotion} from '../src/components/useSeriesMotion';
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

test('episode still belongs to the plane until landing, then leaves the hero on reverse flight', async () => {
  const bridge = createPosterBridge();
  const node = React.createRef<React.ComponentRef<typeof View>>();
  const opacity = new Animated.Value(1);
  const rect = {x: 10, y: 250, width: 112, height: 63};
  const destination = {x: 0, y: 0, width: 320, height: 180};
  const card = {keys: ['episode'], node, opacity, rect, uri: 'https://art.example/episode.jpg'};
  bridge.source = card;
  bridge.rows.set('episode', {node, opacity, capture: () => card, onLayout: jest.fn(), onLoad: jest.fn()});
  timing.mockImplementation(() => .92);
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => {
      tree = Renderer.create(<>
        <View ref={node}/>
        <PosterOverlay bridge={bridge}/>
        <PosterAnchor series="episode" bridge={bridge} identity="episode" destination={destination} lightweight={false}>
          <View testID="episode-backdrop"/>
        </PosterAnchor>
      </>);
    });
    const hero = bridge.hero!;
    const plane = () => tree.root.findByProps({testID: 'poster-plane'}).props.style[1].opacity;
    const backdrop = () => tree.root.findByProps({testID: 'poster-destination'}).props.style[1].opacity;
    expect(tree.root.findByProps({testID: 'episode-backdrop'})).toBeTruthy();
    expect([plane(), backdrop()]).toEqual([1, 0]);
    hero.phase.value = 1;
    expect([plane(), backdrop()]).toEqual([0, 1]);

    jest.mocked(node.current!.measureInWindow).mockImplementationOnce(cb => cb(10, 250, 112, 63));
    jest.mocked(hero.node.current!.measureInWindow).mockImplementationOnce(cb => cb(0, 0, 320, 180));
    const pop = jest.fn();
    await act(async () => returnHero(bridge, () => true, pop, jest.fn()));
    expect(pop).toHaveBeenCalledTimes(1);
    expect([plane(), backdrop()]).toEqual([1, 0]);
    expect(timing).toHaveBeenCalledWith(0, expect.objectContaining({duration: 210}), expect.any(Function));
  } finally {
    await act(async () => tree?.unmount());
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

test.each([
  [0, .94, 22, 1, 1], [.5, .97, 11, .985, .86], [1, 1, 0, .97, .72],
])('Series depth push and Back share a single screen and grid phase at %s', async (phase, scale, y, gridScale, gridOpacity) => {
  let motion!: ReturnType<typeof useSeriesMotion>;
  function Screen() {
    motion = useSeriesMotion('show', false, false);
    return <View/>;
  }
  const checkPlanes = () => {
    expect(motion.screen).toEqual({opacity: phase, transform: [{translateY: y}, {scale}]});
    expect(motion.grid).toEqual({opacity: gridOpacity, transform: [{scale: gridScale}]});
  };
  timing.mockReturnValue(phase);
  let root!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { root = Renderer.create(<Screen/>); });
    expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 200}));
    expect(timing.mock.calls[0][1].easing(.5)).toBeCloseTo(.875);
    checkPlanes();
    const close = jest.fn();
    await act(async () => { motion.dismiss(close); motion.dismiss(close); });
    expect(timing).toHaveBeenCalledTimes(2);
    expect(timing).toHaveBeenLastCalledWith(0, expect.objectContaining({duration: 180}), expect.any(Function));
    expect(timing.mock.calls[1][1].easing(.25)).toBeCloseTo(.0625);
    checkPlanes();
    expect(close).not.toHaveBeenCalled();
    await act(async () => timing.mock.calls[1][2](true));
    expect(close).toHaveBeenCalledTimes(1);
  } finally { await act(async () => root?.unmount()); }
});

test('episode glides in and reverses with a transform-free PiP / reduced motion fallback', () => {
  const frame = (opacity: number, translateY: number, scale: number) => ({opacity, transform: [{translateY}, {scale}]});
  expect(browseFrame(0, 0, false)).toEqual(frame(0, 18, .96));
  expect(browseFrame(1, 0, false)).toEqual(frame(1, 0, 1));
  expect(browseFrame(1, 1, false)).toEqual(frame(0, 18, .94));
  expect(browseFrame(.25, 0, true)).toEqual(frame(.25, 0, 1));
  expect(browseFrame(1, .25, true)).toEqual(frame(.75, 0, 1));
});

test.each([
  [false, 160], [true, 140],
] as const)('episode offscreen Back with lightweight mode %s never launches a stale overlay', async (lightweight, duration) => {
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
    const motion = useBrowseMotion('show', lightweight, bridge);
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

test('returning from an episode preserves the settled Series screen and invalidates late Back callbacks', async () => {
  let motion!: ReturnType<typeof useSeriesMotion>;
  function Screen({covered}: {covered: boolean}) {
    motion = useSeriesMotion('show', false, covered);
    return <View/>;
  }
  let root!: Renderer.ReactTestRenderer;
  const close = jest.fn();
  try {
    await act(async () => { root = Renderer.create(<Screen covered={false}/>); });
    timing.mockReturnValueOnce(.5);
    await act(async () => motion.dismiss(close));
    const stale = timing.mock.calls[1][2];
    await act(async () => root.update(<Screen covered/>));
    await act(async () => root.update(<Screen covered={false}/>));
    await act(async () => stale(true));
    expect(close).not.toHaveBeenCalled();
    expect(timing).toHaveBeenCalledTimes(2);
    expect(motion.screen).toMatchObject({opacity: 1, transform: [{translateY: 0}, {scale: 1}]});
  } finally { await act(async () => root?.unmount()); }
});

test('Series PiP or reduced motion keeps the grid still and fades only the screen for 140ms', async () => {
  let motion!: ReturnType<typeof useSeriesMotion>;
  function Screen() {
    motion = useSeriesMotion('show', true, false);
    return <View/>;
  }
  timing.mockReturnValue(.5);
  let root!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { root = Renderer.create(<Screen/>); });
    expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 140, reduceMotion: 'never'}));
    expect(motion.screen).toEqual({opacity: .5, transform: []});
    expect(motion.grid).toEqual({opacity: 1, transform: []});
    await act(async () => motion.dismiss(jest.fn()));
    expect(timing).toHaveBeenCalledWith(0, expect.objectContaining({duration: 140}), expect.any(Function));
    expect(motion.screen).toEqual({opacity: .5, transform: []});
    expect(motion.grid).toEqual({opacity: 1, transform: []});
  } finally { await act(async () => root?.unmount()); }
});
