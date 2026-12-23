import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, View} from 'react-native';
import {createPosterBridge, PosterAnchor, PosterOverlay, canFlyPoster} from '../src/components/PosterFlight';
import {playbackFraction, timelineMix} from '../src/components/FloatingPlayer';
import {enteredBoost} from '../src/player/verticalSwipes';

jest.mock('react-native-vector-icons/Feather', () => 'Icon');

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
  bridge.source = {keys: ['movie'], uri: 'https://art.example/a.jpg', node};
  const close = jest.fn();
  let root!: Renderer.ReactTestRenderer;
  try {
    await act(async () => {
      root = Renderer.create(<>
        <View testID="cell" ref={node}/>
        <PosterOverlay bridge={bridge}/>
        <PosterAnchor bridge={bridge} identity="movie" lightweight={false}><View/></PosterAnchor>
      </>);
    });
    const measure = (id: string) => root.root.findAllByType(View).find(view => view.props.testID === id)!.instance.measureInWindow;
    measure('cell').mockImplementationOnce(card.measureInWindow);
    measure('poster-anchor').mockImplementationOnce(target.measureInWindow);
    await act(async () => { jest.advanceTimersByTime(32); });
    const plane = root.root.findByProps({testID: 'poster-flight'});
    expect(plane.props.pointerEvents).toBe('none');
    expect(plane.props.source.cache).toBe('only-if-cached');
    expect(card.measureInWindow).toHaveBeenCalledTimes(1);
    expect(target.measureInWindow).toHaveBeenCalledTimes(1);
    await act(async () => { jest.advanceTimersByTime(400); });
    if (recycled) node.current = null;
    else {
      measure('cell').mockImplementationOnce(card.measureInWindow);
      measure('poster-anchor').mockImplementationOnce(target.measureInWindow);
    }
    const anim = jest.spyOn(Animated, 'timing');
    await act(async () => bridge.dismiss?.(close));
    expect(anim).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({duration: recycled ? 140 : 260, toValue: 0}));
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
