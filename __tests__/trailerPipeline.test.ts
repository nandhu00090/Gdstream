import {extractTrailer, mirrorIds, orderTrailerCandidates, resolveTrailerLanguage} from '../src/trailers/trailerPipeline';

const id = 'aaaaaaaaaaa', second = 'bbbbbbbbbbb', mirror = 'ccccccccccc';
const query = {ids: [id, second], title: 'Example Film', year: '2026', language: 'Tamil'};
const cdn = 'https://rr1.googlevideo.com/videoplayback?itag=';
const denied = {playabilityStatus: {status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age'}};
const blocked = {playabilityStatus: {status: 'UNPLAYABLE', reason: 'Playback unavailable'}};
const video = (height: number) => ({url: cdn + height, width: height * 16 / 9, height,
  mimeType: 'video/webm; codecs="vp9"', fps: 60, qualityLabel: height + 'p60'});
const audio = (bitrate: number) => ({url: cdn + bitrate, mimeType: 'audio/webm; codecs="opus"', bitrate});
const ok = (videoId: string, height = 2160) => ({
  videoDetails: {videoId, lengthSeconds: '148'}, playabilityStatus: {status: 'OK', playableInEmbed: true},
  streamingData: {adaptiveFormats: [video(height), audio(64000), audio(160000)]},
});
const render = (videoId: string, title: string, channel = 'Sun TV') => ({
  videoRenderer: {videoId, title: {runs: [{text: title}]}, ownerText: {runs: [{text: channel}]}, ownerBadges: [{metadataBadgeRenderer: {style: 'BADGE_STYLE_TYPE_VERIFIED'}}]},
});
const official = 'Example Film (2026) Tamil Official Trailer';
const results = {contents: [render(second, official), render(mirror, official)]};
const log = jest.fn();
beforeEach(() => log.mockClear());

test('retains green-band trailers, teasers and red-band alternates in that order', () => {
  const queue = orderTrailerCandidates([{key: id, name: 'Official Trailer – RED BAND', official: true, type: 'Trailer'},
    {key: second, type: 'Teaser'}, {key: mirror, name: 'Theatrical Trailer', type: 'Trailer'}, {key: 'bad-id'}]);
  expect(queue.map(c => c.key)).toEqual([mirror, second, id]);
});

test('tries compatible clients for missing direct formats, pairs 4K with the highest default-language audio and its headers', async () => {
  const request = jest.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({
    ...ok(id), streamingData: {adaptiveFormats: [{...video(2160), url: undefined, signatureCipher: 'unusable'}]},
  }).mockResolvedValue(ok(id));
  const r = await extractTrailer(id, log, undefined, request);
  expect(request.mock.calls.map(call => call[1].clientName)).toEqual(['ANDROID_VR', 'IOS', 'TVHTML5_SIMPLY_EMBEDDED_PLAYER']);
  expect(r).toMatchObject({status: 'OK', durationSeconds: 148, streams: [{quality: 'hd2160', videoUrl: cdn + 2160,
    audioUrl: cdn + 160000, width: 3840, height: 2160, fps: 60, headers: {'User-Agent': expect.any(String)}}]});
  expect(log.mock.calls[log.mock.calls.length - 1]?.[1]).toContain('max=2160');
});

test('uses a muxed stream when adaptive tracks are missing audio', async () => {
  const data = {...ok(id), streamingData: {adaptiveFormats: [video(2160)], formats: [video(720)]}};
  const r = await extractTrailer(id, log, undefined, jest.fn().mockResolvedValue(data));
  expect(r.streams.map(s => [s.quality, s.audioUrl])).toEqual([['hd720', undefined]]);
});

test.each([denied, {...ok(id), playabilityStatus: {status: 'OK', playableInEmbed: false}}])('an explicit access restriction advances to the next candidate for that language', async restriction => {
  const request = jest.fn().mockResolvedValueOnce(restriction).mockResolvedValueOnce(ok(second));
  expect(await resolveTrailerLanguage(query, log, undefined, request)).toMatchObject({engine: 'native', videoId: second});
  expect(request.mock.calls.map(args => args[2].videoId)).toEqual([id, second]);
});

test('exhausts the language queue before searching for up to two matching studio mirrors', async () => {
  const request = jest.fn().mockResolvedValueOnce(denied).mockResolvedValueOnce(blocked).mockResolvedValueOnce(results).mockResolvedValueOnce(ok(mirror));
  expect(await resolveTrailerLanguage(query, log, undefined, request)).toMatchObject({engine: 'native', videoId: mirror});
  expect(request.mock.calls.map(args => args[0])).toEqual(['player','player','search','player']);
  expect(request.mock.calls[2][2].query).toBe('Example Film 2026 Tamil Official Trailer');
  expect(log).toHaveBeenCalledWith('TRAILER_MIRROR_SEARCH', expect.stringContaining('matches=1'));
});

test('rejects mismatched languages, shorts, reactions, fan channels, sequels, red-band clips and duplicate results', () => {
  const invalid = ['Example Film Hindi Official Trailer', official + ' Reaction', official + ' #Shorts', official + ' Red Band',
    'Example Film 2 Tamil Official Trailer', official.replace('2026','2023')];
  expect(mirrorIds({contents: [...invalid.map(name => render('xxxxxxxxxxx', name)), render('yyyyyyyyyyy', official, 'Fan Films'),
    ...results.contents, render(mirror, official), render('ddddddddddd', official), render('eeeeeeeeeee', official)]}, query)).toEqual([mirror, 'ddddddddddd']);
});

test('restricted card requires confirmed denials for all discovered candidates and mirrors', async () => {
  const request = jest.fn().mockResolvedValueOnce(denied).mockResolvedValueOnce(blocked).mockResolvedValueOnce(results).mockResolvedValueOnce(denied);
  expect(await resolveTrailerLanguage(query, log, undefined, request)).toEqual({engine: 'restricted', videoId: id});
});

test('missing stream data, search failures and a sign-in challenge use the WebView safety net', async () => {
  const network = jest.fn().mockRejectedValue(new Error('offline'));
  expect(await resolveTrailerLanguage(query, log, undefined, network)).toEqual({engine: 'web', videoId: id});
  expect(network).toHaveBeenCalledTimes(3);
  const searchFailure = jest.fn().mockResolvedValueOnce(denied).mockResolvedValueOnce(blocked).mockRejectedValueOnce(new Error('search timeout'));
  expect(await resolveTrailerLanguage(query, log, undefined, searchFailure)).toEqual({engine: 'web', videoId: id});
  const challenge = jest.fn().mockResolvedValue({playabilityStatus: {status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you are not a bot'}});
  expect(await resolveTrailerLanguage(query, log, undefined, challenge)).toEqual({engine: 'web', videoId: id});
  expect(challenge).toHaveBeenCalledTimes(1);
});

test('a locked 4K selection uses an exact match from another client, or hands off to WebView', async () => {
  const q = {...query, quality: 'hd2160'};
  const low = jest.fn().mockResolvedValue(ok(id,1080));
  expect(await resolveTrailerLanguage(q, log, undefined, low)).toEqual({engine: 'web', videoId: id});
  const high = jest.fn().mockResolvedValueOnce(ok(id,1080)).mockResolvedValueOnce(ok(id));
  expect(await resolveTrailerLanguage(q, log, undefined, high)).toMatchObject({engine: 'native', streams: [{quality: 'hd2160'}, {quality: 'hd1080'}]});
});

test('a WebView-confirmed denial cannot select the same candidate or mirror again', async () => {
  const request = jest.fn().mockResolvedValueOnce(blocked).mockResolvedValueOnce({contents: [render(id, official), render(mirror, official)]});
  expect(await resolveTrailerLanguage({...query, excluded: [id, mirror]}, log, undefined, request)).toEqual({engine: 'restricted', videoId: id});
  expect(request.mock.calls.map(c => c[2].videoId || 'search')).toEqual([second, 'search']);
});

test('cancelled language requests stop before resolving another candidate', async () => {
  const controller = new AbortController();
  const request = jest.fn(async () => { controller.abort(); return denied; });
  await expect(resolveTrailerLanguage(query, log, controller.signal, request)).rejects.toThrow('Trailer closed');
  expect(request).toHaveBeenCalledTimes(1);
});

test('the dialog bridge delivers device-resolved streams only to the requesting language session', async () => {
  const {DeviceEventEmitter, NativeModules} = require('react-native');
  const {listenForTrailerRequests} = require('../src/trailers/trailerBridge');
  const old = NativeModules.SecurityVault;
  const vault = NativeModules.SecurityVault = {
    acknowledgeTrailerRequest: jest.fn(), completeTrailerRequest: jest.fn(), writeDebugLog: jest.fn(),
  };
  const savedFetch = globalThis.fetch;
  let finish!: () => void;
  const completed = new Promise<void>(r => { finish = r; });
  vault.completeTrailerRequest.mockImplementation(() => finish());
  const release = listenForTrailerRequests();
  try {
    let deliverStale!: (value: any) => void;
    const response = {ok: true, json: async () => ok(id)};
    const request = jest.fn().mockImplementationOnce(() => new Promise(r => { deliverStale = r; })).mockResolvedValue(response);
    globalThis.fetch = request;
    DeviceEventEmitter.emit('OnyxTrailerRequest', {...query, id: 'old', quality: 'hd2160'});
    DeviceEventEmitter.emit('OnyxTrailerRequest', {cancel: true, id: 'old'});
    DeviceEventEmitter.emit('OnyxTrailerRequest', {...query, id: 'active', quality: 'hd2160'});
    deliverStale(response);
    await completed;
    expect(request.mock.calls[0][0]).toBe('https://www.youtube.com/youtubei/v1/player');
    expect(request.mock.calls[0][1].signal.aborted).toBe(true);
    expect(vault.completeTrailerRequest).toHaveBeenCalledTimes(1);
    const [session, json] = vault.completeTrailerRequest.mock.calls[0];
    expect(session).toBe('active');
    expect(JSON.parse(json)).toMatchObject({engine: 'native', streams: [{quality: 'hd2160'}]});
  } finally {
    release();
    globalThis.fetch = savedFetch;
    NativeModules.SecurityVault = old;
  }
});

test('an unknown embed policy or denied HTTP request hands off to the WebView immediately', async () => {
  for (const request of [
    jest.fn().mockResolvedValue({...ok(id), playabilityStatus: {status: 'OK'}}),
    jest.fn().mockRejectedValue(new Error('HTTP 403')),
  ]) {
    expect(await resolveTrailerLanguage(query, log, undefined, request)).toEqual({engine: 'web', videoId: id});
    expect(request).toHaveBeenCalledTimes(1);
  }
});
