import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {DeviceEventEmitter, Platform, Vibration} from 'react-native';
import {PlayerLock} from '../src/components/PlayerLock';

jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');

test('Fire TV Select wakes on the first press, ignores repeats, cancels on key-up and stops pending holds on unmount', async () => {
  jest.useFakeTimers();
  const tv = jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
  const haptic = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => {});
  const unlock = jest.fn();
  let tree: Renderer.ReactTestRenderer | undefined;
  const mount = () => act(async () => { tree = Renderer.create(<PlayerLock bottomInset={0} onUnlock={unlock} />); });
  const key = (eventKeyAction: number) => act(async () => {
    DeviceEventEmitter.emit('onHWKeyEvent', {eventType: 'select', eventKeyAction});
  });
  const advance = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
  try {
    await mount();
    await key(0);
    await key(0);
    await advance(600);
    expect(haptic).not.toHaveBeenCalled();
    await key(1);
    await key(0);
    await advance(420);
    await key(1);
    await advance(100);
    expect(haptic).not.toHaveBeenCalled();
    await key(0);
    await advance(300);
    await key(0);
    await advance(150);
    expect(haptic).toHaveBeenCalledTimes(1);
    await key(1);
    await advance(150);
    expect(unlock).toHaveBeenCalledTimes(1);
    await act(async () => tree?.unmount());
    await mount();
    await key(0);
    await key(1);
    await key(0);
    await advance(300);
    await act(async () => tree?.unmount());
    tree = undefined;
    await advance(1000);
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => tree?.unmount());
    haptic.mockRestore();
    tv.mockRestore();
    jest.useRealTimers();
  }
}, 20000);
