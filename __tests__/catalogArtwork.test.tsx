import {DeferredDetailDiscovery} from '../src/components/DetailDiscovery';
import {artworkResizeMethod, displayArtwork} from '../src/components/imageSizing';
import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {AccessibilityInfo, Animated, Platform, StyleSheet, View} from 'react-native';
import {CachedPosterImage} from '../src/components/CachedPosterImage';
import {CatalogArtMotion, ObsidianShimmer} from '../src/components/ObsidianShimmer';

jest.mock('../src/components/titleDiscovery', () => ({similarLibrary: () => []}));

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

test('sized posters retain one source through load, fade and repeated parent renders', async () => {
  const uri = displayArtwork('/stablePoster.jpg', 'poster')!;
  await act(async () => { tree = Renderer.create(poster(uri)); });
  const source = art().props.source;
  expect(art().props.resizeMethod).toBe('scale');
  await act(async () => { art().props.onLoad(); art().props.onLoadEnd(); });
  await act(async () => { jest.advanceTimersByTime(250); });
  await act(async () => { tree.update(poster(uri)); });
  expect(art().props.source === source).toBe(true);
  expect(artworkResizeMethod(displayArtwork('/still.jpg', 'hero'))).toBe('scale');
  expect(artworkResizeMethod('https://art.example/full.jpg')).toBe('resize');
  expect(artworkResizeMethod('file:///original.jpg')).toBe('resize');
});

test('cold credits reserve the cast slot and About never appears ahead of it during PiP staging', async () => {
  const details = (loaded: boolean) => <DeferredDetailDiscovery staged loading={!loaded}
    file={{name: 'Voyager.mkv'}} library={[]} metadata={{}} Button={View} open={jest.fn()}
    meta={loaded ? {cast: ['First Actor']} : {}}>
    <View testID="about"/>
  </DeferredDetailDiscovery>;
  await act(async () => { tree = Renderer.create(details(false)); });
  const slot = StyleSheet.flatten(tree.root.findByProps({testID: 'cast-loading'}).props.style);
  expect(tree.root.findAllByProps({testID: 'about'})).toHaveLength(0);
  await act(async () => { tree.update(details(true)); });
  const loaded = tree.root.findByProps({testID: 'cast-loaded'});
  expect(StyleSheet.flatten(loaded.props.style).minHeight).toBe(slot.minHeight);
  expect(tree.root.findAllByProps({testID: 'about'})).toHaveLength(0);
  await act(async () => { jest.advanceTimersByTime(100); });
  expect(tree.root.findByProps({testID: 'cast-loaded'})).toBe(loaded);
  expect(tree.root.findByProps({testID: 'about'})).toBeTruthy();
});

test('PiP defers secondary rails, cancels stale frames and preserves immediate inline metadata', async () => {
  const details = (name: string, inline = false) => <DeferredDetailDiscovery key={name} staged inline={inline}
    file={{name}} library={[]} meta={{director: name}} metadata={{}} Button={View} open={jest.fn()}/>;
  const loaded = () => tree.root.findAllByProps({testID: 'cast-loaded'}).length > 0;
  // RN's Jest shim can run nested RAF callbacks in the same timer tick.
  // Flush exactly one display frame, including cancellation on a title change.
  let id = 0;
  const callbacks = new Map<number, (time: number) => void>();
  jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(callback => {
    callbacks.set(++id, callback);
    return id;
  });
  jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(handle => { if (handle != null) callbacks.delete(handle); });
  const frame = () => act(async () => {
    const pending = [...callbacks.values()];
    callbacks.clear();
    pending.forEach(callback => callback(0));
  });
  await act(async () => { tree = Renderer.create(details('First')); });
  await frame();
  expect(loaded()).toBe(false);
  await act(async () => { tree.update(details('Second')); });
  expect(callbacks.size).toBe(1);
  await frame();
  expect(loaded()).toBe(false);
  await frame();
  expect(loaded()).toBe(true);
  await act(async () => { tree.update(details('Inline', true)); });
  expect(loaded()).toBe(true);
});
