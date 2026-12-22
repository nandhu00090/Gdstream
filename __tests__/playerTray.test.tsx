import {TMDB_IMAGES} from '../tmdbEndpoints';
import React, {useState} from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, FlatList, Image, Pressable, StyleSheet, Text, View, NativeModules} from 'react-native';
import {useWatchMotion} from '../src/player/verticalSwipes';
import {WatchTray, type PlayerTrayTab, type TrayCard} from '../src/components/PlayerTray';
import {useTitleArtwork, type TitleArtwork} from '../src/components/tmdbArtwork';
import {episodeTrayTags, watchTrayTags} from '../src/components/playerControls';
import {MicroPill} from '../src/components/CatalogArt';
jest.mock('../src/components/tmdbArtwork', () => ({useTitleArtwork: jest.fn()}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async () => JSON.stringify([{url: 'baked.jpg', hasBakedTitle: true}]),
}));
jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');

const episodes: TrayCard[] = [1, 2].flatMap(season => Array.from({length: 12}, (_, index) => {
  const current = season === 2 && index === 9;
  return {key: season + '-' + index, title: 'Episode ' + (index + 1), season, episode: index + 1,
    tags: episodeTrayTags(season, index + 1, '2023-10-12', 52), quality: '1080p', image: 'still-' + index, fallbackImage: 'series-backdrop', current,
    badge: current ? 'Now Playing' : undefined, progress: current ? 42 : 0, synopsis: 'Two old friends take a trip.'};
}));
const recommendation = {key: 'movie', title: 'Blue Hour', tags: watchTrayTags(['Drama', 'Family'], '2026'), quality: '4K', artTarget: 'blue-hour', image: 'fallback.jpg'};
const choose = jest.fn();
const close = jest.fn();
const noop = () => {};
function Tray({open, playing = false, width = 844, height = 390, series = episodes, deferCards = false}: {deferCards?: boolean; open: boolean; playing?: boolean; width?: number; height?: number; series?: TrayCard[]}) {
  const motion = useWatchMotion();
  const [tab, setTab] = useState<PlayerTrayTab>('watch');
  return <WatchTray deferCards={deferCards} motion={motion} playing={playing} Button={Pressable} tab={tab} selectTab={setTab} choose={choose}
    episodes={series} cards={[recommendation]} open={open} preview={false} visible openPeek={noop}
    viewport={{width, height}} gutters={{paddingLeft: 44, paddingRight: 24, paddingBottom: 8}}
    closing={false} close={close} closed={noop} />;
}

test('rotation defers thumbnail work until after the new frame and keeps the peek interactive', async () => {
  jest.useFakeTimers();
  let tree!: Renderer.ReactTestRenderer;
  const thumbnails = () => tree.root.findAll(node => node.type === View && node.props.testID === 'tray-thumbnail');
  try {
    await act(async () => { tree = Renderer.create(<Tray open={false} deferCards />); });
    const list = tree.root.findByProps({testID: 'tray-card-list'});
    expect(tree.root.findByProps({testID: 'tray-peek-button'})).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(80); });
    expect(thumbnails()).toHaveLength(0);
    await act(async () => tree.update(<Tray open={false} />));
    expect(thumbnails()).toHaveLength(0);
    await act(async () => { jest.advanceTimersByTime(32); });
    expect(thumbnails()).toHaveLength(1);
    expect(tree.root.findByProps({testID: 'tray-card-list'})).toBe(list);
    await act(async () => tree.update(<Tray key="new" open deferCards />));
    expect(thumbnails()).toHaveLength(1);
  } finally {
    await act(async () => tree?.unmount());
    jest.useRealTimers();
  }
});

test('the peek rises with the rail, and Episodes opens on the playing season and card', async () => {
  jest.useFakeTimers();
  let tree!: Renderer.ReactTestRenderer;
  const timing = jest.spyOn(Animated, 'timing');
  const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
  const press = async (id: string) => act(async () => tree.root.findByProps({focusId: id}).props.onPress());
  const list = () => tree.root.findByProps({testID: 'tray-card-list'});
  const thumbnail = (id: string) => tree.root.findByProps({focusId: id}).findByProps({testID: 'tray-thumbnail'});
  try {
    await act(async () => { tree = Renderer.create(<Tray open={false} />); });
    const peekList = list();
    const previewCard = thumbnail('watch_card_0');
    const geometry = StyleSheet.flatten(previewCard.props.style);
    expect(geometry).toMatchObject({aspectRatio: 16/9, borderRadius: 9});
    const {offset: stride} = peekList.props.getItemLayout(null, 1);
    const width = StyleSheet.flatten(tree.root.findByProps({focusId: 'watch_card_0'}).props.style).width;
    expect(stride).toBe(width + 12);
    expect((844 - 44 - 24) / stride).toBeGreaterThan(3);
    expect((844 - 44 - 24) / stride).toBeLessThan(4);
    expect(peekList.props.scrollEnabled).toBe(false);
    await act(async () => tree.update(<Tray open />));
    expect(list()).toBe(peekList);
    expect(thumbnail('watch_card_0')).toBe(previewCard);
    expect(list().props.scrollEnabled).toBe(true);
    await press('tray_tab_episodes');
    expect(list().props.initialScrollIndex).toBe(9);
    expect(scroll).toHaveBeenCalledWith({offset: 9 * stride, animated: false});
    expect(list().props.data[9]).toMatchObject({key: '2-9', current: true, progress: 42});
    expect(tree.root.findByProps({focusId: 'tray_season_2'}).props.accessibilityState.selected).toBe(true);
    await press('tray_season_1');
    expect(list().props.data.map((card: TrayCard) => card.season)).toEqual(Array(12).fill(1));
    const episode = tree.root.findByProps({focusId: 'episode_card_0'});
    expect(episode.props.activeScale).toBe(0.96);
    expect(StyleSheet.flatten(episode.props.style).width).toBe(width);
    expect(StyleSheet.flatten(thumbnail('episode_card_0').props.style)).toMatchObject(geometry);
    expect(StyleSheet.flatten(list().props.contentContainerStyle)).toMatchObject({paddingLeft: 44, paddingRight: 24, gap: 12});
    expect(episode.findAllByType(Text).find(text => text.props.children === episodes[0].synopsis)?.props.numberOfLines).toBe(3);
    const image = thumbnail('episode_card_0').findByType(Image);
    await act(async () => image.props.onError!({} as any));
    expect(image.props.source).toEqual({uri: 'series-backdrop'});
    await press('episode_card_0');
    expect(choose).toHaveBeenCalledWith(episodes[0]);
    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({duration: 200, useNativeDriver: true}));
    await press('tray_tab_watch');
    expect(list().props.data).toEqual([recommendation]);
    await press('tray_tab_episodes');
    expect(tree.root.findByProps({focusId: 'tray_season_2'}).props.accessibilityState.selected).toBe(true);
    expect(list().props.initialScrollIndex).toBe(9);
    await act(async () => tree.update(<Tray open width={240} height={135} />));
    const tabWidth = StyleSheet.flatten(tree.root.findByProps({focusId: 'tray_tab_watch'}).props.style).width;
    const closeWidth = StyleSheet.flatten(tree.root.findByProps({focusId: 'watch_close'}).props.style).width;
    expect(tabWidth * 2 + closeWidth + 44 + 24).toBeLessThanOrEqual(240);
    expect(tree.root.findByProps({testID: 'tray-vertical-scroll'}).props.scrollEnabled).toBe(true);
    await press('watch_close');
    expect(close).toHaveBeenCalled();
  } finally { await act(async () => tree?.unmount()); timing.mockRestore(); scroll.mockRestore(); jest.useRealTimers(); }
}, 20000);

test('Episodes shows Breaking Brad with separate corner badges, one metadata line and a three-line synopsis', async () => {
  const episode = {...episodes[0], title: 'Breaking Brad', badge: 'Now Playing', current: true, progress: 41,
    tags: episodeTrayTags(2, 2, '2023-10-12', 52), season: 2, episode: 2};
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<Tray open series={[episode]} />); });
    await act(async () => tree.root.findByProps({focusId: 'tray_tab_episodes'}).props.onPress());
    const card = tree.root.findByProps({focusId: 'episode_card_0'});
    const texts = card.findAllByType(Text);
    expect(texts.map(row => row.props.children)).toEqual(['Now Playing', '1080p', 'Breaking Brad', 'S2 E02 • 12 Oct 2023 • 52m', episode.synopsis]);
    expect(texts.slice(2).map(row => [row.props.numberOfLines, row.props.ellipsizeMode])).toEqual([[1, 'tail'], [1, 'tail'], [3, 'tail']]);
    const thumbnail = card.findByProps({testID: 'tray-thumbnail'});
    const pill = thumbnail.findByType(MicroPill);
    expect(StyleSheet.flatten(pill.parent!.props.style)).toMatchObject({marginLeft: 'auto'});
    expect(StyleSheet.flatten(pill.findByType(Text).props.style).color).toBe('#E0E2EB');
    expect(thumbnail.findByProps({name: 'play-arrow'})).toBeTruthy();
    expect(thumbnail.findAllByType(View).some(view => StyleSheet.flatten(view.props.style)?.width === '41%')).toBe(true);
  } finally { await act(async () => tree?.unmount()); }
});

test('Watch Next chooses a titled landscape first and only overlays a logo on its eligible textless image', async () => {
  const art: TitleArtwork = {watchBackdropUrl: 'titled.jpg', heroBackdropIsTextless: true, heroBackdropUrl: 'frame.jpg',
    detailBackdrops: ['frame.jpg'], logoUrl: 'title.png', logoAspectRatio: 3, posterUrl: 'poster.jpg', unverifiedTextlessBackdrop: false};
  const hook = jest.mocked(useTitleArtwork);
  const scan = jest.fn();
  NativeModules.HeroTextDetector = {detectTextInImage: scan};
  let tree!: Renderer.ReactTestRenderer;
  const render = () => <Tray open />;
  const card = () => tree.root.findByProps({focusId: 'watch_card_0'});
  const images = () => card().findAllByType(Image).map(node => (node.props.source as {uri?: string}).uri);
  const update = async (patch: Partial<TitleArtwork>) => {
    hook.mockReturnValue({...art, ...patch});
    await act(async () => tree.update(render()));
  };
  try {
    hook.mockReturnValue(art);
    await act(async () => { tree = Renderer.create(render()); });
    expect(images()).toEqual(['titled.jpg']);
    expect(card().findAllByType(Text).map(t => t.props.children)).toEqual(['4K', 'Blue Hour', 'Drama • Family']);
    expect(StyleSheet.flatten(card().findByType(MicroPill).findByType(Text).props.style).color).toBe('#F6D69C');
    await update({watchBackdropUrl: null});
    expect(images()).toEqual(['frame.jpg', 'title.png']);
    expect(card().findAllByType(Image)[1].props.resizeMode).toBe('contain');
    await update({watchBackdropUrl: null, heroBackdropUrl: 'baked.jpg'});
    expect(images()).toEqual(['baked.jpg']);
    await update({watchBackdropUrl: null, unverifiedTextlessBackdrop: true});
    expect(images()).toEqual(['frame.jpg']);
    await update({watchBackdropUrl: null, heroBackdropIsTextless: false});
    expect(images()).toEqual(['frame.jpg']);
    await update({watchBackdropUrl: null});
    await act(async () => card().findAllByType(Image)[0].props.onError!({} as any));
    expect(images()).toEqual(['fallback.jpg']);
    const cdn = 'https://image.tmdb.org/t/p/';
    await update({watchBackdropUrl: cdn + 'w780/same.jpg', heroBackdropUrl: TMDB_IMAGES + '/w1280/same.jpg'});
    expect(images()).toEqual([TMDB_IMAGES + '/w500/same.jpg']);
    await act(async () => card().findAllByType(Image)[0].props.onError!({} as any));
    expect(images()).toEqual(['fallback.jpg']);
    expect(scan).not.toHaveBeenCalled();
  } finally { await act(async () => tree?.unmount()); hook.mockReset(); delete NativeModules.HeroTextDetector; }
});

test('only the visible playing episode runs a native three-bar equalizer', async () => {
  const series = [{...episodes[0], current: true, badge: 'Now Playing'}];
  const timing = jest.spyOn(Animated, 'timing');
  const loop = jest.spyOn(Animated, 'loop');
  let tree!: Renderer.ReactTestRenderer;
  const render = (playing: boolean, open = true) => <Tray open={open} playing={playing} series={series} />;
  try {
    await act(async () => { tree = Renderer.create(render(true)); });
    const count = loop.mock.calls.length;
    await act(async () => tree.root.findByProps({focusId: 'tray_tab_episodes'}).props.onPress());
    expect(loop).toHaveBeenCalledTimes(count + 1);
    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({duration: 900, isInteraction: false, useNativeDriver: true}));
    const bars = tree.root.findByProps({testID: 'mini-equalizer'}).findAllByType(Animated.View);
    expect(bars).toHaveLength(3);
    expect(bars.map(bar => StyleSheet.flatten(bar.props.style).transform[0])).toEqual(Array(3).fill({scaleY: expect.anything()}));
    const stop = () => jest.spyOn(loop.mock.results[loop.mock.results.length - 1].value, 'stop');
    const pause = stop();
    await act(async () => tree.update(render(false)));
    expect(pause).toHaveBeenCalledTimes(1);
    await act(async () => tree.update(render(true)));
    expect(loop).toHaveBeenCalledTimes(count + 2);
    const close = stop();
    await act(async () => tree.update(render(true, false)));
    expect(close).toHaveBeenCalledTimes(1);
    expect(loop).toHaveBeenCalledTimes(count + 2);
  } finally { await act(async () => tree?.unmount()); loop.mockRestore(); timing.mockRestore(); }
});
