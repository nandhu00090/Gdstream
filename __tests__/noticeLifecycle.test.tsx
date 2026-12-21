import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {DeviceEventEmitter, NativeModules, Platform} from 'react-native';
import {useLibraryNotifications} from '../src/libraryNotifications';
import {PlayerValue} from '../src/player/playerValue';
import {usePlaybackNotice} from '../src/player/usePlaybackNotice';

jest.mock('react-native', () => {
  const rn = jest.requireActual('react-native');
  rn.Platform.OS = 'android';
  return rn;
});

jest.mock('@react-native-async-storage/async-storage', () => {
  const db = new Map<string, string>();
  return {getItem: async (key: string) => db.get(key) || null, setItem: async (key: string, value: string) => db.set(key, value)};
});
let tree: Renderer.ReactTestRenderer;
const oldUpdater = NativeModules.AppUpdater;
const oldPlayback = NativeModules.PlaybackNotification;
beforeEach(() => { jest.useFakeTimers(); });
afterEach(async () => {
  await act(async () => tree?.unmount());
  NativeModules.AppUpdater = oldUpdater;
  NativeModules.PlaybackNotification = oldPlayback;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('waits for profile unlock, seeds each profile silently and alerts once for a completed sync', async () => {
  const consume = jest.fn().mockResolvedValue(null);
  const notify = jest.fn();
  NativeModules.AppUpdater = {notifyTitles: notify, consumeLibraryIntent: consume};
  function Gate({profile, revision, ready = true}: {profile: string; revision?: number; ready?: boolean}) {
    const entries = ['First', 'Second', 'Third'].slice(0, revision ?? 3)
      .map((name, i) => ({key: name, item: {name}, series: false, upload: i, episodes: []}));
    useLibraryNotifications(profile, ready, revision, entries, e => ({title: e.key}), () => true);
    return null;
  }
  const sync = async (profile: string, revision?: number) => {
    await act(async () => tree.update(<Gate profile={profile} revision={revision}/>));
    await act(async () => { jest.advanceTimersByTime(2500); });
  };
  await act(async () => { tree = Renderer.create(<Gate profile="A" revision={1} ready={false}/>); });
  expect(consume).not.toHaveBeenCalled();
  await sync('A', 1);
  await sync('A');
  await sync('B', 3);
  expect(notify).not.toHaveBeenCalled();
  await sync('A', 3);
  await sync('A', 4);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f]{16}$/), '2 new titles added', 'Third', '');
});

it('routes media controls through the player clock and drops stale commands on close or TV', async () => {
  const tv = jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(false);
  const native = {update: jest.fn(), close: jest.fn()};
  NativeModules.PlaybackNotification = native;
  const clock = new PlayerValue(45), duration = new PlayerValue(50);
  const seek = jest.fn(), setPaused = jest.fn();
  function Player({id}: {id: string | null}) {
    usePlaybackNotice({id, clock, seek, setPaused, title: 'Movie', image: '', paused: false, buffering: false, duration, rate: 1});
    return null;
  }
  const send = (command: string) => DeviceEventEmitter.emit('OnyxMediaControl', {id: '1', command});
  await act(async () => { tree = Renderer.create(<Player id="1"/>); });
  send('pause');
  send('forward');
  expect(setPaused).toHaveBeenCalledWith(true);
  expect(seek).toHaveBeenCalledWith(50);
  await act(async () => tree.update(<Player id={null}/>));
  expect(native.close).toHaveBeenCalledWith('1');
  send('back');
  expect(seek).toHaveBeenCalledTimes(1);
  tv.mockReturnValue(true);
  await act(async () => tree.update(<Player id="2"/>));
  expect(native.update).toHaveBeenCalledTimes(1);
});

it('suppresses a foreground alert if FCM already claimed the new title during a cold start', async () => {
  const notifyTitles = jest.fn();
  const claimCatalogTitles = jest.fn().mockResolvedValue('');
  NativeModules.AppUpdater = {claimCatalogTitles, notifyTitles};
  function Gate({revision}: {revision: number}) {
    const entries = ['One', 'Two'].slice(0, revision)
      .map((name, i) => ({key: name, item: {name}, series: false, upload: i, episodes: []}));
    useLibraryNotifications('push-account', true, revision, entries, e => ({title: e.key}), () => true);
    return null;
  }
  await act(async () => { tree = Renderer.create(<Gate revision={1}/>); });
  await act(async () => { jest.advanceTimersByTime(2500); });
  await act(async () => tree.update(<Gate revision={2}/>));
  await act(async () => { jest.advanceTimersByTime(2500); });
  expect(claimCatalogTitles).toHaveBeenCalledTimes(2);
  expect(notifyTitles).not.toHaveBeenCalled();
});

it.each(['play', 'details'])('previews a %s tap during profile docking without consuming it, and times out safely', async kind => {
  const consume = jest.fn().mockResolvedValueOnce({kind, target: 'demo'}).mockResolvedValue(null);
  NativeModules.AppUpdater = {hasPendingTitleIntent: async () => true, consumeLibraryIntent: consume};
  const route = jest.fn(() => false);
  let covered = false;
  function Gate({ready}: {ready: boolean}) {
    covered = useLibraryNotifications('current', ready, undefined, [], entry => ({title: entry.key}), route);
    return null;
  }
  await act(async () => { tree = Renderer.create(<Gate ready={false}/>); });
  expect(covered).toBe(true);
  expect(consume).not.toHaveBeenCalled();
  await act(async () => tree.update(<Gate ready/>));
  expect(covered).toBe(true);
  expect(route).toHaveBeenCalledTimes(1);
  await act(async () => { jest.advanceTimersByTime(20000); });
  expect(covered).toBe(false);
  await act(async () => tree.update(<Gate ready/>));
  expect(route).toHaveBeenCalledTimes(1);
});
