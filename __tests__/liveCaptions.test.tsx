import React from 'react';
import {DeviceEventEmitter, NativeModules, StyleSheet, Text} from 'react-native';
import Renderer, {act} from 'react-test-renderer';
import {captionContext, captionLanguage} from '../src/player/liveCaptions';

const TestButton = ({children}: any) => children;
const tapCaption = (tree: Renderer.ReactTestRenderer, label: string) => act(async () => {
  tree.root.findAllByType(TestButton).find(b => b.findByType(Text).props.children.join('').includes(label))!.props.onPress();
});
const api = {captionModels: jest.fn(), setLiveCaptions: jest.fn(), cancelCaptionDownload: jest.fn()};
NativeModules.VideoPlayerManager = api;
const {LiveCaptionOverlay, CaptionMenu} = require('../src/player/LiveCaptionControls');
const rows = [
  {code: 'en', name: 'English', iso3: 'eng', ready: false},
  {code: 'ta', name: 'Tamil', iso3: 'tam', ready: true},
  {code: 'zh-hans', name: 'Chinese', iso3: 'zho', ready: true},
  {code: 'zh-hant', name: 'Chinese', iso3: 'zho', ready: true},
];

test('uses audio metadata and preserves script variants without guessing unknown languages', () => {
  expect(captionLanguage(rows, {language: 'tam'})?.code).toBe('ta');
  expect(captionLanguage(rows, {language: 'en-US'})?.code).toBe('en');
  expect(captionLanguage(rows, {language: 'zh_TW'})?.code).toBe('zh-hant');
  expect(captionLanguage(rows, {language: 'und', displayLanguage: 'Tamil'})?.code).toBe('ta');
  expect(captionLanguage(rows, {language: 'und'})).toBeUndefined();
  expect(captionLanguage(rows)).toBeUndefined();
});

test('download needs a tap, cancellation rejects late completion and retry selects only the installed pack', async () => {
  const select = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  const press = (pattern: RegExp) => act(async () => {
    const item = tree.root.findAllByType(TestButton).find(b => pattern.test(b.findByType(Text).props.children.join('')));
    item!.props.onPress();
  });
  api.captionModels.mockResolvedValueOnce(rows);
  await act(async () => { tree = Renderer.create(<CaptionMenu Button={TestButton} select={select} track={{language: 'eng'}}/>); });
  await press(/Live Captions/);
  expect(api.captionModels).toHaveBeenCalledTimes(1);
  expect(select).not.toHaveBeenCalled();
  let finish!: (result: unknown) => void;
  api.captionModels.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await press(/Download English/);
  const [, code, id] = api.captionModels.mock.calls[1];
  expect(code).toBe('en');
  await act(async () => { DeviceEventEmitter.emit('CAPTION_PROGRESS', {id, body: '[150,300]'}); });
  await press(/50%.*Cancel/);
  expect(api.cancelCaptionDownload).toHaveBeenCalled();
  const installed = rows.map(l => ({...l, ready: true}));
  await act(async () => finish(installed));
  expect(select).not.toHaveBeenCalled();
  api.captionModels.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(installed);
  await press(/Download English/);
  await press(/Retry/);
  expect(select).toHaveBeenCalledWith('en', true, installed);
  await act(async () => tree.unmount());
});

test('only shows timed finals from the current session and keeps HUD placement without a box', async () => {
  api.setLiveCaptions.mockClear();
  let tree!: Renderer.ReactTestRenderer;
  const overlay = (bottom: number) => <LiveCaptionOverlay code="en" external={false} size={20} bottom={bottom}/>;
  await act(async () => { tree = Renderer.create(overlay(52)); });
  const token = api.setLiveCaptions.mock.calls[0][2];
  const send = (event: unknown, id = token) => act(async () => {
    DeviceEventEmitter.emit('CAPTION_EVENTS', {id, body: JSON.stringify(event)});
  });
  const displayed = () => tree.root.findAllByType(Text)[0]?.props.children;
  const final = {startMs: 120, endMs: 3450, text: 'Through wars and eradication,\nmutants have survived it all.'};
  await send(final, 'old');
  await send([{type: 'partial', open: [{text: 'podcast?'}]}]);
  expect(displayed()).toBeUndefined();
  await send(final);
  expect(displayed()).toBe(final.text);
  const style = StyleSheet.flatten(tree.root.findByType(Text).props.style);
  expect(style).toMatchObject({backgroundColor: 'transparent', color: '#FFFFFF', textShadowColor: '#07080C'});
  expect(style.textShadowRadius).toBeGreaterThan(0);
  await act(async () => tree.update(overlay(128)));
  expect(StyleSheet.flatten(tree.root.findByProps({testID: 'live-captions'}).props.style).bottom).toBe(128);
  expect(api.setLiveCaptions).toHaveBeenCalledTimes(1);
  await send({type: 'partial', text: 'Bht'});
  expect(displayed()).toBe(final.text);
  await send({...final, startMs: 3450, endMs: 4360, text: 'Next.'});
  expect(displayed()).toBe('Next.');
  await send(null);
  expect(displayed()).toBeUndefined();
  await act(async () => tree.unmount());
  expect(api.setLiveCaptions).toHaveBeenLastCalledWith('', false, token, '', '', '');
});

test('biases only matched TMDB names and titles, with bounded clean Unicode context', () => {
  expect(captionContext({title: 'Local.mkv', cast: 'Unknown'})).toBeUndefined();
  expect(captionContext({tmdbId: 0, title: 'Unknown'})).toBeUndefined();
  const cast = [
    {name: 'Albus', character: '  Hagrid (voice) / Other '},
    {name: 'Zoë\u0000Saldaña', character: 'ALBUS'},
    {name: 'https://example.com', character: 'hagrid'},
    {name: '李明', character: 'Self'},
  ];
  expect(captionContext({tmdbId: 21, title: 'A Tale', cast})).toEqual({
    characters: 'Hagrid\nALBUS', actors: 'Zoë Saldaña\n李明', titles: 'A Tale',
  });
  const series = {tmdbId: 12, title: 'The Series', cast: Array.from({length: 20},
    (_, i) => ({character: 'Role ' + i, name: 'Actor ' + i}))};
  const episode = captionContext({tmdbId: 99, title: 'Other', cast}, {
    id: 12, episodeTitle: 'A New Chapter!', series,
  });
  expect(episode?.titles).toBe('The Series\nA New Chapter');
  expect(episode?.characters.split('\n')).toHaveLength(8);
  expect(episode?.actors.split('\n')).toHaveLength(4);
  expect(captionContext({tmdbId: 99, title: 'Other'}, {id: 10, series})).toBeUndefined();
});

test('existing English users see cancellable update progress and start on the new pack', async () => {
  api.captionModels.mockClear();
  const select = jest.fn();
  const old = [{...rows[0], update: true}];
  const installed = [{...rows[0], ready: true}];
  let finish!: (result: unknown) => void;
  api.captionModels.mockResolvedValueOnce(old).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<CaptionMenu Button={TestButton} select={select} track={{language: 'eng'}}/>); });
  await act(async () => { tree.root.findByType(TestButton).props.onPress(); });
  expect(api.captionModels).toHaveBeenCalledTimes(1);
  expect(select).not.toHaveBeenCalled();
  await tapCaption(tree, 'Update English');
  expect(api.captionModels).toHaveBeenLastCalledWith('install', 'en', expect.any(String));
  expect(select).not.toHaveBeenCalled();
  const id = api.captionModels.mock.calls[1][2];
  await act(async () => { DeviceEventEmitter.emit('CAPTION_PROGRESS', {id, body: '[25,100]'}); });
  expect(tree.root.findAllByType(Text).some(t => t.props.children.join('').includes('Updating English 25% · Cancel'))).toBe(true);
  await act(async () => finish(installed));
  expect(select).toHaveBeenCalledWith('en', true, installed);
  await act(async () => tree.unmount());
});

test('upgrades an active non-English pack or VAD without selecting the suggested audio language', async () => {
  const select = jest.fn();
  const pending = [{...rows[0], ready: true}, {...rows[1], update: true}];
  const updated = pending.map(item => ({...item, update: false}));
  api.captionModels.mockClear().mockResolvedValueOnce(pending).mockResolvedValueOnce(updated);
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => {
    tree = Renderer.create(<CaptionMenu Button={TestButton} active="ta" track={{language: 'en'}} select={select}/>);
  });
  await act(async () => { tree.root.findByType(TestButton).props.onPress(); });
  expect(api.captionModels).toHaveBeenCalledTimes(1);
  expect(select).not.toHaveBeenCalled();
  await tapCaption(tree, 'Update Tamil');
  expect(api.captionModels).toHaveBeenLastCalledWith('install', 'ta', expect.any(String));
  expect(select).not.toHaveBeenCalled();
  expect(tree.root.findAllByType(Text).some(t => t.props.children.join('').includes('Use Tamil'))).toBe(true);
  await act(async () => tree.unmount());
});

test('a failed update keeps the installed pack playable and never downloads an uninstalled language', async () => {
  const select = jest.fn();
  const pending = [rows[0], {...rows[1], update: true}];
  api.captionModels.mockClear().mockResolvedValueOnce(pending).mockResolvedValueOnce(pending);
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => {
    tree = Renderer.create(<CaptionMenu Button={TestButton} track={{language: 'und'}} select={select}/>);
  });
  await act(async () => { tree.root.findByType(TestButton).props.onPress(); });
  expect(api.captionModels).toHaveBeenCalledTimes(1);
  const tamil = tree.root.findAllByType(TestButton).find(b => b.findByType(Text).props.children.join('').includes('Tamil'));
  await act(async () => { tamil!.props.onPress(); });
  expect(api.captionModels).toHaveBeenCalledTimes(1);
  expect(select).not.toHaveBeenCalled();
  await tapCaption(tree, 'Update Tamil');
  expect(api.captionModels).toHaveBeenLastCalledWith('install', 'ta', expect.any(String));
  expect(select).toHaveBeenCalledWith('ta', false, pending);
  await act(async () => tree.unmount());
});

test('opening and refreshing the picker only suggests an installed pack until Use is pressed', async () => {
  api.captionModels.mockClear().mockResolvedValueOnce(rows).mockResolvedValueOnce(rows);
  const select = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => {
    tree = Renderer.create(<CaptionMenu Button={TestButton} track={{language: 'ta'}} select={select}/>);
  });
  await tapCaption(tree, 'Live Captions');
  await tapCaption(tree, 'Refresh languages');
  expect(api.captionModels.mock.calls.map(([action]) => action)).toEqual(['list', 'refresh']);
  expect(select).not.toHaveBeenCalled();
  await tapCaption(tree, 'Use Tamil');
  expect(select).toHaveBeenCalledWith('ta', true, rows);
  await act(async () => tree.unmount());
});

test('a missing native library ends preparation with a device message', async () => {
  const select = jest.fn();
  api.captionModels.mockClear().mockRejectedValueOnce({code: 'CAPTION_UNAVAILABLE'});
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<CaptionMenu Button={TestButton} select={select}/>); });
  await tapCaption(tree, 'Live Captions');
  expect(tree.root.findAllByType(Text).some(t => t.props.children === 'Live captions unavailable on this device.')).toBe(true);
  expect(select).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
});
