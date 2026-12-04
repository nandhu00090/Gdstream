import React, {useState} from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, FlatList, Image, Pressable, StyleSheet, Text} from 'react-native';
import {WatchTray, useWatchMotion, type PlayerTrayTab, type TrayCard} from '../src/components/PlayerTray';

jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');

const episodes: TrayCard[] = [1, 2].flatMap(season => Array.from({length: 12}, (_, index) => {
  const current = season === 2 && index === 9;
  return {key: season + '-' + index, title: 'Episode ' + (index + 1), season, episode: index + 1,
    tags: ['4K', '47 min'], image: 'still-' + index, fallbackImage: 'series-backdrop', current,
    badge: current ? 'Now Playing' : undefined, progress: current ? 42 : 0, synopsis: 'Two old friends take a trip.'};
}));
const recommendation = {key: 'movie', title: 'Blue Hour', tags: ['2026']};
const choose = jest.fn();
const close = jest.fn();
const noop = () => {};
function Tray({open, width = 844, height = 390}: {open: boolean; width?: number; height?: number}) {
  const motion = useWatchMotion();
  const [tab, setTab] = useState<PlayerTrayTab>('watch');
  return <WatchTray motion={motion} Button={Pressable} tab={tab} selectTab={setTab} choose={choose}
    episodes={episodes} cards={[recommendation]} open={open} preview={false} visible openPeek={noop} setPreview={noop}
    viewport={{width, height}} gutters={{paddingLeft: 44, paddingRight: 24, paddingBottom: 8}}
    closing={false} close={close} closed={noop} />;
}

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
    expect(episode.findAllByType(Text).find(text => text.props.children === episodes[0].synopsis)?.props.numberOfLines).toBe(2);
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
