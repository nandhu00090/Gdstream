import React from 'react';
import Renderer from 'react-test-renderer';
import {AccessibilityInfo, Animated, DeviceEventEmitter, Modal, Platform, StyleSheet, Text, View} from 'react-native';
import {OnyxHeartButton} from '../src/components/OnyxHeartButton';
import {LiquidBottomBar} from '../src/components/LiquidBottomBar';
import {onyxFoley} from '../src/utils/onyxFoley';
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
  const pop = jest.spyOn(onyxFoley, 'playPop');
  const click = jest.spyOn(onyxFoley, 'playClick');
  const chime = jest.spyOn(onyxFoley, 'playChime');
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
  expect(pop).toHaveBeenCalledWith(540);
  await tap(fan.findByProps({accessibilityLabel: 'Fire'}).props.onFocus);
  expect(click).toHaveBeenCalledWith(1360);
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
    expect(chime.mock.calls).toEqual([[698.46], [698.46]]);
  }
}, 20000);

test('a reduced-motion dock places its lens at the measured tab without a spring', async () => {
  const spring = jest.spyOn(Animated, 'spring');
  const pop = jest.spyOn(onyxFoley, 'playPop');
  const select = jest.fn();
  const dock = (category: string) => <LiquidBottomBar Button={Button} inset={22} filtered={false} openFilters={jest.fn()} category={category} select={select}/>;
  await Renderer.act(async () => { tree = Renderer.create(dock('all')); });
  const slots = tree.root.findAllByType(View).filter(n => n.props.onLayout);
  expect(slots).toHaveLength(4);
  await tap(() => slots.forEach((node, i) => node.props.onLayout({nativeEvent: {layout: {x: i * 80, width: 80}}})));
  await tap(() => tree.update(dock('series')));
  const lens = StyleSheet.flatten(tree.root.findByProps({testID: 'dock-lens'}).props.style);
  expect(lens.width).toBe(76);
  expect(lens.transform[0].translateX.__getValue()).toBe(162);
  const series = tree.root.findByProps({focusId: 'dock_series'});
  expect(series.props.accessibilityState.selected).toBe(true);
  expect(spring).not.toHaveBeenCalled();
  await tap(series.props.onPress);
  expect(select).not.toHaveBeenCalled();
  await tap(tree.root.findByProps({focusId: 'dock_movies'}).props.onPress);
  expect(select).toHaveBeenCalledWith('movies');
  expect(pop.mock.calls).toEqual([[570]]);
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
