import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, StyleSheet, Text} from 'react-native';
import {OnyxHeaderBrand} from '../src/components/OnyxHeaderBrand';
import {Gemstone, LaunchLockup} from '../src/components/OnyxLogo';
import art from '../assets/onyx-flame.json';

let tree: Renderer.ReactTestRenderer;
afterEach(async () => { await act(async () => tree?.unmount()); jest.restoreAllMocks(); });

test('the real gem stretches, squashes and settles as the letters hop in sequence', async () => {
  const clock = new Animated.Value(0);
  await act(async () => { tree = Renderer.create(<LaunchLockup clock={clock}/>); });
  const gem = tree.root.findByProps({testID: 'launch-gem'});
  expect(gem.findByType(Gemstone).props.size).toBe(60);
  const read = (node: Renderer.ReactTestInstance) => StyleSheet.flatten(node.props.style);
  const transform = (node: Renderer.ReactTestInstance, key: string) =>
    read(node).transform.find((entry: any) => entry[key] !== undefined)[key].__getValue();
  expect(transform(gem, 'translateX')).toBe(72);
  for (const [ms, x, y] of [[0, .42, .42], [150, .86, 1.22], [250, 1.18, .84], [360, 1, 1]]) {
    clock.setValue(ms);
    expect(transform(gem, 'scaleX')).toBeCloseTo(x);
    expect(transform(gem, 'scaleY')).toBeCloseTo(y);
  }
  for (const [i, letter] of ['N','Y','X'].entries()) {
    const node = tree.root.findByProps({testID: 'launch-letter-' + letter});
    const start = 320 + i * 60;
    clock.setValue(start);
    expect(transform(node, 'translateY')).toBe(14);
    clock.setValue(start + 140);
    expect(transform(node, 'translateY')).toBe(-7);
    clock.setValue(start + 340);
    expect(transform(node, 'translateY')).toBe(0);
  }
  expect(transform(gem, 'translateX')).toBe(0);
});

test('the 60fps impact composition contains only circular shockwaves, long sparks and the radial flare', () => {
  const intro = require('../assets/onyx_burst_fx.json');
  expect(intro).toMatchObject({fr: 60, ip: 0, op: 34, assets: []});
  const layers: any[] = intro.layers;
  expect(layers).toHaveLength(13);
  expect(layers.filter(layer => layer.nm.startsWith('Spark '))).toHaveLength(10);
  const rings = layers.filter(layer => layer.nm.startsWith('Shockwave '));
  expect(rings).toHaveLength(2);
  for (const ring of rings) {
    expect(ring.shapes.map((shape: any) => shape.ty)).toEqual(['el','st']);
    expect(ring.ks.s.k[0].s).toEqual([65,65]);
    expect(ring.ks.s.k.at(-1).s).toEqual([235,235]);
  }
  expect(layers.at(-1).shapes[1]).toMatchObject({ty: 'gf', t: 2});
  function validate(node: any) {
    expect(node).not.toBeNull();
    if (typeof node === 'number') expect(Number.isFinite(node)).toBe(true);
    if (!node || typeof node !== 'object') return;
    if (node.a === 1) node.k.forEach((key: any, i: number) => {
      if (i) expect(key.t).toBeGreaterThan(node.k[i - 1].t);
      expect(key.s.length).toBeGreaterThan(0);
      if (i + 1 < node.k.length) expect(key.e).toEqual(node.k[i + 1].s);
    });
    if (node.ty === 'sh') {
      const {v, i, o} = node.ks.k;
      expect(v.length).toBeGreaterThan(1);
      expect(i).toHaveLength(v.length);
      expect(o).toHaveLength(v.length);
    }
    Object.values(node).forEach(validate);
  }
  validate(intro);
});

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
