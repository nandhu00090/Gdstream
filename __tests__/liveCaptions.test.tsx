import React from 'react';
import {DeviceEventEmitter, NativeModules, Text} from 'react-native';
import Renderer, {act} from 'react-test-renderer';
import {captionLanguage, CaptionLine, captionTail} from '../src/player/liveCaptions';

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

test('revisions replace partials, commits append once, and recent text stays visible', () => {
  const line = new CaptionLine();
  expect(line.update([{type: 'partial', open: [{text: 'A'}], tail: [{text: 'cat'}]}])).toBe('A cat');
  expect(line.update([{type: 'commit', words: [{text: 'A'}, {text: 'car'}]},
    {type: 'partial', open: [], tail: [{text: 'passed'}]}])).toBe('A car passed');
  expect(line.update([{type: 'commit', words: [{text: 'passed'}]}])).toBe('A car passed');
  expect(line.update([{type: 'replace', words: [{text: '好'}, {text: '的', join: true}]}])).toBe('好的');
  expect(line.update([])).toBe('');
  expect(captionTail('Hello and welcome to live captions', 13)).toBe('live captions');
  expect(captionTail('好好好😀', 2)).toBe('好😀');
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

test('ignores retired sessions, clears after silence and releases on unmount', async () => {
  jest.useFakeTimers();
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<LiveCaptionOverlay code="ta" external={false} size={20}/>); });
    const token = api.setLiveCaptions.mock.calls.at(-1)[2];
    const send = (id: string) => act(async () => {
      DeviceEventEmitter.emit('CAPTION_EVENTS', {id, body: '[{"type":"partial","open":[{"text":"Hi"}],"tail":[]}]'});
    });
    await send('retired');
    expect(tree.root.findAllByType(Text)).toHaveLength(0);
    await send(token);
    expect(tree.root.findByType(Text).props.children).toBe('Hi');
    await act(async () => { jest.advanceTimersByTime(3300); });
    expect(tree.root.findAllByType(Text)).toHaveLength(0);
    await act(async () => tree.unmount());
    expect(api.setLiveCaptions).toHaveBeenLastCalledWith('', false, token);
  } finally { jest.useRealTimers(); }
});
