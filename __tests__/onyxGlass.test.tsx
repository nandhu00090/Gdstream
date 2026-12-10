import React from 'react';
import Renderer from 'react-test-renderer';
import {AccessibilityInfo, Animated, DeviceEventEmitter, Modal, Platform, StyleSheet, Text, View} from 'react-native';
import {OnyxHeartButton} from '../src/components/OnyxHeartButton';
import {LiquidBottomBar} from '../src/components/LiquidBottomBar';
import {onyxHaptics} from '../src/utils/onyxHaptics';
import {GlassPressable} from '../src/components/OnyxGlass';

jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');

const Button = ({Component, children, ...props}: any) => <Component {...props}>{children}</Component>;
let tree: Renderer.ReactTestRenderer;
beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
afterEach(async () => {
  await Renderer.act(async () => tree?.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});
const tap = (fn: () => void) => Renderer.act(async () => { fn(); });

test.each([false, true])('the heart toggles once, offers four reactions, and preserves a saved item (reduce motion %s)', async reduced => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(reduced);
  const impact = jest.spyOn(onyxHaptics, 'impact');
  const tick = jest.spyOn(onyxHaptics, 'tick');
  const confirm = jest.spyOn(onyxHaptics, 'confirm');
  const toggle = jest.fn();
  function Details() {
    const [saved, setSaved] = React.useState(false);
    return <OnyxHeartButton buttonId="detail_fav_btn" Button={Button} saved={saved}
      onToggle={() => { toggle(); setSaved(value => !value); }}/>;
  }
  await Renderer.act(async () => { tree = Renderer.create(<Details/>); });
  const heart = () => tree.root.findByType(GlassPressable);
  const holder = tree.root.findAllByType(View).find(n => n.props.collapsable === false)!;
  holder.instance.measureInWindow.mockImplementation((cb: Function) => cb(180, 360, 84, 56));
  await tap(heart().props.onPress);
  expect(heart().props.accessibilityState.selected).toBe(true);
  await tap(heart().props.onPress);
  expect(heart().props.accessibilityState.selected).toBe(false);
  async function open() { await tap(heart().props.onLongPress); return tree.root.findByType(Modal); }
  const fan = await open();
  expect(impact).toHaveBeenCalledTimes(1);
  await tap(fan.findByProps({accessibilityLabel: 'Fire'}).props.onFocus);
  expect(tick).toHaveBeenCalledTimes(1);
  expect(fan.findAllByType(Text).map(p => p.props.children))
    .toEqual(['Loved', 'Fire', 'Masterpiece', 'Saved']);
  await tap(fan.findByProps({testID: 'reaction-backdrop'}).props.onPress);
  expect(toggle).toHaveBeenCalledTimes(2);
  for (const label of ['Masterpiece', 'Fire']) {
    const menu = await open();
    await tap(menu.findByProps({accessibilityLabel: label}).props.onPress);
    await tap(() => jest.advanceTimersByTime(600));
    expect(tree.root.findAllByType(Modal)).toHaveLength(0);
    expect(heart().props.accessibilityState.selected).toBe(true);
    expect(toggle).toHaveBeenCalledTimes(3);
    expect(confirm).toHaveBeenCalledTimes(2);
  }
}, 20000);

test('the anchored bar names all four tabs but labels only the active one, and clears the inset', async () => {
  const spring = jest.spyOn(Animated, 'spring');
  const impact = jest.spyOn(onyxHaptics, 'impact');
  const tick = jest.spyOn(onyxHaptics, 'tick');
  const openFilters = jest.fn();
  function Home() {
    const [category, select] = React.useState('all');
    return <LiquidBottomBar Button={Button} insets={{bottom: 22, left: 0, right: 18}} filtered
      openFilters={openFilters} category={category} select={select}/>;
  }
  await Renderer.act(async () => { tree = Renderer.create(<Home/>); });
  const get = (id: string) => tree.root.findByProps({testID: id});
  const style = (id: string) => StyleSheet.flatten(get(id).props.style);
  const press = (id: string) => tap(tree.root.findByProps({focusId: 'dock_' + id}).props.onPress);
  const measure = (width: number) => tap(() => get('dock-tabs').props.onLayout({nativeEvent: {layout: {width}}}));
  expect(style('home-navigation')).toMatchObject({bottom: 0, left: 0, right: 0});
  expect(style('liquid-bottom-bar')).toMatchObject({paddingBottom: 22, paddingRight: 18});
  expect(style('dock-orb-row')).toMatchObject({paddingRight: 34, marginBottom: 12});
  expect(get('dock-scrim').props.pointerEvents).toBe('none');
  expect(style('dock-scrim')).toMatchObject({left: 0, right: 0, bottom: 0});
  expect(get('dock-orb-row').findByProps({focusId: 'dock_filter'})).toBeTruthy();
  expect(get('filter-active-dot')).toBeTruthy();
  expect(tree.root.findAllByProps({testID: 'dock-spotlight'})).toHaveLength(0);
  await measure(320);
  await press('all');
  expect(impact).not.toHaveBeenCalled();
  const ids = ['all', 'movies', 'series', 'watchlist'];
  const labels = ['Home', 'Movies', 'Series', 'My List'];
  for (const [i, id] of ids.entries()) {
    await press(id);
    expect(get('liquid-bottom-bar').findAllByType(Text).map(n => n.props.children)).toEqual([labels[i]]);
    const buttons = get('liquid-bottom-bar').findAllByType(Button);
    expect(buttons.map(n => n.props.accessibilityLabel)).toEqual(labels);
    expect(buttons.filter(n => n.props.accessibilityState.selected).map(n => n.props.focusId)).toEqual(['dock_' + id]);
    expect(style('dock-spotlight').transform[0].translateX.__getValue()).toBe(i * 80);
  }
  await measure(600);
  expect(style('dock-spotlight').transform[0].translateX.__getValue()).toBe(470);
  expect(spring).not.toHaveBeenCalled();
  expect(impact).toHaveBeenCalledTimes(3);
  await press('filter');
  expect(openFilters).toHaveBeenCalledTimes(1);
  expect(tick).toHaveBeenCalledTimes(1);
});

test('the spotlight glides to a new tab on the native driver and realigns immediately after rotation', async () => {
  let setMotion!: (reduced: boolean) => void;
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockImplementationOnce(() => new Promise(resolve => { setMotion = resolve; }));
  const spring = jest.spyOn(Animated, 'spring');
  const props = {Button, insets: {bottom: 0, left: 0, right: 0}, filtered: false, select: jest.fn(), openFilters: jest.fn()};
  await Renderer.act(async () => { tree = Renderer.create(<LiquidBottomBar {...props} category="all"/>); });
  const layout = (width: number) => tap(() => tree.root.findByProps({testID: 'dock-tabs'}).props.onLayout({nativeEvent: {layout: {width}}}));
  await layout(320);
  expect(spring).not.toHaveBeenCalled();
  await tap(() => setMotion(false));
  expect(spring).not.toHaveBeenCalled();
  const measured = tree.root.findByProps({testID: 'dock-spotlight'});
  await layout(0);
  expect(tree.root.findByProps({testID: 'dock-spotlight'})).toBe(measured);
  await layout(320);
  expect(spring).not.toHaveBeenCalled();
  await tap(() => tree.update(<LiquidBottomBar {...props} category="series"/>));
  expect(spring).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({toValue: 160, useNativeDriver: true}));
  spring.mockClear();
  await layout(600);
  const spotlight = StyleSheet.flatten(tree.root.findByProps({testID: 'dock-spotlight'}).props.style);
  expect(spotlight.transform[0].translateX.__getValue()).toBe(320);
  expect(spring).not.toHaveBeenCalled();
});

test('holding Fire TV Select while the heart has focus opens reactions without toggling membership', async () => {
  const tv = jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
  const onToggle = jest.fn();
  try {
    await Renderer.act(async () => {
      tree = Renderer.create(<OnyxHeartButton buttonId="fav" Button={Button} saved={false} onToggle={onToggle}/>);
    });
    const heart = () => tree.root.findByType(GlassPressable);
    tree.root.findAllByType(View).find(n => n.props.collapsable === false)!.instance.measureInWindow
      .mockImplementation((cb: Function) => cb(180, 360, 84, 56));
    await tap(heart().props.onFocus);
    const key = (eventKeyAction: number) => DeviceEventEmitter.emit('onHWKeyEvent', {eventType: 'select', eventKeyAction});
    await tap(() => { key(0); jest.advanceTimersByTime(200); key(1); jest.advanceTimersByTime(500); });
    expect(tree.root.findAllByType(Modal)).toHaveLength(0);
    await tap(() => { key(0); jest.advanceTimersByTime(510); key(1); });
    await tap(heart().props.onPress);
    expect(onToggle).not.toHaveBeenCalled();
    await tap(tree.root.findByType(Modal).findByProps({accessibilityLabel: 'Loved'}).props.onPress);
    expect(onToggle).toHaveBeenCalledTimes(1);
  } finally { tv.mockRestore(); }
});
