import {NativeModules} from 'react-native';

type Cue = 'playPop' | 'playClick' | 'playChime';
function play(cue: Cue, hz: number) {
  if (!Number.isFinite(hz)) return;
  try { NativeModules.OnyxFoleyModule?.[cue]?.(hz); } catch { /* Feedback is optional. */ }
}

export const onyxFoley = {
  playPop: (hz: number) => play('playPop', hz),
  playClick: (hz: number) => play('playClick', hz),
  playChime: (hz: number) => play('playChime', hz),
};
