import {NativeModules, Platform, TurboModuleRegistry} from 'react-native';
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

test('Fire TV skips the haptic bridge for navigation and direct filter-sheet calls', () => {
  const tv = jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
  const lookup = jest.spyOn(TurboModuleRegistry, 'get');
  try {
    onyxHaptics.tick();
    onyxHaptics.impact();
    onyxHaptics.confirm();
    expect(lookup).not.toHaveBeenCalledWith('OnyxHaptics');
  } finally {
    lookup.mockRestore();
    tv.mockRestore();
  }
});

test('the main Android manifest declares the install-time vibration permission', () => {
  const manifest = jest.requireActual('node:fs').readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
  expect(manifest).toMatch(/<uses-permission\s+android:name="android\.permission\.VIBRATE"\s*\/>/);
});
