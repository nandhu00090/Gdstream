import React from 'react';
import {NativeModules} from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { usePlaybackSource, PLAYBACK_BUFFER_CONFIG } from '../playbackSession';

it('keeps the native source identical through metadata/UI updates and changes it only for explicit playback sessions', async () => {
  let source: ReturnType<typeof usePlaybackSource>;
  function Probe({ uri, identity }: { uri: string; identity: string | null }) {
    source = usePlaybackSource(uri, identity);
    return null;
  }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<Probe uri="http://localhost/disc.m2ts" identity="disc:1" />); });
  const original = source!;
  await act(async () => { renderer.update(<Probe uri="http://localhost/disc.m2ts?metadata=changed" identity="disc:1" />); });
  expect(source!).toBe(original);
  expect(source!.bufferConfig).toBe(PLAYBACK_BUFFER_CONFIG);
  expect(source!.bufferConfig.bufferForPlaybackMs).toBe(2000);
  await act(async () => { renderer.update(<Probe uri="http://localhost/episode2.m2ts" identity="episode2:1" />); });
  expect(source!).not.toBe(original);
  expect(source!.uri).toBe('http://localhost/episode2.m2ts');
  await act(async () => renderer.unmount());
});

it.each([
  {uri: 'http://localhost/zip/disc/feature.m2ts', smallHeap: false, min: 9000, max: 18000},
  {uri: 'https://media.example/remux.mkv', smallHeap: false, min: 10000, max: 45000},
  {uri: 'http://localhost/zip/disc/feature.m2ts', smallHeap: true, min: 5000, max: 6000},
  {uri: 'https://media.example/remux.mkv', smallHeap: true, min: 5000, max: 6000},
])('keeps time thresholds ordered for $uri (small heap: $smallHeap)', async ({uri, smallHeap, min, max}) => {
  const previous = NativeModules.VideoPlayerManager;
  NativeModules.VideoPlayerManager = {useShortPlaybackBuffer: smallHeap};
  let config!: ReturnType<typeof usePlaybackSource>['bufferConfig'];
  function Probe() {
    config = usePlaybackSource(uri, 'playing').bufferConfig;
    return null;
  }
  let tree: ReactTestRenderer.ReactTestRenderer | undefined;
  try {
    await act(async () => { tree = ReactTestRenderer.create(<Probe />); });
    expect(config).toMatchObject({minBufferMs: min, maxBufferMs: max});
    expect(config.maxBufferMs).toBeGreaterThanOrEqual(config.minBufferMs);
    expect(config.minBufferMs).toBeGreaterThan(config.bufferForPlaybackAfterRebufferMs);
    expect(config.bufferForPlaybackAfterRebufferMs).toBeGreaterThan(config.bufferForPlaybackMs);
    expect(config.bufferForPlaybackMs).toBeGreaterThan(0);
  } finally {
    await act(async () => tree?.unmount());
    NativeModules.VideoPlayerManager = previous;
  }
});

it.each([
  ['remote', 'https://media.example/movie.mkv'],
  ['offline', 'file:///storage/emulated/0/Download/Onyx/offline.mp4'],
  ['archive', 'http://127.0.0.1:8000/zip/arc/show.mkv'],
  ['Blu-ray', 'http://127.0.0.1:8000/zip/bd/movie.m2ts'],
  ['DVD', 'http://127.0.0.1:8000/hls/dvd/dvd.m3u8'],
  ['Plex', 'https://direct.example/library/parts/345/987/movie.mkv'],
])('retains the original %s media and progress owner while inspecting a different item', async (kind, link) => {
  const file = {name: 'A.S01E01.mkv', link, plex: kind === 'Plex' ? {id: '123', offset: 24000} : undefined};
  const session = {file, path: '/shows/A/', show: 'A', seasons: [], season: null,
    listKey: 'A', siblings: [file], editions: [file]} satisfies import('../watchPresentation').WatchSession<typeof file, number>;
  const timeline = jest.fn();
  const tracks = ['Tamil', 'English'];
  let source!: ReturnType<typeof usePlaybackSource>;
  function Probe({inspecting}: {inspecting: string}) {
    source = usePlaybackSource(session.file.link, 'session-A', false, session.file.plex?.offset);
    React.useEffect(() => {
      timeline(session.file.plex?.id || session.path + session.file.name, session.show, tracks, inspecting);
    }, [inspecting]);
    return null;
  }
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { tree = ReactTestRenderer.create(<Probe inspecting="A"/>); });
  const original = source;
  await act(async () => tree.update(<Probe inspecting="B"/>));
  expect(source).toBe(original);
  expect(source.uri).toBe(link);
  expect(JSON.stringify(source)).not.toMatch(/token|transcode|authorization/i);
  expect(timeline).toHaveBeenLastCalledWith(kind === 'Plex' ? '123' : '/shows/A/A.S01E01.mkv', 'A', tracks, 'B');
  if (kind === 'Plex') expect(source.startPosition).toBe(24000);
  await act(async () => tree.unmount());
});
