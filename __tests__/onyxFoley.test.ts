import {NativeModules} from 'react-native';
import {onyxFoley} from '../src/utils/onyxFoley';

test('foley forwards frequencies to the optional native bridge and tolerates unavailable audio', () => {
  const original = NativeModules.OnyxFoleyModule;
  try {
    const native = {playPop: jest.fn(), playClick: jest.fn(), playChime: jest.fn()};
    NativeModules.OnyxFoleyModule = native;
    onyxFoley.playPop(480);
    onyxFoley.playClick(1450);
    onyxFoley.playChime(698.46);
    expect(native.playPop.mock.calls).toEqual([[480]]);
    expect(native.playClick.mock.calls).toEqual([[1450]]);
    expect(native.playChime.mock.calls).toEqual([[698.46]]);
    native.playClick.mockImplementation(() => { throw new Error('audio device unavailable'); });
    expect(() => onyxFoley.playClick(1450)).not.toThrow();
    delete NativeModules.OnyxFoleyModule;
    expect(() => { onyxFoley.playPop(480); onyxFoley.playClick(1450); onyxFoley.playChime(659.25); }).not.toThrow();
  } finally { NativeModules.OnyxFoleyModule = original; }
});
