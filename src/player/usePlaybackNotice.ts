import {useEffect, useRef} from 'react';
import {DeviceEventEmitter, NativeModules, Platform} from 'react-native';
import type {PlayerValue} from './playerValue';

interface Controls {
  id: string | null;
  title: string;
  image: string;
  paused: boolean;
  buffering: boolean;
  duration: PlayerValue<number>;
  rate: number;
  clock: PlayerValue<number>;
  setPaused: (paused: boolean) => void;
  seek: (seconds: number) => void;
}

// Use the primary player clock, never an independent transport. Commands from
// an old notification must not reach the next episode or a locked player.
export function usePlaybackNotice(controls: Controls) {
  const native = Platform.OS === 'android' && !Platform.isTV ? NativeModules.PlaybackNotification : null;
  const {id, title, image, paused, buffering, duration, rate, clock} = controls;
  const live = useRef(controls);
  live.current = controls;
  useEffect(() => {
    if (!native || !id) return;
    const sub = DeviceEventEmitter.addListener('OnyxMediaControl', event => {
      const player = live.current;
      if (event.id !== id || player.id !== id) return;
      if (event.command === 'play' || event.command === 'pause') {
        player.setPaused(event.command === 'pause');
        return;
      }
      const target = event.command === 'seek' ? event.seconds : event.command === 'forward' ? clock.current + 10 :
        event.command === 'back' ? clock.current - 10 : NaN;
      if (Number.isFinite(target) && player.duration.current > 0) player.seek(Math.max(0, Math.min(target, player.duration.current)));
    });
    return () => { sub.remove(); native.close(id); };
  }, [id, native, clock]);

  useEffect(() => {
    if (!native || !id) return;
    let position = clock.current;
    let last = Date.now();
    const update = () => native.update(id, title, image, paused, buffering, position, duration.current, rate);
    update();
    const stopLength = duration.subscribe(update);
    const stopClock = clock.subscribe(() => {
      // Android extrapolates between samples. Correct seeks and clock drift
      // without sending every video progress callback across the bridge.
      const now = Date.now();
      const expected = position + (paused || buffering ? 0 : rate * (now - last) / 1000);
      if (Math.abs(expected - clock.current) < 1 && now - last < 5000) return;
      last = now;
      position = clock.current;
      update();
    });
    return () => { stopClock(); stopLength(); };
  }, [native, id, title, image, paused, buffering, duration, rate, clock]);
}
