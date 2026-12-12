import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {AccessibilityInfo, Animated, Platform, StyleSheet, View} from 'react-native';
import {CachedPosterImage} from '../src/components/CachedPosterImage';
import {CatalogArtMotion, ObsidianShimmer} from '../src/components/ObsidianShimmer';

let tree: Renderer.ReactTestRenderer;
beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});
afterEach(async () => {
  await act(async () => tree?.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const poster = (uri: string) => <CatalogArtMotion active><CachedPosterImage uri={uri} imageTestID="art"/></CatalogArtMotion>;
const art = () => tree.root.findByProps({testID: 'art'});
const opacity = () => {
  const value = StyleSheet.flatten(art().props.style).opacity;
  return typeof value === 'number' ? value : value.__getValue();
};
const placeholder = () => tree.root.findAllByType(View).filter(node => node.props.testID === 'obsidian-shimmer');

test('Fresco posters fade over obsidian once, then appear immediately on URI revisit', async () => {
  const uri = 'https://art.example/cached.jpg';
  const timing = jest.spyOn(Animated, 'timing');
  await act(async () => { tree = Renderer.create(poster(uri)); });
  expect(art().props.source).toEqual({uri, cache: 'force-cache'});
  expect(art().props.fadeDuration).toBe(0);
  expect(art().props.pointerEvents).toBe('none');
  expect(placeholder()).toHaveLength(1);
  expect(opacity()).toBe(0);
  await act(async () => { art().props.onLoad(); art().props.onLoadEnd(); });
  expect(timing).toHaveBeenCalledWith(expect.any(Animated.Value),
    expect.objectContaining({duration: 200, toValue: 1, useNativeDriver: true}));
  await act(async () => { jest.advanceTimersByTime(250); });
  expect(placeholder()).toHaveLength(0);
  expect(opacity()).toBe(1);
  await act(async () => tree.update(poster('https://art.example/other.jpg')));
  expect(placeholder()).toHaveLength(1);
  expect(opacity()).toBe(0);
  timing.mockClear();
  await act(async () => tree.update(poster(uri)));
  expect(placeholder()).toHaveLength(0);
  expect(opacity()).toBe(1);
  await act(async () => { art().props.onLoad(); art().props.onLoadEnd(); });
  expect(timing).not.toHaveBeenCalled();
});

test('a failed request stays cold when a recycler reuses the cell', async () => {
  const uri = 'https://art.example/retry.jpg';
  await act(async () => { tree = Renderer.create(poster(uri)); });
  await act(async () => { art().props.onError(); art().props.onLoadEnd(); });
  await act(async () => tree.update(poster('https://art.example/recycled.jpg')));
  await act(async () => tree.update(poster(uri)));
  expect(opacity()).toBe(0);
  expect(placeholder()).toHaveLength(1);
});

test.each([[false, false], [true, false], [false, true]])(
  'shared skeleton sweep and image fade respect TV=%s reduced motion=%s', async (tv, reduced) => {
    jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(tv);
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduced);
    const loop = jest.spyOn(Animated, 'loop');
    await act(async () => { tree = Renderer.create(<CatalogArtMotion active><ObsidianShimmer hero/>
      <CachedPosterImage uri={'https://art.example/' + tv + reduced} imageTestID="art"/></CatalogArtMotion>); });
    await act(async () => {
      for (const shimmer of placeholder()) {
        shimmer.props.onLayout?.({nativeEvent: {layout: {width: 200}}});
      }
    });
    const sweeps = () => tree.root.findAllByType(Animated.View).filter(node => node.props.testID === 'obsidian-sweep');
    if (tv || reduced) {
      expect(sweeps()).toHaveLength(0);
      expect(loop).not.toHaveBeenCalled();
      await act(async () => { art().props.onLoad(); art().props.onLoadEnd(); });
      expect(opacity()).toBe(1);
      expect(placeholder()).toHaveLength(1); // Only the independent Hero placeholder remains.
    } else {
      expect(sweeps()).toHaveLength(2);
      expect(loop).toHaveBeenCalledTimes(1);
    }
  });
