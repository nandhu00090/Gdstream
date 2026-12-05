import React, {useRef, useState} from 'react';
import Renderer, {act} from 'react-test-renderer';
import {AppState, DeviceEventEmitter, Platform, Vibration} from 'react-native';
import {LockGestureSurface} from '../src/components/LockGestureSurface';
import {PlayerLock, type PlayerLockHandle} from '../src/components/PlayerLock';

const viewport = {width: 900, height: 400};
const displayProps = () => ({
  viewport, locked: false, enabled: true, controlsVisible: true, panHandlers: {},
  onLock: jest.fn(), onTap: jest.fn(), showControls: jest.fn(), selectOrb: jest.fn(),
});
const touch = (x: number, y: number, count = 1) => ({
  nativeEvent: {locationX: x, locationY: y, touches: Array.from({length: count}, () => ({pageX: x, pageY: y}))},
});
const advance = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
let tree: Renderer.ReactTestRenderer | undefined;
const surface = () => tree!.root.findByProps({testID: 'player-gesture-surface'}).props;
beforeEach(() => { jest.useFakeTimers(); });
afterEach(async () => {
  await act(async () => tree?.unmount());
  tree = undefined;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test.each([36, 450, 860])('a half-second hold at x=%i locks exactly once and consumes its release', async x => {
  const props = displayProps();
  await act(async () => { tree = Renderer.create(<LockGestureSurface {...props} />); });
  await act(async () => surface().onResponderGrant(touch(x, 190)));
  await advance(499);
  expect(props.onLock).not.toHaveBeenCalled();
  await advance(1);
  await act(async () => surface().onResponderRelease(touch(x, 190, 0)));
  await advance(800);
  expect(props.onLock).toHaveBeenCalledTimes(1);
  expect(props.onTap).not.toHaveBeenCalled();
}, 20000);

test('short taps reach the existing tap handler on release; movement, a second finger and responder takeover cancel holds', async () => {
  const props = displayProps();
  await act(async () => { tree = Renderer.create(<LockGestureSurface {...props} />); });
  await act(async () => {
    for (const x of [36, 860, 860]) {
      surface().onResponderGrant(touch(x, 150));
      surface().onResponderRelease(touch(x, 150, 0));
    }
  });
  expect(props.onTap.mock.calls).toEqual([[false], [true], [true]]);
  props.onTap.mockClear();

  for (const stop of [
    () => { surface().onResponderMove(touch(109, 159)); surface().onResponderMove(touch(100, 150)); },
    () => surface().onResponderMove(touch(113, 150)),
    () => surface().onResponderStart(touch(100, 150, 2)),
    () => surface().onResponderTerminate(),
    () => surface().onTouchCancel(),
  ]) {
    await act(async () => surface().onResponderGrant(touch(100, 150)));
    await advance(140);
    await act(async () => stop());
    await advance(500);
    await act(async () => surface().onResponderRelease(touch(100, 150, 0)));
  }
  expect(props.onTap).not.toHaveBeenCalled();
  await act(async () => surface().onResponderGrant(touch(100, 150)));
  await advance(499);
  await act(async () => surface().onResponderRelease(touch(100, 150, 0)));
  await advance(300);
  expect(props.onLock).not.toHaveBeenCalled();
}, 20000);

test('background, a new control owner, or leaving playback cancels a pending lock', async () => {
  const props = displayProps();
  const app = jest.spyOn(AppState, 'addEventListener').mockClear();
  const render = (enabled: boolean) => <LockGestureSurface {...props} enabled={enabled} />;
  await act(async () => { tree = Renderer.create(render(true)); });
  await act(async () => surface().onResponderGrant(touch(200, 150)));
  await advance(200);
  const change = app.mock.calls.find(([event]) => event === 'change')![1];
  await act(async () => change('background'));
  await advance(500);
  expect(props.onLock).not.toHaveBeenCalled();
  await act(async () => change('active'));
  await act(async () => surface().onResponderGrant(touch(200, 150)));
  await advance(200);
  await act(async () => tree!.update(render(false)));
  expect(surface().onStartShouldSetResponder()).toBe(false);
  await advance(500);
  await act(async () => tree!.update(render(true)));
  await act(async () => surface().onResponderGrant(touch(200, 150)));
  await advance(200);
  await act(async () => tree!.unmount());
  tree = undefined;
  await advance(500);
  expect(props.onLock).not.toHaveBeenCalled();
}, 20000);

test('Fire TV separates a held Select from HUD clicks, orb wake, and one-press unlock', async () => {
  jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
  const haptic = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => {});
  const props = displayProps();
  const key = (eventKeyAction: number) => act(async () => {
    DeviceEventEmitter.emit('onHWKeyEvent', {eventType: 'select', eventKeyAction});
  });
  function Player({controls}: {controls: boolean}) {
    const [locked, setLocked] = useState(false);
    const orb = useRef<PlayerLockHandle>(null);
    return <>
      <LockGestureSurface {...props} controlsVisible={controls} enabled={!locked} locked={locked}
        onLock={() => { props.onLock(); setLocked(true); }} selectOrb={down => orb.current?.select(down)} />
      <PlayerLock ref={orb} locked={locked} height={400} insets={{top: 0, right: 0, bottom: 0}} onUnlock={() => setLocked(false)} />
    </>;
  }
  await act(async () => { tree = Renderer.create(<Player controls />); });
  await key(0);
  await advance(550);
  await key(1);
  expect(props.onLock).not.toHaveBeenCalled();
  await act(async () => tree!.update(<Player controls={false} />));
  await key(0);
  await advance(100);
  await key(1);
  expect(props.showControls).toHaveBeenCalledTimes(1);
  await key(0);
  await advance(500);
  expect(props.onLock).toHaveBeenCalledTimes(1);
  await key(0);
  await advance(1300);
  await key(1);
  const orb = () => tree!.root.findByProps({testID: 'lock-orb'});
  expect(orb().props.focusable).toBe(false);
  expect(haptic).not.toHaveBeenCalled();
  await key(0);
  await key(1);
  expect(orb().props).toMatchObject({focusable: true, hasTVPreferredFocus: true, accessibilityRole: 'button'});
  await key(0);
  await key(0);
  await key(1);
  expect(haptic.mock.calls).toEqual([[15]]);
  expect(tree!.root.findAllByProps({testID: 'lock-wake'})).toHaveLength(0);
}, 20000);
