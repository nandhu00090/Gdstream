import {NativeModules} from 'react-native';

type Feedback = 'tick' | 'impact' | 'confirm';

function vibrate(feedback: Feedback) {
  try {
    NativeModules.OnyxHaptics?.[feedback]?.();
  } catch {
    // Optional on platforms and devices without haptics.
  }
}

export const onyxHaptics = {
  tick: () => vibrate('tick'),
  impact: () => vibrate('impact'),
  confirm: () => vibrate('confirm'),
};
