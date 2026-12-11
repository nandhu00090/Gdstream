import {Platform} from 'react-native';
import {onyxHaptics} from './onyxHaptics';

export const navigationHaptics = {
  selection() { if (!Platform.isTV) onyxHaptics.tick(); },
  impactLight() { if (!Platform.isTV) onyxHaptics.impact(); },
};
