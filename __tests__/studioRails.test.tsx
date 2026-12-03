import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, PanResponder, Pressable, ScrollView, StyleSheet} from 'react-native';
import {HeroCarousel, WatchPeek, WatchTray, useWatchMotion, watchGesture} from '../src/components/StudioRails';

jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');

test('hero paging pauses during touch and while Home is covered', async () => {
  jest.useFakeTimers();
  const cards = ['Aster', 'Orbit'].map(title => ({key: title, title, tags: [], play: jest.fn()}));
  const Button = (props: React.ComponentProps<typeof Pressable> & {focusId?: string}) => <Pressable {...props} />;
  const render = (active: boolean) => <HeroCarousel active={active} cards={cards} Button={Button}
    focused={jest.fn()} restoreFocus={jest.fn()} />;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render(true)); });
    const current = () => tree.root.findAllByType(Button).find(b => b.props.focusId === 'featured_play')!.props.accessibilityLabel;
    const scroll = tree.root.findByType(ScrollView);
    await act(async () => scroll.props.onTouchStart!({} as any));
    await act(async () => { jest.advanceTimersByTime(7000); });
    expect(current()).toBe('Play Aster');
    await act(async () => scroll.props.onTouchEnd!({} as any));
    await act(async () => { jest.advanceTimersByTime(5500); });
    expect(current()).toBe('Play Orbit');
    await act(async () => tree.update(render(false)));
    await act(async () => { jest.advanceTimersByTime(7000); });
    expect(current()).toBe('Play Orbit');
  } finally {
    await act(async () => tree?.unmount());
    jest.useRealTimers();
  }
});

test('Watch Next captures deliberate vertical movement and shows video through the open tray', async () => {
  expect(watchGesture(-24, 3, 0, true)).toEqual({capture: true, commit: false});
  expect(watchGesture(-26, 80, 0, true).capture).toBe(false);
  expect(watchGesture(-26, 1, -0.4, true).commit).toBe(true);
  expect(watchGesture(36, 0, 0, false).commit).toBe(true);
  function Tray({preview}: {preview: boolean}) {
    return <WatchTray motion={useWatchMotion()} cards={[]} Button={Pressable} preview={preview}
      closing={false} close={jest.fn()} closed={jest.fn()} />;
  }
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<Tray preview />); });
    const sheet = tree.root.findByProps({testID: 'watch-tray'});
    expect(StyleSheet.flatten(sheet.props.style)).toMatchObject({backgroundColor: 'rgba(10,12,18,0.64)', borderTopWidth: 1});
    expect(tree.root.findAll(node => StyleSheet.flatten(node.props.style)?.backgroundColor === 'rgba(0,0,0,0.18)').length).toBeGreaterThan(0);
    expect(tree.root.findAllByProps({importantForAccessibility: 'no-hide-descendants'}).length).toBeGreaterThan(0);
    await act(async () => tree.update(<Tray preview={false} />));
    expect(tree.root.findAllByProps({importantForAccessibility: 'no-hide-descendants'})).toHaveLength(0);
  } finally { await act(async () => tree?.unmount()); }
});

test('the opening drag counts movement before responder grant and stops short drags', async () => {
  const spy = jest.spyOn(PanResponder, 'create');
  const open = jest.fn(), setPreview = jest.fn();
  const phase = new Animated.Value(0);
  const motion = {phase, height: 200, snap: jest.fn()};
  const move = jest.spyOn(phase, 'setValue');
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<WatchPeek cards={[]} motion={motion} open={open} setPreview={setPreview} />); });
    const config = spy.mock.calls[0][0];
    const event = {} as any;
    const drag = (dy: number) => ({dy, dx: 0, vy: 0, numberActiveTouches: 1}) as any;
    expect(config.onMoveShouldSetPanResponderCapture!(event, drag(-24))).toBe(true);
    config.onPanResponderGrant!(event, drag(0));
    expect(setPreview).toHaveBeenCalledWith(true);
    config.onPanResponderMove!(event, drag(-12));
    expect(move).toHaveBeenLastCalledWith(36 / 200);
    config.onPanResponderRelease!(event, drag(-12));
    expect(open).toHaveBeenCalledTimes(1);
    config.onPanResponderRelease!(event, drag(-2));
    expect(motion.snap).toHaveBeenCalledWith(false, expect.any(Function));
    tree.root.findByProps({testID: 'watch-handle'}).props.onPress();
    expect(open).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => tree?.unmount());
    spy.mockRestore();
  }
});
