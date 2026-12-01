import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, StyleSheet} from 'react-native';
import LottieView from 'lottie-react-native';
import {OnyxHeaderBrand} from '../src/components/OnyxHeaderBrand';
import {contacts, diveImpact, flameFlight, lapMs, settleMs} from '../src/components/flameHop';
import {LaunchLockup} from '../src/components/OnyxLogo';
import art from '../assets/onyx-flame.json';

let tree: Renderer.ReactTestRenderer;
afterEach(async () => { await act(async () => tree?.unmount()); jest.restoreAllMocks(); });

test('the cold gemstone strikes, rings out and settles into the spaced lockup', async () => {
  const clock = new Animated.Value(0);
  await act(async () => { tree = Renderer.create(<LaunchLockup clock={clock} dissolve={new Animated.Value(0)} />); });
  const read = (id: string) => StyleSheet.flatten(tree.root.findByProps({testID: id}).props.style);
  const value = (v: any) => typeof v === 'number' ? v : v.__getValue();
  const scale = (id: string) => value(read(id).transform.find((t: any) => t.scale !== undefined).scale);
  expect(scale('impact-stone')).toBeCloseTo(1.35);
  await act(async () => clock.setValue(230));
  expect(scale('impact-stone')).toBeCloseTo(0.96);
  expect(value(read('impact-ring').opacity)).toBeCloseTo(0.7);
  await act(async () => clock.setValue(1050));
  expect(scale('impact-stone')).toBe(1);
  expect(scale('impact-ring')).toBeCloseTo(2.1);
  expect(value(read('impact-ring').opacity)).toBe(0);
  expect(StyleSheet.flatten(tree.root.findByProps({accessibilityLabel: 'Onyx'}).props.style).gap).toBe(15);
}, 20000);

test('the hop uses measured glyph contacts, compresses at each landing and returns to the icon', () => {
  const gem = {x: 14, y: 43};
  const glyphs = [47, 64, 78, 91].map((x, i) => ({x, y: i ? 36 : 32}));
  const path = flameFlight(gem, glyphs);
  expect(path.times.every((t, i) => i === 0 || t > path.times[i-1])).toBe(true);
  contacts.forEach((at, i) => {
    const k = path.times.indexOf(at);
    expect([path.xs[k], path.ys[k]]).toEqual([glyphs[i].x, glyphs[i].y]);
    expect(path.ys[k - 6]).toBeLessThan(glyphs[i].y);
    expect(path.ys[k+1]).toBeCloseTo(glyphs[i].y + 3.5);
    expect(path.ys[k+2]).toBeCloseTo(glyphs[i].y - 1);
  });
  for (const t of [0, diveImpact, lapMs]) {
    const k = path.times.indexOf(t);
    expect([path.xs[k], path.ys[k]]).toEqual([gem.x, gem.y]);
  }
});

test('only visible loading mounts the orb and flare; refresh during the final dive starts at the icon', async () => {
  const timing = Animated.timing;
  let finishDive!: (state: {finished: boolean}) => void;
  jest.spyOn(Animated, 'timing').mockImplementation((v, config) => {
    const motion = timing(v, config);
    if (config.duration !== settleMs) return motion;
    expect(config.useNativeDriver).toBe(true);
    return {...motion, start: cb => { finishDive = cb!; }};
  });
  const lap = jest.spyOn(Animated, 'loop');
  const header = (loading: boolean, visible = true) => <OnyxHeaderBrand loading={loading} visible={visible} />;
  await act(async () => { tree = Renderer.create(header(false)); });
  await act(async () => {
    ['brand-gem', ...contacts.map((_, i) => `brand-letter-${i}`)].forEach((id, i) => {
      tree.root.findByProps({testID: id}).props.onLayout({nativeEvent: {layout: {
        x: i === 0 ? 0 : 36 + (i-1)*14, y: 27, width: i === 0 ? 28 : 14, height: 28,
      }}});
    });
  });
  const flames = () => tree.root.findAllByType(LottieView);
  expect(flames()).toHaveLength(0);
  await act(async () => tree.update(header(true)));
  expect(flames()).toHaveLength(2);
  expect(flames().every(f => f.props.source === art && f.props.hardwareAccelerationAndroid)).toBe(true);
  expect(lap).toHaveBeenCalledTimes(1);
  await act(async () => tree.update(header(false)));
  expect(flames()).toHaveLength(2);
  await act(async () => tree.update(header(true)));
  expect(lap).toHaveBeenCalledTimes(1);
  await act(async () => finishDive({finished: true}));
  expect(lap).toHaveBeenCalledTimes(2);
  await act(async () => tree.update(header(false)));
  await act(async () => finishDive({finished: true}));
  expect(flames()).toHaveLength(0);
  await act(async () => tree.update(header(true)));
  await act(async () => tree.update(header(true, false)));
  expect(flames()).toHaveLength(0);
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
