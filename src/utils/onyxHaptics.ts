import {Platform, TurboModuleRegistry, type TurboModule} from 'react-native';

type Feedback = 'tick' | 'impact' | 'confirm';

type HapticsModule = TurboModule & Record<Feedback, () => void>;

function vibrate(feedback: Feedback) {
  if (Platform.isTV) return;
  try {
    TurboModuleRegistry.get<HapticsModule>('OnyxHaptics')?.[feedback]();
  } catch {
    // Optional on platforms and devices without haptics.
  }
}

export const onyxHaptics = {
  tick: () => vibrate('tick'),
  impact: () => vibrate('impact'),
  confirm: () => vibrate('confirm'),
};
