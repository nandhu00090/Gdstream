import React from 'react';
import {NativeModules} from 'react-native';
import Renderer, {act} from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {connect, createPin, discover, loadAccount, saveAccount, servers, waitForPin} from '../src/services/plex/client';
import {Library, cardInfo, mapItem, type Item} from '../src/services/plex/library';
import {usePlex, type PlexState} from '../src/services/plex/usePlex';
import {redactLog} from '../src/utils/debugMode';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn(),
}));
const http = jest.fn();
const original = globalThis.fetch;
const client = 'test-client';
const account = 'account-fixture';
const serverToken = 'resource-fixture';
const direct = 'https://nas.invalid:32400';
const relay = 'https://relay.invalid';
const resource = {provides: 'server', owned: false, name: 'Shared', clientIdentifier: 'server',
  accessToken: serverToken, connections: [{uri: relay, relay: true}, {uri: 'http://nas.invalid'}, {uri: direct}]};
const server = servers([resource])[0];
const sections = [{type: 'movie', key: '1', title: 'Film'}, {type: 'movie', key: '2', title: 'Film HD'},
  {type: 'show', key: '3', title: 'TV'}] as const;
const directory = {MediaContainer: {Directory: [...sections, {type: 'artist', key: '4'}, {type: 'photo', key: '5'}]}};
const session = {server, client, sections: [...sections], relay: false, origin: direct};
const signal = new AbortController().signal;
const response = (result: unknown) => http.mockResolvedValueOnce({ok: true, json: async () => result});
const vault = {selectPlexServer: jest.fn(), plexClientId: jest.fn(async () => client),
  encryptSession: jest.fn(async () => 'enc:v1:opaque'), decryptSession: jest.fn()};
const priorVault = NativeModules.SecurityVault;
beforeEach(() => {
  jest.clearAllMocks();
  http.mockReset();
  globalThis.fetch = http;
  NativeModules.SecurityVault = vault;
});
afterEach(() => {
  jest.useRealTimers();
  globalThis.fetch = original;
  NativeModules.SecurityVault = priorVault;
});

it('requests a short link PIN, polls until approved and keeps the strong browser code intact', async () => {
  jest.useFakeTimers();
  response({id: 42, code: 'ABCD', expiresIn: 30});
  response({authToken: null});
  response({authToken: account});
  const pin = await createPin(client, signal);
  expect(pin).toMatchObject({code: 'ABCD', url: 'https://plex.tv/link'});
  expect(http.mock.calls[0][1]).toMatchObject({method: 'POST', headers: {'X-Plex-Client-Identifier': client,
    'X-Plex-Product': 'Onyx', 'X-Plex-Platform': 'Android', 'X-Plex-Version': '2.1.0-plex.2', Accept: 'application/json'}});
  const waiting = waitForPin(client, pin, signal);
  await jest.advanceTimersByTimeAsync(4001);
  await expect(waiting).resolves.toBe(account);
  expect(http.mock.calls[2][0]).toBe('https://plex.tv/api/v2/pins/42');
  response({id: 43, code: 'strongCode'});
  expect((await createPin(client, signal, true)).url).toContain('code=strongCode');
  expect(http.mock.calls[3][0]).toBe('https://plex.tv/api/v2/pins?strong=true');
});

it('stops polling after cancellation or expiry', async () => {
  const job = new AbortController();
  const pin = {id: 10, code: 'ABCD', url: '', expires: Date.now() + 10000};
  const waiting = waitForPin(client, pin, job.signal);
  job.abort();
  await expect(waiting).rejects.toThrow('cancelled');
  await expect(waitForPin(client, {...pin, expires: 0}, signal)).rejects.toThrow('expired');
  expect(http).not.toHaveBeenCalled();
});

it('discovers shared and owned servers, probes direct HTTPS first and filters out music and pictures', async () => {
  response({username: 'user'});
  response([resource, {...resource, clientIdentifier: 'mine', owned: true}, {...resource, provides: 'player'}]);
  const linked = await discover(client, account, signal);
  expect(linked.servers.map(s => s.owned)).toEqual([false, true]);
  expect(http.mock.calls[1][1].headers['X-Plex-Token']).toBe(account);
  http.mockRejectedValueOnce(new Error());
  response(directory);
  const result = await connect(client, server, signal);
  expect(result).toMatchObject({relay: true, origin: relay, sections});
  expect(http.mock.calls.slice(2).map(c => c[0])).toEqual([direct + '/library/sections', relay + '/library/sections']);
  expect(http.mock.calls[2][1].headers['X-Plex-Token']).toBe(serverToken);
  expect(http.mock.calls[3][1].headers['X-Plex-Token']).toBe(serverToken);
});

it('persists only sealed credentials and redacts header, query, JSON and nested diagnostics', async () => {
  const linked = {authToken: account, username: 'user', servers: [server]};
  await saveAccount('profile', linked);
  expect(AsyncStorage.setItem).toHaveBeenCalledWith('onyx.plex.v1.profile', 'enc:v1:opaque');
  (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('enc:v1:opaque');
  vault.decryptSession.mockResolvedValueOnce(JSON.stringify(linked));
  await expect(loadAccount('profile')).resolves.toEqual(linked);
  for (const text of ['X-Plex-Token: fixture', '?x-plex-token=fixture', '{"authToken":"fixture"}',
    '{"accessToken":"fixture"}', JSON.stringify('{"X-Plex-Token":"fixture"}')]) {
    expect(redactLog(text)).not.toContain('fixture');
  }
});

it('maps rich metadata and only plays original parts, keeping credentials out of all media URLs', () => {
  const row: Item = {ratingKey: '8', title: 'Film', type: 'movie', year: 2026, summary: 'Story', audienceRating: 8,
    Genre: [{tag: 'Drama'}], Director: [{tag: 'Jane'}], Role: [{tag: 'Sam', thumb: '/library/metadata/8/thumb'}],
    thumb: '/library/metadata/8/thumb', art: '/library/metadata/8/art', duration: 120000, viewOffset: 30000,
    Media: [{videoResolution: '4k', videoCodec: 'hevc', audioCodec: 'truehd', audioChannels: 8,
      Part: [{key: '/library/parts/10/1/file.mkv', size: 900, Stream: [{streamType: 1, displayTitle: '4K HDR'},
        {streamType: 3, key: '/library/streams/40', codec: 'srt', language: 'Tamil'}, {streamType: 3, codec: 'pgs'}]}]}]};
  const file = mapItem(direct, row);
  expect(file).toMatchObject({link: direct + '/library/parts/10/1/file.mkv', size: 900,
    metadata: {director: 'Jane', overview: 'Story', cast: [{profileUrl: direct + row.thumb}], runtimeMinutes: 2, voteAverage: 8},
    mediaInfo: {resolution: '4K', hasHDR: true, audioChannels: 8}, plex: {offset: 30000,
      subtitles: [{path: '/library/streams/40', name: 'Tamil'}]}});
  for (const key of ['//evil.invalid', '/library/parts/../video', '/video/:/transcode', '/library/parts/1?X-Plex-Token=fixture'])
    expect(mapItem(direct, {...row, Media: [{Part: [{key}]}]}).link).toBe('');
});

it('combines selected libraries lazily, coalesces page requests and follows a season boundary', async () => {
  const library = new Library(session);
  expect(http).not.toHaveBeenCalled();
  const send = (...Metadata: Partial<Item>[]) => response({MediaContainer: {Metadata}});
  send({type: 'movie', ratingKey: '10'});
  send({type: 'movie', ratingKey: '20'});
  const [page] = await Promise.all([library.page('movie'), library.page('movie')]);
  expect(page.items.map(i => i.ratingKey)).toEqual(['10', '20']);
  expect(http).toHaveBeenCalledTimes(2);
  expect(http.mock.calls[0][1].headers).toMatchObject({'X-Plex-Container-Start': '0', 'X-Plex-Container-Size': '40'});
  const ep: Item = {title: 'Finale', type: 'episode', ratingKey: '4', parentIndex: 1, parentRatingKey: '3', grandparentRatingKey: '2'};
  send(ep);
  send({type: 'season', index: 2, ratingKey: '5'});
  send({...ep, ratingKey: '6'});
  send({...ep, ratingKey: '6'});
  expect((await library.next(ep))?.ratingKey).toBe('6');
  library.dispose();
  await expect(library.search('title')).rejects.toThrow('Cancelled');
});

it('starts on Drive without NAS requests, switches to a server on demand, restores Drive and disconnects', async () => {
  let current!: PlexState;
  function Probe() { current = usePlex('profile'); return null; }
  let root!: Renderer.ReactTestRenderer;
  await act(async () => { root = Renderer.create(<Probe/>); });
  expect(current.library).toBeUndefined();
  expect(http).not.toHaveBeenCalled();
  response(directory);
  await act(async () => current.select(server));
  expect(current.library?.session.origin).toBe(direct);
  expect(vault.selectPlexServer).toHaveBeenCalledWith(direct, serverToken, client);
  expect(http).toHaveBeenCalledTimes(1);
  await act(async () => current.drive());
  expect(current.library).toBeUndefined();
  expect(vault.selectPlexServer).toHaveBeenLastCalledWith(null, null, null);
  await act(async () => current.drive(true));
  expect(AsyncStorage.removeItem).toHaveBeenCalledWith('onyx.plex.v1.profile');
  await act(async () => root.unmount());
});

it('uses the Plex home.continue hub, respects selected sections and reports progress to Plex only', async () => {
  const movie = {type: 'movie', title: 'Film', ratingKey: '1', librarySectionID: 1, viewOffset: 84500} as const;
  const library = new Library(session);
  response({MediaContainer: {Metadata: [movie]}});
  response({MediaContainer: {Hub: [{hubIdentifier: 'home.continue', Metadata: [movie, {...movie, ratingKey: '2', librarySectionID: 6}]}]}});
  expect((await library.home()).resume).toEqual([movie]);
  const file = mapItem(direct, movie);
  expect(file.plex.offset).toBe(84500);
  response({});
  response({});
  library.progress(file, 85, 1000, false);
  library.progress(file, 86, 1000, false);
  library.progress(file, 87, 1000, true);
  expect(http).toHaveBeenCalledTimes(4);
  expect(http.mock.calls[3][0]).toContain('state=stopped&time=87000');
  expect(http.mock.calls[3][1].headers['X-Plex-Token']).toBe(serverToken);
  library.dispose();
});

it('merges 40 newest titles across libraries lazily and skips collections, duplicates and exhausted sections', async () => {
  const library = new Library(session);
  const movie = (id: number) => ({ratingKey: String(id), title: 'Movie ' + id, type: 'movie', addedAt: 200 - id});
  const container = (Metadata: object[], totalSize = Metadata.length) => response({MediaContainer: {Metadata, totalSize}});
  container(Array.from({length: 40}, (_, i) => movie(i + 1)), 41);
  container([movie(0), movie(1), {...movie(44), type: 'collection'}, movie(45)]);
  container([{...movie(46), type: 'show'}]);
  const first = await library.page('all');
  expect(first.items.map(r => r.ratingKey)).toEqual(Array.from({length: 40}, (_, i) => String(i)));
  expect(first.more).toBe(true);
  expect(http.mock.calls.map(([url]) => url)).toEqual(sections.map(s => direct + '/library/sections/' +
    s.key + '/all?type=' + (s.type === 'movie' ? 1 : 2) + '&sort=addedAt:desc'));
  container([movie(41)], 41);
  const last = await library.page('all', first);
  expect(last.items.slice(40).map(r => r.ratingKey)).toEqual(['40', '41', '45', '46']);
  expect(last.more).toBe(false);
  expect(http).toHaveBeenCalledTimes(4);
  expect(http.mock.calls[3][1].headers).toMatchObject({'X-Plex-Container-Start': '40', 'X-Plex-Container-Size': '40'});
  expect((await library.page('movie', undefined, '2')).items.map(r => r.ratingKey)).toEqual(['0', '1', '45']);
  expect((await library.page('show')).items.map(r => r.ratingKey)).toEqual(['46']);
  expect(http).toHaveBeenCalledTimes(4);
});

it('advances by raw server counts even when a short page includes collection containers', async () => {
  const library = new Library(session);
  response({MediaContainer: {Metadata: [{ratingKey: '7', type: 'collection'}, {ratingKey: '8', type: 'movie'}], totalSize: 3}});
  const page = await library.page('movie', undefined, '2');
  expect(page.more).toBe(true);
  response({MediaContainer: {Metadata: [{ratingKey: '9', type: 'movie'}], totalSize: 3}});
  const next = await library.page('movie', page, '2');
  expect(http.mock.calls[1][1].headers['X-Plex-Container-Start']).toBe('2');
  expect(next.items.map(i => i.ratingKey)).toEqual(['8','9']);
  expect(next.more).toBe(false);
});

it('uses safe Plex hero art, falls back to thumbs, and opens the show for recent seasons and episodes', () => {
  const season: Item = {ratingKey: '19', type: 'season', index: 1, title: 'Season 1', parentTitle: 'Orbit',
    parentRatingKey: '8', thumb: '/library/metadata/19/thumb', art: '/library/metadata/19/art'};
  const episode: Item = {ratingKey: '20', type: 'episode', title: 'Pilot', grandparentTitle: 'Orbit',
    grandparentRatingKey: '8', parentRatingKey: '19', parentIndex: 1, index: 1, grandparentArt: '/library/metadata/8/art'};
  expect(mapItem(direct, season).metadata.backdrop).toBe(direct + season.art);
  expect(mapItem(direct, {...season, art: undefined}).metadata.backdrop).toBe(direct + season.thumb);
  expect(mapItem(direct, {...episode, art: 'https://untrusted.invalid/art'}).metadata.backdrop).toBe(direct + episode.grandparentArt);
  const details = {title: 'Orbit', type: 'show', ratingKey: '8'};
  expect(cardInfo(season)).toMatchObject({title: 'Orbit', subtitle: 'Season 1', details});
  expect(cardInfo(episode)).toMatchObject({title: 'Orbit', subtitle: 'S1 • E1', details});
  expect(mapItem(direct, episode).plex.id).toBe('20');
});
