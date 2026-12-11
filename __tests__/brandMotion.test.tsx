import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, StyleSheet, Text} from 'react-native';
import {OnyxHeaderBrand} from '../src/components/OnyxHeaderBrand';
import {Gemstone, LaunchLockup} from '../src/components/OnyxLogo';
import art from '../assets/onyx-flame.json';

let tree: Renderer.ReactTestRenderer;
afterEach(async () => { await act(async () => tree?.unmount()); jest.restoreAllMocks(); });

test('the native intro and resting mark share a canvas and a complete vector lockup', async () => {
  const intro = require('../assets/onyx_intro.json');
  expect(intro).toMatchObject({v: '5.12.2', fr: 60, ip: 0, op: 82, w: 1080, h: 420});
  await act(async () => { tree = Renderer.create(<LaunchLockup/>); });
  expect(StyleSheet.flatten(tree.root.findByProps({accessibilityLabel: 'Onyx'}).props.style))
    .toMatchObject({width: intro.w / 5, height: intro.h / 5});
  const layers: any[] = intro.layers;
  const byName = (name: string) => layers.find(l => l.nm === name);
  expect(layers.filter(l => l.nm.startsWith('Spark '))).toHaveLength(8);
  expect(layers.filter(l => l.nm.startsWith('Shockwave '))).toHaveLength(2);
  expect(byName('Faceted ruby O').shapes[0].it).toContainEqual(expect.objectContaining({ty: 'tm'}));
  expect(byName('Diagonal specular sweep')).toMatchObject({ip: 54, op: 75, tt: 1});
  expect(byName('Masked NYX').tt).toBe(1);
  expect(intro.assets[0].layers.map((l: any) => l.nm)).toEqual(['N', 'Y', 'X']);
  for (const stack of [layers, ...intro.assets.map((asset: any) => asset.layers)]) {
    expect(new Set(stack.map((l: any) => l.ind)).size).toBe(stack.length);
    stack.forEach((l: any, index: number) => {
      expect(l.op).toBeGreaterThan(l.ip);
      if (l.tt) expect(stack[index - 1].nm).toMatch(/matte|aperture/i);
      if (l.refId) expect(intro.assets.some((a: any) => a.id === l.refId)).toBe(true);
    });
  }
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
