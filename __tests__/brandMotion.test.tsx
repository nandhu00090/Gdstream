import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, StyleSheet, Text} from 'react-native';
import {OnyxHeaderBrand} from '../src/components/OnyxHeaderBrand';
import {Gemstone, LaunchLockup} from '../src/components/OnyxLogo';
import art from '../assets/onyx-flame.json';

let tree: Renderer.ReactTestRenderer;
afterEach(async () => { await act(async () => tree?.unmount()); jest.restoreAllMocks(); });

test('the cold gemstone strikes, rings out and settles into the spaced lockup', async () => {
  const clock = new Animated.Value(0);
  await act(async () => { tree = Renderer.create(<LaunchLockup clock={clock} />); });
  const read = (id: string) => StyleSheet.flatten(tree.root.findByProps({testID: id}).props.style);
  const value = (v: any) => typeof v === 'number' ? v : v.__getValue();
  const scale = (id: string) => value(read(id).transform.find((t: any) => t.scale !== undefined).scale);
  expect(scale('impact-stone')).toBeCloseTo(0.45);
  expect(value(read('impact-stone').opacity)).toBe(0);
  await act(async () => clock.setValue(220));
  expect(scale('impact-stone')).toBeCloseTo(1.08);
  expect(value(read('impact-ring').opacity)).toBeGreaterThan(0);
  expect(value(read('launch-letter-N').opacity)).toBe(0);
  await act(async () => clock.setValue(394));
  expect(value(read('launch-letter-N').opacity)).toBeGreaterThan(0);
  expect(value(read('launch-letter-Y').opacity)).toBe(0);
  await act(async () => clock.setValue(469));
  expect(value(read('launch-letter-Y').opacity)).toBeGreaterThan(0);
  expect(value(read('launch-letter-X').opacity)).toBe(0);
  await act(async () => clock.setValue(800));
  for (const id of ['impact-stone', 'launch-letter-N', 'launch-letter-Y', 'launch-letter-X']) {
    expect(scale(id)).toBe(1);
    expect(value(read(id).opacity)).toBe(1);
  }
  expect(value(read('impact-ring').opacity)).toBe(0);
  expect(StyleSheet.flatten(tree.root.findByProps({accessibilityLabel: 'Onyx'}).props.style).gap).toBe(15);
}, 20000);

test('the Home wordmark pairs a single gemstone with static NYX lettering', async () => {
  const loop = jest.spyOn(Animated, 'loop');
  const timing = jest.spyOn(Animated, 'timing');
  await act(async () => { tree = Renderer.create(<OnyxHeaderBrand revealed={false} />); });
  expect(timing).not.toHaveBeenCalled();
  await act(async () => tree.update(<OnyxHeaderBrand />));
  expect(tree.root.findAllByType(Gemstone)).toHaveLength(1);
  expect(tree.root.findByType(Text).props.children).toBe('NYX');
  await act(async () => tree.update(<OnyxHeaderBrand />));
  expect(timing).toHaveBeenCalledTimes(1);
  expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({delay: 250, duration: 950, useNativeDriver: true}));
  expect(loop).not.toHaveBeenCalled();
});

test('a replacement Lottie composition has usable timing, layers, references and Bezier paths', () => {
  expect(parseInt(art.v, 10)).toBeGreaterThanOrEqual(5);
  expect(Math.min(art.fr, art.w, art.h, art.op - art.ip)).toBeGreaterThan(0);
  expect(art.layers.length).toBeGreaterThan(0);
  const assets: Array<{id: string; layers?: any[]}> = art.assets;
  const ids = new Set(assets.map(asset => asset.id));
  function checkShapes(items: any[]) {
    for (const item of items) {
      if (item.ty === 'gr') checkShapes(item.it);
      if (item.ty !== 'sh') continue;
      const paths = item.ks.a ? item.ks.k.flatMap((k: any) => [...(k.s ?? []), ...(k.e ?? [])]) : [item.ks.k];
      expect(paths.length).toBeGreaterThan(0);
      for (const path of paths) {
        expect(path.v.length).toBeGreaterThan(0);
        expect(path.i).toHaveLength(path.v.length);
        expect(path.o).toHaveLength(path.v.length);
        expect([...path.v, ...path.i, ...path.o].every(pair => pair.length === 2 && pair.every(Number.isFinite))).toBe(true);
      }
    }
  }
  for (const layer of [...art.layers, ...assets.flatMap(asset => asset.layers ?? [])]) {
    if (layer.refId) expect(ids.has(layer.refId)).toBe(true);
    checkShapes(layer.shapes ?? []);
  }
});
