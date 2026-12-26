import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {View} from 'react-native';
import {usePosterBinding, usePosterMotion, PosterAnchor, PosterOverlay, canFlyPoster} from '../src/components/PosterFlight';
import {playbackFraction, timelineMix} from '../src/components/FloatingPlayer';
import {useSeriesMotion} from '../src/components/useSeriesMotion';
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
  expect(canFlyPoster({...rect, y: 660}, bounds, true, false, false, true)).toBe(true);
  expect(canFlyPoster({...rect, y: 760}, bounds, true, false, false, true)).toBe(false);
});

test('cold artwork and cell recycling keep one host ref and invalidate only the old movie', async () => {
  let binding!: ReturnType<typeof usePosterBinding>;
  function Cell({id, uri}: {id: string; uri?: string}) {
    binding = usePosterBinding(id, uri);
    return <View ref={binding.node}/>;
  }
  let root!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { root = Renderer.create(<Cell id="A"/>); });
    const node = binding.node;
    await act(async () => root.update(<Cell id="A" uri="a.jpg"/>));
    expect(binding.node).toBe(node);
    const original = binding.capture();
    binding.onError();
    await act(async () => root.update(<Cell id="B" uri="a.jpg"/>));
    expect(binding.node).toBe(node);
    expect(original.isCurrent()).toBe(false);
    expect(binding.capture().uri).toBe('a.jpg');
    await act(async () => root.update(<Cell id="C" uri="c.jpg"/>));
    expect(binding.node).toBe(node);
    node.current = null;
    const anchor = binding.capture({nativeEvent: {pageX: 105, pageY: 263, locationX: 90, locationY: 160}} as any,
      {x: 3, y: 3, width: 48, height: 72});
    expect(anchor.rect).toEqual({x: 18, y: 106, width: 48, height: 72});
    expect(anchor.isCurrent()).toBe(true);
  } finally { await act(async () => root?.unmount()); }
});

test.each(['visible', 'recycled', 'offscreen', 'detached', 'timeout'])('movie Back validates the live card before flying (%s)', async state => {
  const fallback = state !== 'visible';
  jest.useFakeTimers();
  let motion!: ReturnType<typeof usePosterMotion>;
  let binding!: ReturnType<typeof usePosterBinding>;
  const card = {measureInWindow: jest.fn(cb => cb(10, state === 'offscreen' ? -14 : 12, 70, 105))};
  const target = {measureInWindow: jest.fn(cb => cb(32, 50, 80, 120))};
  const rect = {x: 10, y: 12, width: 70, height: 105};
  const destination = {x: 32, y: 50, width: 80, height: 120};
  function Scene({open, id = 'movie'}: {open: boolean; id?: string}) {
    motion = usePosterMotion();
    const {bridge} = motion;
    binding = usePosterBinding(id, 'https://art.example/a.jpg');
    return <>
      <View testID="cell" ref={binding.node}/>
      <PosterOverlay bridge={bridge}/>
      {open && <PosterAnchor bridge={bridge} identity="movie" lightweight={false}><View/></PosterAnchor>}
    </>;
  }
  timing.mockImplementation((...args: any[]) => args[0] === 1 ? .6 : .4);
  const close = jest.fn();
  let root!: Renderer.ReactTestRenderer;
  try {
    await act(async () => {
      root = Renderer.create(<Scene open={false}/>);
    });
    const {bridge} = motion;
    await act(async () => {
      bridge.source = {...binding.capture(), keys: ['movie'], rect};
      bridge.launch('movie', destination, false);
      root.update(<Scene open/>);
    });
    expect(binding.activeMovieId.value).toBe('movie');
    const measure = (id: string) => root.root.findAllByType(View).find(view => view.props.testID === id)!.instance.measureInWindow;
    expect(measure('cell')).not.toHaveBeenCalled();
    expect(measure('poster-anchor')).not.toHaveBeenCalled();
    expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 240}), expect.any(Function));
    expect(root.root.findByProps({testID: 'poster-destination'}).props.style[1].opacity).toBe(0);
    const plane = root.root.findByProps({testID: 'poster-flight'});
    expect(plane.props.pointerEvents).toBe('none');
    expect(plane.props.source.cache).toBe('force-cache');
    if (state === 'recycled') await act(async () => root.update(<Scene open id="other"/>));
    else if (state === 'detached') measure('cell').mockImplementationOnce(() => { throw new Error('detached'); });
    else if (state === 'timeout') {
      measure('cell').mockImplementationOnce(() => {});
      measure('poster-anchor').mockImplementationOnce(target.measureInWindow);
    } else {
      measure('cell').mockImplementationOnce(card.measureInWindow);
      measure('poster-anchor').mockImplementationOnce(target.measureInWindow);
    }
    await act(async () => bridge.dismiss?.(close));
    if (state === 'timeout') await act(async () => { jest.advanceTimersByTime(64); });
    expect(timing).toHaveBeenCalledWith(0, expect.objectContaining({duration: fallback ? 125 : 240}), expect.any(Function));
    expect(binding.activeMovieId.value).toBe(fallback ? '' : 'movie');
    if (fallback) {
      expect(motion.screen).toEqual({opacity: .4, transform: [{translateY: 12 * .6}, {scale: .97 + .03 * .4}]});
      expect(close).not.toHaveBeenCalled();
    }
    expect(root.root.findAllByProps({testID: 'poster-flight'}).length > 0).toBe(!fallback);
    const finish = timing.mock.calls[timing.mock.calls.length - 1][2];
    await act(async () => finish(false));
    expect(close).toHaveBeenCalledTimes(fallback ? 0 : 1);
    await act(async () => { finish(true); finish(true); });
    expect(binding.activeMovieId.value).toBe('');
    expect(root.root.findAllByProps({testID: 'poster-flight'})).toHaveLength(0);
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

test.each([
  [0, .97, 12, 1, 1], [.5, .985, 6, .985, .86], [1, 1, 0, .97, .72],
])('Series depth push and Back share a single screen and grid phase at %s', async (phase, scale, y, gridScale, gridOpacity) => {
  let motion!: ReturnType<typeof useSeriesMotion>;
  function Screen() {
    motion = useSeriesMotion('show', false, false);
    return <View/>;
  }
  const checkPlanes = () => {
    expect(motion.screen).toEqual({opacity: phase === .5 ? .75 : phase, transform: [{translateY: y}, {scale}]});
    expect(motion.grid).toEqual({opacity: gridOpacity, transform: [{scale: gridScale}]});
  };
  timing.mockReturnValue(phase);
  let root!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { root = Renderer.create(<Screen/>); });
    expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 140}));
    expect(timing.mock.calls[0][1].easing(.5)).toBeCloseTo(.875);
    checkPlanes();
    expect(motion.backing).toEqual({opacity: 1});
    const close = jest.fn();
    await act(async () => { motion.dismiss(close); motion.dismiss(close); });
    expect(timing).toHaveBeenCalledTimes(2);
    expect(timing).toHaveBeenLastCalledWith(0, expect.objectContaining({duration: 130}), expect.any(Function));
    expect(timing.mock.calls[1][1].easing(.25)).toBeCloseTo(.0625);
    checkPlanes();
    expect(motion.backing).toEqual({opacity: phase});
    expect(close).not.toHaveBeenCalled();
    await act(async () => timing.mock.calls[1][2](true));
    expect(close).toHaveBeenCalledTimes(1);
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
