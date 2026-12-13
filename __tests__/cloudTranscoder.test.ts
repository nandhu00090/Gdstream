import {NativeModules, ToastAndroid} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {CloudPlayback, eligibleStream, audioOrdinal} from '../src/player/cloudPlayback';
import {PlayerValue} from '../src/player/playerValue';
import {
  checkTranscoderHealth, configured, defaultTranscoder, loadTranscoderSettings,
  saveTranscoderSettings, startTranscodeSession, stopTranscodeSession,
} from '../src/services/cloudTranscoder';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    getItem: async (key: string) => store.get(key) ?? null,
    setItem: async (key: string, value: string) => { store.set(key, value); },
    clear: async () => store.clear(),
  };
});

const baseUrl = 'https://cloud.example';
const apiKey = 'test ' + 'key';
const settings = {baseUrl, apiKey, enabled: true};
const direct = {uri: 'https://video.example/movie.mkv', headers: {Authorization: 'Bearer example'}};
const start = {baseUrl, apiKey, sourceUrl: direct.uri, headers: direct.headers,
  startTime: 120, audioIndex: 1, quality: '720p' as const};
const session = {sessionId: 'one', playlistUrl: '/hls/one/index.m3u8?key=scoped',
  quality: '720p', startTime: 120, encoder: 'libx264'};
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status});
const original = globalThis.fetch;
const network = jest.fn();
const flush = async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); };

beforeEach(async () => {
  await AsyncStorage.clear();
  network.mockReset();
  globalThis.fetch = network;
  jest.spyOn(ToastAndroid, 'show').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  delete NativeModules.VideoPlayerManager?.resolveCloudPlaybackUrl;
  globalThis.fetch = original;
});

test('device settings default off and persist locally, incomplete settings cannot start', async () => {
  expect(await loadTranscoderSettings()).toEqual({...defaultTranscoder, enabled: false, apiKey: ''});
  expect(configured(defaultTranscoder)).toBe(false);
  expect(configured({...settings, baseUrl: ''})).toBe(false);
  await saveTranscoderSettings(settings);
  expect(await loadTranscoderSettings()).toEqual(settings);
});

test('health, scoped playback URL, upstream headers and authenticated teardown', async () => {
  const health = {status: 'ok', mode: 'cpu', nvenc: false, activeSessions: 0};
  network.mockResolvedValueOnce(response(health)).mockResolvedValueOnce(response(session))
    .mockResolvedValueOnce(response({})).mockResolvedValueOnce(response({...session, playlistUrl: baseUrl + session.playlistUrl}));
  expect(await checkTranscoderHealth(baseUrl + '/', apiKey)).toEqual(health);
  expect(network).toHaveBeenCalledWith(baseUrl + '/health', expect.objectContaining({
    method: 'GET', headers: {'X-Onyx-Key': apiKey},
  }));
  const result = await startTranscodeSession(start);
  expect(result.playlistUrl).toBe(baseUrl + session.playlistUrl);
  const [url, post] = network.mock.calls[1];
  expect(url).toBe(baseUrl + '/sessions');
  expect(post.headers).toEqual({'Content-Type': 'application/json', 'X-Onyx-Key': apiKey, 'X-Onyx-Signed-Playlist': '1'});
  expect(post.method).toBe('POST');
  expect(JSON.parse(post.body)).toEqual({sourceUrl: direct.uri, headers: direct.headers, quality: '720p', startTime: 120, audioIndex: 1});
  await stopTranscodeSession(baseUrl, apiKey, 'one');
  expect(network).toHaveBeenLastCalledWith(baseUrl + '/sessions/one', expect.objectContaining({
    method: 'DELETE', headers: {'X-Onyx-Key': apiKey},
  }));
  expect((await startTranscodeSession(start)).playlistUrl).toBe(result.playlistUrl);
});

test('clear sanitized errors, reject foreign manifests, ignore cleanup failures', async () => {
  network.mockResolvedValueOnce(response({}, 401)).mockRejectedValueOnce(new Error('private'))
    .mockResolvedValueOnce(response({...session, playlistUrl: 'https://other.example' + session.playlistUrl}))
    .mockRejectedValue(new Error('unavailable'));
  await expect(checkTranscoderHealth(baseUrl, apiKey)).rejects.toThrow('401');
  await expect(startTranscodeSession(start)).rejects.toThrow('Cannot reach');
  await expect(startTranscodeSession(start)).rejects.toThrow('Invalid transcoder playlist');
  await expect(stopTranscodeSession(baseUrl, apiKey, 'one')).resolves.toBeUndefined();
  await expect(checkTranscoderHealth('http://unsafe.example', apiKey)).rejects.toThrow('HTTPS');
});

test('exclude local files, offline, disc and archive proxies from quality selection', () => {
  for (const url of ['file:///movie.mp4', 'content://movie', '/storage/file.mkv', 'http://localhost:8080/zip/a',
    'http://127.0.0.1:1234/hls/entry', 'https://cdn.example/video.iso?x=1', 'https://cdn.example/a.rar']) {
    expect(eligibleStream(url)).toBe(false);
  }
  for (const file of [{_localDownload: true}, {isZipEntry: true}, {archiveFormat: 'ISO'}, {archiveEntryPath: 'a.mkv'}]) {
    expect(eligibleStream(direct.uri, file)).toBe(false);
  }
  expect(eligibleStream(direct.uri)).toBe(true);
  expect(audioOrdinal([{index: 5}, {index: 9}], {type: 'index', value: '9'})).toBe(1);
});

test('protected library without a redirect uses fresh auth on start and out-of-buffer seek', async () => {
  await saveTranscoderSettings(settings);
  NativeModules.VideoPlayerManager ??= {};
  NativeModules.VideoPlayerManager.resolveCloudPlaybackUrl = jest.fn().mockRejectedValue(new Error('No signed media redirect'));
  const uri = 'https://library.example:443/0:/Cinema/Movie%201.mkv';
  const headers = {authorization: 'Bearer stale', Cookie: 'stream=example', 'User-Agent': 'Onyx', Range: 'bytes=0-0'};
  let idToken = 'current';
  const controller = new CloudPlayback({uri, headers}, new PlayerValue(120),
    () => ({baseUrl: 'https://LIBRARY.example/', idToken}));
  await controller.mount();
  network.mockResolvedValueOnce(response(session)).mockResolvedValueOnce(response({}))
    .mockResolvedValueOnce(response({...session, startTime: 48})).mockResolvedValueOnce(response({}));
  controller.select('720p', 1);
  await flush();
  expect(controller.state.current.session?.quality).toBe('720p');
  idToken = 'renewed';
  controller.seek(48, jest.fn());
  await flush();
  const posts = network.mock.calls.filter(([, init]) => init.method === 'POST');
  expect(posts).toHaveLength(2);
  for (const [i, [url, post]] of posts.entries()) {
    expect(url).toBe(baseUrl + '/sessions');
    expect(JSON.parse(post.body)).toEqual({sourceUrl: uri, quality: '720p', startTime: i ? 48 : 120, audioIndex: 1,
      headers: {Authorization: i ? 'Bearer renewed' : 'Bearer current', Cookie: 'stream=example', 'User-Agent': 'Onyx'}});
  }
  expect(ToastAndroid.show).not.toHaveBeenCalled();
  controller.dispose();
});

test.each(['https://library.example.other/video', 'https://library.example:444/video', 'http://library.example/video'])(
  'does not attach library credentials to %s', async uri => {
    await saveTranscoderSettings(settings);
    const controller = new CloudPlayback({uri}, new PlayerValue(120),
      () => ({baseUrl: 'https://library.example', idToken: 'private'}));
    await controller.mount();
    network.mockResolvedValueOnce(response({}, 502));
    controller.select('720p', 0);
    await flush();
    expect(JSON.parse(network.mock.calls[0][1].body).headers).toEqual({'User-Agent': 'GDStream'});
  });

test('local and virtual inputs cannot start sessions, including a resolver returning loopback', async () => {
  await saveTranscoderSettings(settings);
  NativeModules.VideoPlayerManager ??= {};
  const loopback = 'http://127.0.0.1:9000/zip/ze_1/file.mkv';
  NativeModules.VideoPlayerManager.resolveCloudPlaybackUrl = jest.fn().mockResolvedValue(loopback);
  for (const uri of [loopback, 'http://localhost/media', 'http://[::1]/video', 'content://movie', 'file:///movie',
    'ftp://library/movie', 'https://cdn.example/file.zip', direct.uri]) {
    const controller = new CloudPlayback({uri}, new PlayerValue(0));
    await controller.mount();
    controller.select('720p', 0);
    await flush();
    expect(controller.state.current.session).toBeUndefined();
  }
  expect(network).not.toHaveBeenCalled();
});

test('a signed redirect never receives the library token or upstream cookies', async () => {
  await saveTranscoderSettings(settings);
  NativeModules.VideoPlayerManager ??= {};
  const signed = 'https://cdn.example/signed?signature=sample';
  NativeModules.VideoPlayerManager.resolveCloudPlaybackUrl = jest.fn().mockResolvedValue(signed);
  const controller = new CloudPlayback({...direct, headers: {...direct.headers, Cookie: 'private'}}, new PlayerValue(120),
    () => ({baseUrl: 'https://video.example', idToken: 'private'}));
  await controller.mount();
  network.mockResolvedValueOnce(response(session)).mockResolvedValueOnce(response({}));
  controller.select('720p', 0);
  await flush();
  expect(JSON.parse(network.mock.calls[0][1].body)).toEqual({
    sourceUrl: signed, startTime: 120, audioIndex: 0, quality: '720p',
  });
  controller.dispose();
});

test('session errors never display credentials from the response', async () => {
  await saveTranscoderSettings(settings);
  const controller = new CloudPlayback(direct, new PlayerValue(120));
  await controller.mount();
  network.mockResolvedValueOnce(response({detail: 'Bearer example and Cookie: private'}, 502));
  controller.select('720p', 0);
  await flush();
  expect(ToastAndroid.show).toHaveBeenCalledWith('Transcoder error (502). Using Original.', expect.anything());
});

test('cloud seeks translate within the buffer and replace outside it, restoring movie time on error', async () => {
  await saveTranscoderSettings(settings);
  const clock = new PlayerValue(120);
  const controller = new CloudPlayback(direct, clock);
  await controller.mount();
  network.mockResolvedValueOnce(response(session)).mockResolvedValueOnce(response({}))
    .mockResolvedValueOnce(response({...session, startTime: 50})).mockResolvedValueOnce(response({}))
    .mockResolvedValueOnce(response({}, 401));
  controller.select('720p', 1);
  expect(controller.state.current.pending).toBe('720p');
  await flush();
  expect(controller.progress(6, 12)).toBe(126);
  const seek = jest.fn();
  controller.seek(130, seek);
  expect(seek).toHaveBeenCalledWith(10);
  controller.seek(50, seek);
  await flush();
  expect(network.mock.calls[1][1].method).toBe('DELETE');
  expect(JSON.parse(network.mock.calls[2][1].body)).toMatchObject({startTime: 50, audioIndex: 1});
  expect(controller.progress(4, 10)).toBe(54);
  controller.seek(800, seek);
  await flush();
  expect(controller.state.current.restoreAt).toBe(800);
  expect(controller.state.current.session).toBeUndefined();
  expect(ToastAndroid.show).toHaveBeenCalledWith(expect.stringContaining('401'), expect.anything());
  controller.dispose();
});

test('a player closed before the POST resolves deletes the late session', async () => {
  await saveTranscoderSettings(settings);
  const controller = new CloudPlayback(direct, new PlayerValue(120));
  await controller.mount();
  let finish!: (res: Response) => void;
  network.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(response({}));
  controller.select('720p', 1);
  await flush();
  controller.dispose();
  finish(response(session));
  await flush();
  expect(network).toHaveBeenLastCalledWith(baseUrl + '/sessions/one', expect.objectContaining({method: 'DELETE'}));
  expect(controller.state.current.session).toBeUndefined();
});
