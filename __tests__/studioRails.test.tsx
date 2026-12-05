import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, Image, Text, View, Platform, DeviceEventEmitter, PanResponder, Pressable, ScrollView, StyleSheet} from 'react-native';
import {HeroCarousel, heroPosition} from '../src/components/StudioRails';

import {useTitleArtwork} from '../src/components/tmdbArtwork';
jest.mock('../src/components/tmdbArtwork', () => ({useTitleArtwork: jest.fn()}));

import {WatchPeek, WatchTray, useWatchMotion, watchDragProgress, watchSnapOpen} from '../src/components/PlayerTray';

const trayProps = {episodes: [], open: true, visible: true, tab: 'watch' as const,
  selectTab: jest.fn(), choose: jest.fn(), openPeek: jest.fn(), setPreview: jest.fn()};

jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');

test('hero paging pauses during touch and while Home is covered', async () => {
  jest.useFakeTimers();
  const cards = ['Aster', 'Orbit'].map(title => ({key: title, title, details: jest.fn()}));
  const Button = (props: React.ComponentProps<typeof Pressable> & {focusId?: string}) => <Pressable {...props} />;
  const render = (active: boolean) => <HeroCarousel active={active} cards={cards} Button={Button}
    focused={jest.fn()} restoreFocus={jest.fn()} />;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render(true)); });
    const current = () => tree.root.findAllByType(Button).find(b => b.props.focusId === 'featured_details')!.props.accessibilityLabel;
    const scroll = tree.root.findByType(ScrollView);
    await act(async () => scroll.props.onTouchStart!({} as any));
    await act(async () => { jest.advanceTimersByTime(7000); });
    expect(current()).toBe('Details • Aster');
    await act(async () => scroll.props.onTouchEnd!({} as any));
    await act(async () => { jest.advanceTimersByTime(5500); });
    expect(current()).toBe('Details • Orbit');
    await act(async () => tree.update(render(false)));
    await act(async () => { jest.advanceTimersByTime(7000); });
    expect(current()).toBe('Details • Orbit');
  } finally {
    await act(async () => tree?.unmount());
    jest.useRealTimers();
  }
}, 20000);

test('edge clones settle at the matching real slide and the timer always moves forward through the seam', async () => {
  expect(heroPosition(0, 7)).toEqual({real: 6, canonical: 7});
  expect(heroPosition(8, 7)).toEqual({real: 0, canonical: 1});
  expect(heroPosition(3, 7)).toEqual({real: 2, canonical: 3});
  expect(heroPosition(0, 1)).toEqual({real: 0, canonical: 0});
  jest.useFakeTimers();
  const cards = Array.from({length: 7}, (_, i) => ({key: String(i), title: String(i + 1), details: jest.fn()}));
  const render = (items = cards) => <HeroCarousel active cards={items} Button={Pressable} focused={jest.fn()} restoreFocus={jest.fn()} />;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render()); });
    const scroll = tree.root.findByType(ScrollView);
    const go = scroll.instance.scrollTo as jest.Mock;
    const width = scroll.props.snapToInterval!;
    const end = async (slot: number) => act(async () => scroll.props.onMomentumScrollEnd!({nativeEvent: {contentOffset: {x: slot * width}}} as any));
    expect(scroll.props.contentOffset?.x).toBe(width);
    await end(0);
    expect(go).toHaveBeenLastCalledWith({x: 7 * width, animated: false});
    expect(tree.root.findByProps({focusId: 'featured_details'}).props.accessibilityLabel).toBe('Details • 7');
    await act(async () => { jest.advanceTimersByTime(5500); });
    expect(go).toHaveBeenLastCalledWith({x: 8 * width, animated: true});
    await end(8);
    expect(go).toHaveBeenLastCalledWith({x: width, animated: false});
    expect(tree.root.findByProps({focusId: 'featured_details'}).props.accessibilityLabel).toBe('Details • 1');
    await act(async () => tree.update(render(cards.slice(0, 1))));
    expect(scroll.props.scrollEnabled).toBe(false);
    expect(scroll.props.contentOffset?.x).toBe(0);
    const calls = go.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(11000); });
    expect(go).toHaveBeenCalledTimes(calls);
  } finally {
    await act(async () => tree?.unmount());
    jest.useRealTimers();
  }
});

test('Watch Next snaps by release velocity or midpoint and clamps both ends of a drag', () => {
  expect(watchDragProgress(0.2, -500, 200)).toBe(1);
  expect(watchDragProgress(0.2, 500, 200)).toBe(0);
  expect(watchDragProgress(0.8, 40, 200)).toBeCloseTo(0.6);
  expect(watchSnapOpen(0.18, -0.6)).toBe(true);
  expect(watchSnapOpen(0.82, 0.6)).toBe(false);
  expect(watchSnapOpen(0.49, 0)).toBe(false);
  expect(watchSnapOpen(0.51, 0)).toBe(true);
});

test('the open tray dismisses from its backdrop and downward swipe while horizontal card drags stay in the rail', async () => {
  const spy = jest.spyOn(PanResponder, 'create');
  const close = jest.fn(), closed = jest.fn();
  const drag = (dy: number, dx = 0, vy = 0) => ({dy, dx, vy, numberActiveTouches: 1}) as any;
  let phase!: Animated.Value;
  function Tray({preview}: {preview: boolean}) {
    const motion = useWatchMotion();
    phase = motion.phase;
    return <WatchTray {...trayProps} open={!preview} motion={motion} cards={[]} Button={Pressable} preview={preview}
      gutters={{paddingLeft: 48, paddingRight: 24, paddingBottom: 8}} viewport={{width: 840, height: 360}}
      closing={false} close={close} closed={closed} />;
  }
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<Tray preview />); });
    const sheet = tree.root.findByProps({testID: 'watch-tray'});
    expect(StyleSheet.flatten(sheet.props.style).borderTopWidth).toBeUndefined();
    expect(StyleSheet.flatten(sheet.props.style).backgroundColor).toBeUndefined();
    expect(StyleSheet.flatten(tree.root.findByProps({testID: 'watch-scrim'}).props.style).backgroundImage).toContain('linear-gradient');
    expect(tree.root.findAllByProps({importantForAccessibility: 'no-hide-descendants'}).length).toBeGreaterThan(0);
    await act(async () => tree.update(<Tray preview={false} />));
    expect(tree.root.findAllByProps({importantForAccessibility: 'no-hide-descendants'})).toHaveLength(0);
    tree.root.findByProps({testID: 'watch-backdrop'}).props.onPress();
    // The native animation mock has no UI thread to return the current spring position.
    jest.spyOn(phase, 'stopAnimation').mockImplementation(callback => callback?.(1));
    const config = spy.mock.calls[0][0], event = {} as any;
    expect(config.onMoveShouldSetPanResponderCapture!(event, drag(12, 32))).toBe(false);
    expect(config.onMoveShouldSetPanResponderCapture!(event, drag(12, 1))).toBe(true);
    config.onPanResponderGrant!(event, drag(0));
    config.onPanResponderRelease!(event, drag(14, 0, 0.7));
    expect(close).toHaveBeenCalledTimes(2);
  } finally { await act(async () => tree?.unmount()); spy.mockRestore(); }
});

test('opening drags follow the finger from a settling position and settle back on termination', async () => {
  const spy = jest.spyOn(PanResponder, 'create');
  const open = jest.fn(), setPreview = jest.fn();
  const phase = new Animated.Value(0.2);
  const motion = {phase, height: 200, snap: jest.fn()};
  const move = jest.spyOn(phase, 'setValue');
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<WatchPeek motion={motion} open={open} setPreview={setPreview} />); });
    const config = spy.mock.calls[0][0];
    const event = {} as any;
    const drag = (dy: number, vy = 0) => ({dy, dx: 0, vy, numberActiveTouches: 1}) as any;
    expect(config.onMoveShouldSetPanResponderCapture!(event, drag(-10))).toBe(true);
    config.onPanResponderGrant!(event, drag(0));
    expect(setPreview).toHaveBeenCalledWith(true);
    config.onPanResponderMove!(event, drag(-20));
    expect(move.mock.lastCall![0]).toBeCloseTo(0.35);
    config.onPanResponderRelease!(event, drag(-20, -0.6));
    expect(open).toHaveBeenCalledTimes(1);
    config.onPanResponderGrant!(event, drag(0));
    config.onPanResponderTerminate!(event, drag(-2));
    expect(motion.snap).toHaveBeenCalledWith(false, expect.any(Function));
    motion.snap.mock.calls[0][1]();
    expect(setPreview).toHaveBeenLastCalledWith(false);
  } finally { await act(async () => tree?.unmount()); spy.mockRestore(); }
});

test('external dismissal wins over a pending native drag read and consumes taps until the tray closes', async () => {
  const pan = jest.spyOn(PanResponder, 'create');
  const phase = new Animated.Value(1);
  let reply!: (value: number) => void;
  jest.spyOn(phase, 'stopAnimation').mockImplementation(callback => { if (callback) reply = callback; });
  const set = jest.spyOn(phase, 'setValue');
  const motion = {phase, height: 200, snap: jest.fn()};
  const close = jest.fn(), closed = jest.fn();
  const tray = (closing: boolean) => <WatchTray {...trayProps} cards={[]} motion={motion} preview={false}
    viewport={{width: 840, height: 360}} gutters={{paddingLeft: 24, paddingRight: 24, paddingBottom: 8}}
    closing={closing} close={close} closed={closed} Button={Pressable} />;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(tray(false)); });
    const config = pan.mock.calls[0][0], event = {} as any;
    const drag = {dx: 0, dy: 18, vy: 0.7, numberActiveTouches: 1} as any;
    expect(config.onMoveShouldSetPanResponderCapture!(event, drag)).toBe(true);
    config.onPanResponderGrant!(event, drag);
    await act(async () => tree.update(tray(true)));
    config.onPanResponderRelease!(event, drag);
    reply(0.9);
    expect(set).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(motion.snap).toHaveBeenLastCalledWith(false, closed);
    expect(tree.root.findByProps({testID: 'watch-backdrop'}).props.disabled).toBe(true);
    expect(tree.root.findByProps({focusId: 'watch_close'}).props.disabled).toBe(true);
    expect(tree.root.findByProps({importantForAccessibility: 'no-hide-descendants'}).props.pointerEvents).toBe('auto');
  } finally { await act(async () => tree?.unmount()); pan.mockRestore(); }
});

test('Hero keeps the title slot filled while loading a PNG, on failure, and when TMDB has no logo', async () => {
  const hook = jest.mocked(useTitleArtwork);
  const art = {heroBackdropIsTextless: true, heroBackdropUrl: 'clean-wide.jpg', detailBackdrops: [], posterUrl: 'poster.jpg',
    logoUrl: 'tamil.png', logoAspectRatio: 12};
  hook.mockReturnValue(art);
  const card = {key: 'film', artTarget: 'movie/42', title: 'Example', image: 'old-poster.jpg', details: jest.fn()};
  const render = () => <HeroCarousel cards={[card]} active={false} Button={Pressable} focused={jest.fn()} restoreFocus={jest.fn()} />;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render()); });
    const image = (uri: string) => tree.root.findAllByType(Image).find(node => (node.props.source as any).uri === uri);
    const title = () => tree.root.findAllByType(Text).find(node => node.props.children === 'Example');
    expect(image(art.heroBackdropUrl)).toBeDefined();
    expect(image('old-poster.jpg')).toBeUndefined();
    expect(title()).toBeDefined();
    const logo = image('tamil.png')!;
    expect(logo.props.resizeMode).toBe('contain');
    const width = tree.root.findByType(ScrollView).props.snapToInterval!;
    const style = StyleSheet.flatten(logo.props.style)!;
    expect(style.width).toBeLessThanOrEqual(width * 0.70);
    expect(style.height).toBeLessThanOrEqual(50);
    expect(Number(style.width) / Number(style.height)).toBeCloseTo(12);
    const vignette = () => tree.root.findAllByType(View).filter(node =>
      String(StyleSheet.flatten(node.props.style)?.backgroundImage).includes('linear-gradient'));
    expect(vignette().length).toBeGreaterThan(0);
    await act(async () => logo.props.onLoad!({} as any));
    expect(title()).toBeUndefined();
    await act(async () => logo.props.onError!({} as any));
    expect(title()).toBeDefined();
    hook.mockReturnValue({...art, logoUrl: null});
    await act(async () => tree.update(render()));
    expect(image('tamil.png')).toBeUndefined();
    expect(title()).toBeDefined();
    hook.mockReturnValue({...art, heroBackdropIsTextless: false});
    await act(async () => tree.update(render()));
    expect(image(art.heroBackdropUrl)).toBeDefined();
    expect(image('tamil.png')).toBeUndefined();
    expect(title()).toBeUndefined();
    expect(vignette()).toHaveLength(0);
    hook.mockReturnValue(undefined);
    await act(async () => tree.update(render()));
    expect(image('old-poster.jpg')).toBeDefined();
    expect(title()).toBeUndefined();
    expect(vignette()).toHaveLength(0);
  } finally { await act(async () => tree?.unmount()); hook.mockReset(); }
});

test('Hero keeps quality at the right and centers the active page dots below the metadata', async () => {
  const cards = [
    {key: 'scene', title: 'Scene', certification: 'U/A 13+', year: '2026', genres: ['Action', 'Fantasy'],
      resolution: '2160p', rating: 8.06, details: jest.fn()},
    {key: 'haiku', title: 'Haiku', year: '2025', resolution: '1080p', details: jest.fn()},
    {key: 'other', title: 'Other', certification: 'TV-14', genres: ['Sci-Fi'], rating: 0, details: jest.fn()},
    {key: 'bare', title: 'Bare', details: jest.fn()},
  ];
  const Button = (props: React.ComponentProps<typeof Pressable>) => <Pressable {...props} />;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<HeroCarousel cards={cards} active={false} Button={Button}
      focused={jest.fn()} restoreFocus={jest.fn()} />); });
    const action = tree.root.findByType(Button);
    const pager = action.findByType(ScrollView);
    const row = tree.root.findByProps({testID: 'hero-metadata'});
    const labels = () => row.findAllByType(Text).map(n => n.props.children);
    const chip = (label: string) => row.findAllByType(Text).find(n => n.props.children === label)!;
    const dots = (page: number) => tree.root.findByProps({accessibilityLabel: `Featured title ${page} of 4`});
    expect(action.findAllByType(Text)).toHaveLength(0);
    expect(tree.root.findAllByType(Button)).toHaveLength(1);
    expect(labels()).toEqual(['U/A 13+', '★ 8.1', '2026 • Action • Fantasy', '4K']);
    expect(chip('2026 • Action • Fantasy').props).toMatchObject({numberOfLines: 1, ellipsizeMode: 'tail'});
    expect(StyleSheet.flatten(row.props.style)).toMatchObject({flexDirection: 'row', justifyContent: 'space-between'});
    const left = row.props.children[0];
    expect(StyleSheet.flatten(left.props.style)).toMatchObject({flex: 1, marginRight: 10});
    expect(StyleSheet.flatten(row.props.children[1].props.style)).toMatchObject({flexShrink: 0});
    const warm = StyleSheet.flatten(chip('4K').props.style)?.color;
    expect(row.findAllByProps({accessibilityLabel: 'Featured title 1 of 4'})).toHaveLength(0);
    expect(StyleSheet.flatten(dots(1).props.style)).toMatchObject({flexDirection: 'row', justifyContent: 'center'});
    const section = tree.toJSON() as Renderer.ReactTestRendererJSON;
    const rows = section.children as Renderer.ReactTestRendererJSON[];
    expect(rows.map(node => node.props.testID || node.props.accessibilityLabel))
      .toEqual(['Details • Scene', 'hero-metadata', 'Featured title 1 of 4']);
    const width = pager.props.snapToInterval!;
    for (const [i, meta] of [['2025', '1080p'], ['TV-14', 'Sci-Fi'], []].entries()) {
      await act(async () => pager.props.onMomentumScrollEnd!({nativeEvent: {contentOffset: {x: (i + 2) * width}}} as any));
      expect(labels()).toEqual(meta);
      expect(dots(i + 2).props.children.map((dot: React.ReactElement<{active: boolean}>) => dot.props.active))
        .toEqual(cards.map((_, n) => n === i + 1));
      expect(action.props.accessibilityLabel).toBe('Details • ' + cards[i + 1].title);
      if (i === 0) expect(StyleSheet.flatten(chip('1080p').props.style)?.color).not.toBe(warm);
    }
    // With no fields, only the structural left group remains. Neither chip leaves an empty box.
    expect(row.findAllByType(Text)).toHaveLength(0);
    expect(React.Children.toArray(row.props.children)).toHaveLength(1);
    expect(React.Children.toArray(row.props.children[0].props.children)).toHaveLength(0);
    expect(cards.every(card => !card.details.mock.calls.length)).toBe(true);
    await act(async () => action.props.onPress!({} as any));
    expect(cards[3].details).toHaveBeenCalledTimes(1);
    const taps = pager.findAll(n => n.props.focusable === false && n.props.onPress === cards[1].details);
    await act(async () => taps[0].props.onPress());
    expect(cards[1].details).toHaveBeenCalledTimes(1);
  } finally { await act(async () => tree?.unmount()); }
});

test('Fire TV keeps the same Details target while Right changes the title opened by Select', async () => {
  const tv = jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
  jest.useFakeTimers();
  let tree!: Renderer.ReactTestRenderer;
  const cards = ['First', 'Second'].map(title => ({key: title, title, details: jest.fn()}));
  try {
    await act(async () => { tree = Renderer.create(<HeroCarousel cards={cards} active Button={Pressable}
      focused={jest.fn()} restoreFocus={jest.fn()} />); });
    const button = tree.root.findByProps({focusId: 'featured_details'});
    await act(async () => button.props.onFocus());
    await act(async () => DeviceEventEmitter.emit('onTVRemoteKey', {keyCode: 22}));
    expect(tree.root.findByProps({focusId: 'featured_details'})).toBe(button);
    expect(button.props.accessibilityLabel).toBe('Details • Second');
    await act(async () => button.props.onPress());
    expect(cards[0].details).not.toHaveBeenCalled();
    expect(cards[1].details).toHaveBeenCalledTimes(1);
  } finally { await act(async () => tree?.unmount()); tv.mockRestore(); jest.useRealTimers(); }
});
