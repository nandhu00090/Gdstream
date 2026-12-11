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
  for (const [ms, x, y] of [[0, .4, .4], [145, 1.12, 1.18], [275, 1.24, .72], [308, 1.24, .72], [360, 1, 1]]) {
    act(() => clock.setValue(ms));
    expect(transform(gem, 'scaleX')).toBeCloseTo(x);
    expect(transform(gem, 'scaleY')).toBeCloseTo(y);
  }
  for (const [i, letter] of ['N','Y','X'].entries()) {
    const node = tree.root.findByProps({testID: 'launch-letter-' + letter});
    const start = 320 + i * 60;
    act(() => clock.setValue(start));
    expect(transform(node, 'translateY')).toBe(14);
    act(() => clock.setValue(start + 140));
    expect(transform(node, 'translateY')).toBe(-7);
    act(() => clock.setValue(start + 340));
    expect(transform(node, 'translateY')).toBe(0);
  }
  expect(transform(gem, 'translateX')).toBe(0);
});

test('the letter mask clears the moving gem', async () => {
  const clock = new Animated.Value(0);
  await act(async () => { tree = Renderer.create(<LaunchLockup clock={clock}/>); });
  const style = (id: string) => StyleSheet.flatten(tree.root.findByProps({testID: id}).props.style);
  const gem = style('launch-gem');
  const mask = style('launch-letter-mask');
  expect(mask.overflow).toBe('hidden');
  for (let ms = 320; ms <= 780; ms += 8) {
    act(() => clock.setValue(ms));
    const edge = gem.left + gem.transform[0].translateX.__getValue() + 30 + 30 * gem.transform[2].scaleX.__getValue();
    expect(mask.left + mask.transform[0].translateX.__getValue() - edge).toBeGreaterThanOrEqual(7);
  }
});

test('each white glyph carries a native-clock rose opacity pulse, ending with the X glint', async () => {
  const clock = new Animated.Value(0);
  await act(async () => { tree = Renderer.create(<LaunchLockup clock={clock}/>); });
  const overlays = ['N', 'Y', 'X'].map(letter => {
    const node = tree.root.findByProps({testID: 'launch-letter-' + letter});
    const overlay = node.findByType(Animated.Text);
    expect(overlay.props).toMatchObject({children: letter, allowFontScaling: false, pointerEvents: 'none'});
    const base = overlay.parent!.findAllByType(Text).find(text => text.props.children === letter &&
      StyleSheet.flatten(text.props.style).color === '#FFFFFF')!;
    expect(base.props.allowFontScaling).toBe(false);
    const layer = StyleSheet.flatten(overlay.props.style);
    expect(layer).toMatchObject({...StyleSheet.flatten(base.props.style), position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
      zIndex: 1, color: '#FF1E4D', textShadowColor: 'rgba(255, 30, 77, 0.65)'});
    return layer.opacity;
  });
  function pulsesAt(ms: number): number[] {
    act(() => clock.setValue(ms));
    return overlays.map(opacity => opacity.__getValue());
  }
  expect(pulsesAt(0)).toEqual([0, 0, 0]);
  expect(pulsesAt(760)).toEqual([0, 0, 0]);
  for (let i = 0; i < 3; i++) {
    const start = 760 + i * 110;
    expect(pulsesAt(start)[i]).toBe(0);
    expect(pulsesAt(start + 48)[i]).toBeGreaterThan(.46);
    const peaks = pulsesAt(start + 95);
    expect(peaks[i]).toBeCloseTo(.92);
    expect(peaks.filter(value => value > .5)).toHaveLength(1);
    expect(pulsesAt(start + 167.5)[i]).toBeCloseTo(.46);
    expect(pulsesAt(start + 240)[i]).toBe(0);
  }
  expect(pulsesAt(980)[0]).toBeLessThan(.07);
  expect(pulsesAt(1220)).toEqual([0, 0, 0]);
  const x = tree.root.findByProps({testID: 'launch-letter-X'});
  const glint = StyleSheet.flatten(x.findByProps({testID: 'launch-x-glint'}).props.style);
  expect(glint.right).toBe(-glint.width / 2);
  for (const [time, opacity] of [[1075, 0], [1075 + 145 * .32, 1], [1220, 0]]) {
    act(() => clock.setValue(time));
    expect(glint.opacity.__getValue()).toBeCloseTo(opacity);
  }
});

test('the 60fps splash uses tapered radial streaks, short crescents and four-point sparks', () => {
  const intro = require('../assets/onyx_burst_fx.json');
  expect(intro).toMatchObject({fr: 60, ip: 0, op: 34, assets: []});
  const layers: any[] = intro.layers;
  expect(layers.filter(layer => layer.nm.startsWith('Energy streak '))).toHaveLength(9);
  expect(layers.filter(layer => layer.nm.startsWith('Crescent '))).toHaveLength(3);
  const sparks = layers.filter(layer => layer.nm.startsWith('Four-point spark '));
  expect(sparks).toHaveLength(4);
  for (const spark of sparks) expect(spark.shapes[0].ks.k.v).toHaveLength(8);
  for (const layer of layers) expect(layer.shapes.map((shape: any) => shape.ty)).toEqual(['sh', 'fl']);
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
