import React from 'react';
import {DeviceEventEmitter, NativeModules, StyleSheet, Text} from 'react-native';
import Renderer, {act} from 'react-test-renderer';
import {captionLanguage, captionCue, captionPage} from '../src/player/liveCaptions';

const TestButton = ({children}: any) => children;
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

const words = (text: string) => text.split(' ').map(word => ({text: word}));

test('the newest sentence wins across TinyASR revisions, commits and VAD boundaries', () => {
  const old = words('Hello and welcome to the live captions test.');
  const current = words('Today we are going to the park.');
  expect(captionCue([{type: 'partial', open: [...old, ...current], tail: []}]))
    .toEqual({words: current, final: false});
  expect(captionCue([{type: 'commit', words: old}, {type: 'partial', open: current, tail: []}]))
    .toEqual({words: current, final: false});
  expect(captionCue([{type: 'eou', at: 6.64, p: 0.44}, {type: 'commit', words: current},
    {type: 'partial', open: [], tail: []}])).toEqual({words: current, final: true});
  expect(captionCue([{type: 'eou'}])).toBeUndefined();
  expect(captionCue([{type: 'partial', open: [{text: 'before', end: 1.04}],
    tail: [{text: 'after', end: 4}]}], 1)?.words).toEqual([{text: 'after', end: 4}]);
  expect(captionCue([{type: 'replace', words: words('Old words! Dr. West arrived.')}])?.words)
    .toEqual(words('Dr. West arrived.'));
  expect(captionCue([{type: 'partial', open: [{text: 'old', end: 2}, {text: 'next', start: 5}], tail: []}])?.words)
    .toEqual([{text: 'next', start: 5}]);
  const cjk = ['前', '。', '好', '的'].map(text => ({text, join: true}));
  expect(captionPage(captionCue([{type: 'commit', words: cjk}])!.words)).toBe('好的');
});

test('two-line pages advance by whole words without a sliding left edge', () => {
  const start = words('Through wars and eradication, mutants have survived it all.');
  expect(captionPage(start)).toBe('Through wars and eradication, mutants have\nsurvived it all.');
  expect(captionPage(words('one two three four'), 10)).toBe('one two\nthree four');
  expect(captionPage(words('one two three four five six'), 10)).toBe('five six');
  expect(captionPage(words('one two three four five six seven'), 10)).toBe('five six\nseven');
  expect(captionPage(words('extraordinary'), 8)).toBe('extraordinary');
  expect(captionPage([{text: '好'}, {text: '。', join: true}], 1)).toBe('好。');
});

test.each(['P', 'M', 'ex', 'ed'])('hides the unstable tail %s but allows short finals', text => {
  expect(captionCue([{type: 'partial', open: [], tail: [{text}]}])).toBeUndefined();
  expect(captionCue([{type: 'partial', open: words('Ready'), tail: [{text}]}])?.words).toEqual(words('Ready'));
  expect(captionCue([{type: 'commit', words: [{text}]}])).toEqual({words: [{text}], final: true});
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

test('settles partials, shows finals immediately and cancels stale updates on reset or silence', async () => {
  jest.useFakeTimers();
  api.setLiveCaptions.mockClear();
  let tree!: Renderer.ReactTestRenderer;
  const overlay = (bottom: number) => <LiveCaptionOverlay code="en" external={false} size={20} bottom={bottom}/>;
  const tick = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
  try {
    await act(async () => { tree = Renderer.create(overlay(52)); });
    const token = api.setLiveCaptions.mock.calls[0][2];
    const send = (events: object[], id = token) => act(async () => {
      DeviceEventEmitter.emit('CAPTION_EVENTS', {id, body: JSON.stringify(events)});
    });
    const partial = (text: string, end: number) => ({type: 'partial', open: [{text, end}], tail: []});
    const displayed = () => tree.root.findAllByType(Text)[0]?.props.children;
    await send([partial('retired', 5)], 'retired');
    await send([partial('ex', .2)]);
    await tick(100);
    await send([partial('example', .6)]);
    await tick(49);
    expect(displayed()).toBeUndefined();
    await tick(1);
    expect(displayed()).toBe('example');
    await send([partial('pending', .9)]);
    await send([{type: 'commit', words: [{text: 'Example.', end: 1}]}]);
    expect(displayed()).toBe('Example.');
    await tick(200);
    expect(displayed()).toBe('Example.');
    await act(async () => tree.update(overlay(128)));
    expect(StyleSheet.flatten(tree.root.findByProps({testID: 'live-captions'}).props.style).bottom).toBe(128);
    expect(api.setLiveCaptions).toHaveBeenCalledTimes(1);
    await send([partial('Next', 2)]);
    await tick(150);
    expect(displayed()).toBe('Next');
    await tick(2250);
    await send([{type: 'eou', at: 2.48, p: .1}, partial('Next...', 2)]);
    await tick(350);
    expect(displayed()).toBeUndefined();
    await send([{type: 'commit', words: [{text: 'Next.', end: 2.04}]}]);
    expect(displayed()).toBeUndefined();
    await send([partial('before seek', 3)]);
    await send([]);
    await tick(200);
    expect(displayed()).toBeUndefined();
    await send([{type: 'commit', words: [{text: 'Hi', end: .1}]}]);
    expect(displayed()).toBe('Hi');
    await act(async () => tree.unmount());
    expect(api.setLiveCaptions).toHaveBeenLastCalledWith('', false, token);
  } finally { jest.useRealTimers(); }
});
