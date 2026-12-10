import {NativeModules} from 'react-native';
import {onyxHaptics} from '../src/utils/onyxHaptics';

test('forwards each tactile gesture to its native effect and tolerates an unavailable bridge', () => {
  const original = NativeModules.OnyxHaptics;
  const gestures = ['tick', 'impact', 'confirm'] as const;
  try {
    const native = {tick: jest.fn(), impact: jest.fn(), confirm: jest.fn()};
    NativeModules.OnyxHaptics = native;
    for (const gesture of gestures) onyxHaptics[gesture]();
    for (const gesture of gestures) expect(native[gesture].mock.calls).toEqual([[]]);

    native.impact.mockImplementation(() => { throw new Error('unavailable'); });
    expect(onyxHaptics.impact).not.toThrow();
    delete NativeModules.OnyxHaptics;
    for (const gesture of gestures) expect(onyxHaptics[gesture]).not.toThrow();
  } finally {
    if (original === undefined) delete NativeModules.OnyxHaptics;
    else NativeModules.OnyxHaptics = original;
  }
});
