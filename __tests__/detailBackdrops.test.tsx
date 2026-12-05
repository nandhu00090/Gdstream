import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, Image, Pressable, ScrollView} from 'react-native';
import {DetailBackdrops} from '../src/components/DetailBackdrops';

const NextButton = (props: React.ComponentProps<typeof Pressable>) => <Pressable {...props} />;

test('Details preloads the incoming still, waits for load, dissolves on timer or tap and pauses offscreen and on blur', async () => {
  jest.useFakeTimers();
  const scroll = new Animated.Value(0);
  const running = new Set<ReturnType<typeof setTimeout>>();
  const timing = jest.spyOn(Animated, 'timing').mockImplementation((_value, config) => {
    let timer: ReturnType<typeof setTimeout>;
    return {start: done => {
      timer = setTimeout(() => { running.delete(timer); done?.({finished: true}); }, config.duration);
      running.add(timer);
    }, stop: () => { clearTimeout(timer); running.delete(timer); }, reset: jest.fn()} as Animated.CompositeAnimation;
  });
  const stills = ['scene-1', 'scene-2', 'scene-3'];
  const render = (active = true, images = stills) => <DetailBackdrops stills={images} active={active}
    scrollY={scroll} height={225} Button={NextButton} />;
  let tree!: Renderer.ReactTestRenderer;
  const images = () => tree.root.findAllByType(Image);
  const urls = () => images().map(node => (node.props.source as {uri: string}).uri);
  const tick = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
  const load = (index: number) => act(async () => images()[index].props.onLoad!({} as any));
  const tap = () => act(async () => tree.root.findByType(NextButton).props.onPress!({} as any));
  const transitionCount = () => timing.mock.calls.filter(([, config]) => config.duration === 900).length;
  try {
    await act(async () => { tree = Renderer.create(render()); });
    expect(tree.root.findAllByType(ScrollView)).toHaveLength(0);
    expect(urls()).toEqual(stills.slice(0, 2));
    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({toValue: 1.05, useNativeDriver: true}));
    await tick(5000);
    expect(transitionCount()).toBe(0);
    await load(1);
    expect(transitionCount()).toBe(1);
    await tick(900);
    expect(urls()).toEqual(stills.slice(1));
    await load(1);
    await tap();
    expect(transitionCount()).toBe(2);
    await tick(900);
    expect(urls()).toEqual(['scene-3', 'scene-1']);
    await act(async () => scroll.setValue(226));
    expect(urls()).toEqual(['scene-3']);
    await tick(10000);
    expect(transitionCount()).toBe(2);
    await act(async () => scroll.setValue(0));
    await load(1);
    await tap();
    await act(async () => tree.update(render(false)));
    await tick(9000);
    expect(urls()).toEqual(['scene-3']);
    expect(tree.root.findAllByType(NextButton)).toHaveLength(0);
    await act(async () => tree.update(render()));
    await load(1);
    await tick(5000);
    await tick(900);
    expect(urls()[0]).toBe('scene-1');
    await act(async () => tree.update(render(true, [stills[0]])));
    expect(urls()).toEqual(['scene-1']);
    expect(tree.root.findAllByType(NextButton)).toHaveLength(0);
    const count = timing.mock.calls.length;
    await tick(12000);
    expect(timing).toHaveBeenCalledTimes(count);
    await act(async () => tree.update(render()));
    await load(1);
    await tap();
    expect(running.size).toBeGreaterThan(0);
    await act(async () => tree.unmount());
    expect(running.size).toBe(0);
    const stopped = timing.mock.calls.length;
    await tick(12000);
    expect(timing).toHaveBeenCalledTimes(stopped);
  } finally {
    await act(async () => tree?.unmount());
    timing.mockRestore();
    jest.useRealTimers();
  }
}, 20000);

test('a failed upcoming still leaves the displayed scene mounted, and one replacement loads before promotion', async () => {
  const scroll = new Animated.Value(0);
  const render = (stills: string[]) => <DetailBackdrops stills={stills} fallback="old" active
    scrollY={scroll} height={225} Button={NextButton} />;
  let tree!: Renderer.ReactTestRenderer;
  const images = () => tree.root.findAllByType(Image);
  try {
    await act(async () => { tree = Renderer.create(render([])); });
    await act(async () => tree.update(render(['broken', 'fresh'])));
    expect(images()[0].props.source).toEqual({uri: 'old'});
    await act(async () => images()[1].props.onError!({} as any));
    expect(images().map(node => node.props.source)).toEqual([{uri: 'old'}, {uri: 'fresh'}]);
    await act(async () => images()[1].props.onLoad!({} as any));
    expect(images().map(node => node.props.source)).toEqual([{uri: 'fresh'}]);
  } finally { await act(async () => tree?.unmount()); }
});

test('two decoded stills can dissolve back to the first without a second native load event', async () => {
  jest.useFakeTimers();
  const timing = jest.spyOn(Animated, 'timing').mockImplementation((_value, config) => ({
    start: done => { if (config.duration === 900) done?.({finished: true}); }, stop: jest.fn(), reset: jest.fn(),
  }) as Animated.CompositeAnimation);
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<DetailBackdrops stills={['a', 'b']} active
      scrollY={new Animated.Value(0)} height={230} Button={NextButton} />); });
    const images = () => tree.root.findAllByType(Image);
    await act(async () => images().forEach(node => node.props.onLoad!({} as any)));
    for (const expected of ['b', 'a', 'b']) {
      await act(async () => tree.root.findByType(NextButton).props.onPress!({} as any));
      expect(images()[0].props.source).toEqual({uri: expected});
    }
  } finally {
    await act(async () => tree?.unmount());
    timing.mockRestore();
    jest.useRealTimers();
  }
});
