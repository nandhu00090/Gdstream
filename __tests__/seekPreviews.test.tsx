import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {NativeModules} from 'react-native';
import {useSeekPreviews} from '../src/components/useSeekPreviews';

jest.mock('react-native', () => {
  const rn = jest.requireActual('react-native');
  rn.NativeModules.MediaInfoModule = {previewIndex: jest.fn(), cancelSeekPreview: jest.fn(), requestSeekPreview: jest.fn()};
  return rn;
});
const native = NativeModules.MediaInfoModule;
const clock = {current: 5};
let preview: ReturnType<typeof useSeekPreviews>;
let tree: Renderer.ReactTestRenderer;
function Player({stable = true, id = 'movie'}: {stable?: boolean; id?: string}) {
  preview = useSeekPreviews(id, 'http://127.0.0.1:1/zip/id/title', 7200, stable, clock);
  return null;
}
beforeEach(() => {
  jest.useFakeTimers();
  native.previewIndex.mockResolvedValue([{sec: 8, uri: 'eight'}, {sec: 240, uri: 'two-forty'}]);
  native.requestSeekPreview.mockReset().mockResolvedValue(null);
});
afterEach(async () => { await act(async () => tree.unmount()); jest.useRealTimers(); });

test('scrub shows nearest immediately, coalesces targets, and drops an obsolete decode', async () => {
  let old!: (uri: string) => void;
  native.requestSeekPreview.mockReturnValueOnce(new Promise(resolve => { old = uri => resolve({uri, image: uri}); }));
  await act(async () => { tree = Renderer.create(<Player />); });
  await act(async () => preview.request(18));
  expect(preview.uri).toBe('eight');
  await act(async () => { jest.advanceTimersByTime(49); preview.request(30); jest.advanceTimersByTime(50); });
  expect(native.requestSeekPreview).toHaveBeenCalledTimes(1);
  expect(native.requestSeekPreview.mock.calls[0][2]).toBe(28);
  await act(async () => { preview.request(238); old('obsolete'); });
  expect(preview.uri).toBe('two-forty');
  native.requestSeekPreview.mockResolvedValueOnce({uri: 'file:///frame', image: 'target'});
  await act(async () => { jest.advanceTimersByTime(50); });
  expect(preview.uri).toBe('target');
  await act(async () => preview.cancel());
  expect(preview.uri).toBe('target');
  await act(async () => { preview.request(239); jest.advanceTimersByTime(200); });
  expect(native.requestSeekPreview).toHaveBeenCalledTimes(2);
});

test('background decoding yields during buffering and seeks; old media cannot publish', async () => {
  let finish!: (uri: string) => void;
  native.previewIndex.mockResolvedValue([]);
  native.requestSeekPreview.mockReturnValueOnce(new Promise(resolve => { finish = uri => resolve({uri, image: uri}); }));
  await act(async () => { tree = Renderer.create(<Player />); });
  await act(async () => { jest.advanceTimersByTime(3300); });
  expect(native.requestSeekPreview.mock.calls[0].slice(2)).toEqual([4, true]);
  await act(async () => tree.update(<Player stable={false} />));
  await act(async () => { finish('stale'); jest.advanceTimersByTime(24000); });
  expect(preview.uri).toBeUndefined();
  expect(native.requestSeekPreview).toHaveBeenCalledTimes(1);
  await act(async () => tree.update(<Player />));
  await act(async () => { preview.beginSeek(110); jest.advanceTimersByTime(24000); });
  expect(native.requestSeekPreview).toHaveBeenCalledTimes(1);
  await act(async () => { preview.observePosition(110.5); jest.advanceTimersByTime(12000); });
  expect(native.requestSeekPreview).toHaveBeenCalledTimes(2);
  await act(async () => { preview.request(100); jest.advanceTimersByTime(50); });
  await act(async () => tree.update(<Player id="another movie" />));
  expect(preview.uri).toBeUndefined();
});
