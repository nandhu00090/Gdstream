import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, AppState, Dimensions, StyleSheet} from 'react-native';
import {CinemaSpectrumBackdrop} from '../src/components/CinemaSpectrumBackdrop';

let tree: Renderer.ReactTestRenderer;
let appState: (state: 'active' | 'background') => void;
async function mount(element: React.ReactElement) {
  await act(async () => { tree = Renderer.create(element); });
  await act(async () => appState('active'));
}
const initialDimensions = {window: Dimensions.get('window'), screen: Dimensions.get('screen')};
const node = (testID: string) => tree.root.findByProps({testID});
const style = (testID: string) => StyleSheet.flatten(node(testID).props.style);
const numeric = (v: number | {__getValue: () => number}) => typeof v === 'number' ? v : v.__getValue();
const resize = (width: number, height: number) => {
  const window = {width, height, scale: 1, fontScale: 1};
  Dimensions.set({window, screen: window});
};

beforeEach(() => {
  resize(390, 844);
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, fn) => {
    appState = fn; return {remove: jest.fn()};
  });
  // Advance the actual interpolation inputs explicitly, as native frame callbacks do on a device.
  jest.spyOn(Animated, 'loop').mockImplementation(motion => ({...motion, start: jest.fn(), stop: jest.fn()}));
});
afterEach(async () => {
  await act(async () => tree?.unmount());
  Dimensions.set(initialDimensions);
  jest.restoreAllMocks();
});

test('the spectrum fits portrait and landscape with feathered edges and a permanent center shade', async () => {
  const greeting = new Animated.Value(0);
  await mount(<CinemaSpectrumBackdrop greeting={greeting} />);
  const ids = new Set(tree.root.findAll(n => typeof n.type === 'string' &&
    /^spectrum-(ambient|ribbons|filaments)-\d+$/.test(n.props.testID ?? '')).map(n => n.props.testID as string));
  expect(ids.size).toBe(15);
  const gradients = [...ids].map(id => String(style(id).backgroundImage));
  for (const color of ['#E50914', '#FF1E42', '#00C8FF', '#1A6BFF', '#FFB800', '#A826FF', '#FF5733']) {
    expect(gradients.some(g => g.includes(color))).toBe(true);
  }
  expect(gradients.every(g => g.includes('ellipse closest-side') && g.endsWith('00 100%)'))).toBe(true);
  expect(style('theatre-backdrop').backgroundColor).toBe('#050508');
  expect(style('spectrum-center-shade').backgroundImage).toContain('at center');
  const wide = 'spectrum-ambient-0', mid = 'spectrum-ribbons-0', thin = 'spectrum-filaments-0';
  expect(numeric(style(thin).opacity)).toBe(1); // Fresh sign-in skips the logo bloom.
  expect(style(wide).width).toBeGreaterThan(style(mid).width);
  expect(style(mid).width).toBeGreaterThan(style(thin).width);
  const portrait = style(mid);
  await act(async () => resize(1280, 720));
  const tv = style(mid);
  expect(tv.width / portrait.width).toBeCloseTo(1280 / 390);
  expect(tv.height / portrait.height).toBeCloseTo(720 / 844);
  expect((tv.left + tv.width / 2) / 1280).toBeCloseTo((portrait.left + portrait.width / 2) / 390);
  expect(Animated.loop).toHaveBeenCalledTimes(3);
}, 20000);

test('the logo bloom gives way to gentler pulses and a darker welcome on the same moving ribbons', async () => {
  const timing = jest.spyOn(Animated, 'timing');
  const formation = new Animated.Value(0), greeting = new Animated.Value(0);
  await mount(<CinemaSpectrumBackdrop formation={formation} greeting={greeting} />);
  expect(timing).toHaveBeenCalledTimes(3);
  expect(new Set(timing.mock.calls.map(([, c]) => c.duration)).size).toBe(3);
  expect(timing.mock.calls.every(([, c]) => c.useNativeDriver && c.isInteraction === false)).toBe(true);
  const id = 'spectrum-filaments-0', layer = 'spectrum-layer-filaments';
  const ribbon = node(id);
  const scaleY = () => numeric(style(id).transform.find((t: any) => t.scaleY !== undefined).scaleY);
  const opening = numeric(style(id).opacity);
  expect(scaleY()).toBeLessThan(1);
  await act(async () => formation.setValue(1050));
  expect(scaleY()).toBe(1);
  expect(numeric(style(id).opacity)).toBeGreaterThan(opening);
  const clock = timing.mock.calls[2][0] as Animated.Value;
  const pulseSwing = async () => {
    await act(async () => clock.setValue(0));
    const light = numeric(style(layer).opacity);
    const x = numeric(style(layer).transform[0].translateX);
    await act(async () => clock.setValue(0.5));
    expect(numeric(style(layer).transform[0].translateX)).not.toBeCloseTo(x);
    return Math.abs(numeric(style(layer).opacity) - light);
  };
  const launchSwing = await pulseSwing();
  await act(async () => tree.update(<CinemaSpectrumBackdrop greeting={greeting} />));
  const scrim = () => numeric(style('spectrum-house-lights').opacity);
  expect(scrim()).toBe(0);
  await act(async () => greeting.setValue(200));
  const midway = scrim();
  expect(midway).toBeGreaterThan(0);
  await act(async () => greeting.setValue(720));
  expect(scrim()).toBeGreaterThan(midway);
  expect(scrim()).toBeLessThan(0.5);
  expect(await pulseSwing()).toBeLessThan(launchSwing);
  expect(node(id)).toBe(ribbon);
  expect(Animated.loop).toHaveBeenCalledTimes(3);
  await act(async () => appState('background'));
  for (const loop of jest.mocked(Animated.loop).mock.results) expect(loop.value.stop).toHaveBeenCalledTimes(1);
});
