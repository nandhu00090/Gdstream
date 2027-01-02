import React from 'react';
import {DeviceEventEmitter, NativeModules, PermissionsAndroid, Text} from 'react-native';
import Renderer, {act} from 'react-test-renderer';
import {biasTitles, matchVoice, parseVoice} from '../src/components/voiceSearch';
import {VoiceSearchControl} from '../src/components/VoiceSearchControl';

jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');

const titles = ['Aadhavan', 'Manjummel Boys', 'Azhagiya Tamil Magan', 'Vikram', 'Leo']
  .map(title => ({title, key: title}));

test.each([
  ['PLAY, advan!', 'play', 'Aadhavan'],
  ['Open manjmal boys.', 'open', 'Manjummel Boys'],
  ['azhagia tamil magan, PODU!', 'play', 'Azhagiya Tamil Magan'],
  ['Wiqram play-pannu', 'play', 'Vikram'],
  ['Leo... open, pannu!', 'open', 'Leo'],
  ['alagiya tamil magan pottu vidu', 'play', 'Azhagiya Tamil Magan'],
])('recognizes %s', (text, command, title) => {
  expect(matchVoice(text, titles)).toEqual({command, query: title, keys: [title]});
});

test('no action without an explicit command, strong score and unique library identity', () => {
  expect(matchVoice('advan', titles)).toEqual({query: 'Aadhavan', keys: ['Aadhavan']});
  const remakes = [...titles, {title: 'Vikram', key: '1986'}];
  expect(matchVoice('play Vikram', remakes)).toEqual({query: 'Vikram', keys: ['Vikram', '1986']});
  expect(matchVoice('play advan', [...titles, {title: 'Advan', key: 'other'}]).command).toBeUndefined();
  expect(matchVoice('play unlisted film', titles)).toEqual({query: 'unlisted film', keys: []});
  expect(matchVoice('open Leo 2', titles).keys).toEqual([]);
  expect(matchVoice('open Lee', titles).keys).toEqual([]);
  expect(parseVoice('Player One')).toEqual({query: 'Player One'});
  expect(parseVoice('Open')).toEqual({query: 'Open'});
  expect(matchVoice('open Falak', [{key: '1', title: 'Phalac'}]).command).toBe('open');
});

test('title hints fit in 4 KiB without cutting a Tamil or supplementary character', () => {
  const long = '𠮷'.repeat(1022);
  const items = [' Leo ', 'leo', long, 'தமிழ்'].map(title => ({title, key: title}));
  expect(biasTitles(items)).toBe('Leo\n' + long);
});

describe('offline voice control', () => {
  const Button = ({children}: any) => children;
  const result = jest.fn();
  const api = {
    supportsLiveCaptions: true, voiceSearchReady: jest.fn(), captionModels: jest.fn(),
    startVoiceSearch: jest.fn(), stopVoiceSearch: jest.fn(), cancelCaptionDownload: jest.fn(),
  };
  const control = (enabled = true) => <VoiceSearchControl enabled={enabled} Button={Button}
    library={() => titles} onResult={result}><Text>Editor</Text></VoiceSearchControl>;
  let tree: Renderer.ReactTestRenderer;
  const tap = (id = 'search_mic') => act(async () => {
    tree.root.findByProps({focusId: id}).props.onPress();
  });
  beforeEach(async () => {
    jest.clearAllMocks();
    NativeModules.VideoPlayerManager = api;
    jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
    api.supportsLiveCaptions = true;
    api.voiceSearchReady.mockResolvedValue(true);
    api.startVoiceSearch.mockResolvedValue('play advan');
    await act(async () => { tree = Renderer.create(control()); });
  });
  afterEach(async () => {
    await act(async () => tree.unmount());
    jest.restoreAllMocks();
  });

  test('opening Search does nothing and an absent pack requires a second explicit tap', async () => {
    expect(api.voiceSearchReady).not.toHaveBeenCalled();
    api.voiceSearchReady.mockResolvedValueOnce(false);
    await tap();
    expect(tree.root.findByProps({focusId: 'search_mic'}).props.accessibilityLabel).toContain('36 MiB');
    expect(api.captionModels).not.toHaveBeenCalled();
    expect(PermissionsAndroid.request).not.toHaveBeenCalled();
    expect(api.startVoiceSearch).not.toHaveBeenCalled();
    await tap();
    expect(api.captionModels).toHaveBeenCalledWith('install', 'en', expect.stringMatching(/^voice-/));
    expect(PermissionsAndroid.request).toHaveBeenCalledWith('android.permission.RECORD_AUDIO');
    expect(api.startVoiceSearch).toHaveBeenCalledWith(expect.any(String), biasTitles(titles));
    expect(result).toHaveBeenCalledWith({command: 'play', query: 'Aadhavan', keys: ['Aadhavan']});
  });

  test('installed pack uses no catalog requests, shows the live meter, and Stop finalizes', async () => {
    let finish!: (text: string) => void;
    api.startVoiceSearch.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await tap();
    const id = api.startVoiceSearch.mock.calls[0][0];
    expect(api.captionModels).not.toHaveBeenCalled();
    await act(async () => { DeviceEventEmitter.emit('VOICE_SEARCH_LEVEL', {id, speech: true, level: .5}); });
    expect(tree.root.findByProps({testID: 'voice-level'})).toBeDefined();
    expect(tree.root.findByProps({focusId: 'search_mic'}).props.accessibilityLabel).toBe('Stop listening');
    await tap();
    expect(api.stopVoiceSearch).toHaveBeenCalledWith(id, false);
    await act(async () => finish('advan'));
    expect(result).toHaveBeenCalledWith({query: 'Aadhavan', keys: ['Aadhavan']});
  });

  test('cancelling an explicit pack download prevents a late permission prompt', async () => {
    api.voiceSearchReady.mockResolvedValueOnce(false);
    let finish!: () => void;
    api.captionModels.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    await tap();
    await tap();
    const id = api.captionModels.mock.calls[0][2];
    await act(async () => { DeviceEventEmitter.emit('CAPTION_PROGRESS', {id, body: '[5,10]'}); });
    expect(JSON.stringify(tree.toJSON())).toContain('50%');
    await tap();
    expect(api.cancelCaptionDownload).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(PermissionsAndroid.request).not.toHaveBeenCalled();
    expect(api.startVoiceSearch).not.toHaveBeenCalled();
  });

  test('leaving Search discards the recording and ignores late commands', async () => {
    let finish!: (text: string) => void;
    api.startVoiceSearch.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await tap();
    await act(async () => tree.update(control(false)));
    expect(api.stopVoiceSearch).toHaveBeenCalledWith(expect.any(String), true);
    await act(async () => finish('play Leo'));
    expect(result).not.toHaveBeenCalled();
  });

  test('unsupported devices and permission denial never start the mic', async () => {
    api.supportsLiveCaptions = false;
    await tap();
    expect(PermissionsAndroid.request).not.toHaveBeenCalled();
    expect(JSON.stringify(tree.toJSON())).toContain('unsupported');
    api.supportsLiveCaptions = true;
    jest.mocked(PermissionsAndroid.request).mockResolvedValueOnce(PermissionsAndroid.RESULTS.DENIED);
    await tap();
    expect(api.startVoiceSearch).not.toHaveBeenCalled();
    expect(JSON.stringify(tree.toJSON())).toContain('permission denied');
  });

  test.each([['VOICE_EMPTY', 'No speech'], ['VOICE_MIC', 'Microphone unavailable']])('reports %s', async (code, message) => {
    api.startVoiceSearch.mockRejectedValueOnce({code});
    await tap();
    expect(JSON.stringify(tree.toJSON())).toContain(message);
    expect(result).not.toHaveBeenCalled();
  });
});
