import {watchRecord} from '../continueWatching';
import {FlashList} from '@shopify/flash-list';
import {catalogRowMetrics} from '../src/components/catalogLayout';
import {writeDebugLog} from '../src/utils/debugMode';
import {onyxHaptics} from '../src/utils/onyxHaptics';
import {TMDB_IMAGES} from '../tmdbEndpoints';
import React from 'react';
import Renderer from 'react-test-renderer';
import { Image, Alert, PermissionsAndroid, AccessibilityInfo, ActivityIndicator, Animated, AppState, BackHandler, Keyboard, DeviceEventEmitter, LayoutAnimation, FlatList, Modal, Text, TextInput, Dimensions, NativeModules, PanResponder, Platform, ScrollView, StatusBar, StyleSheet, ToastAndroid, Vibration, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AuthenticatedApp } from '../App';
import {SafeAreaListener} from 'react-native-safe-area-context';
import {metadataCacheKey, parseMediaFilename} from '../mediaClassification';
import {HeroCarousel} from '../src/components/StudioRails';
import {GlassSurface} from '../src/components/GlassSurface';
import {dockClearance} from '../src/components/LiquidBottomBar';
import {DetailHeaderGlass} from '../src/components/DetailHeaderGlass';
import {HomeLogoDestination, homeHeaderInset, homeHeaderTop} from '../src/components/OnyxHeaderBrand';
import {ChoiceModal} from '../src/components/ChoiceModal';
import {DetailBackdrops} from '../src/components/DetailBackdrops';
import {StreamLoadingCover} from '../src/player/StreamLoadingCover';
import {episodeIdentity} from '../src/components/episodeMetadata';
import {MicroPill} from '../src/components/CatalogArt';
import {MediaSpecsCard, SpecReveal, SpecTile, specStyles} from '../src/components/MediaSpecs';
import {BitrateMeterBar, SeekBurstOverlay} from '../LoadingAnimations';
import DvdSubtitleOverlay from '../DvdSubtitleOverlay';

jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context')}));
jest.mock('react-native', () => {
  const rn = jest.requireActual('react-native');
  rn.Platform.OS = 'android';
  rn.NativeModules.OnyxHaptics = {tick: jest.fn(), impact: jest.fn(), confirm: jest.fn()};
  rn.NativeModules.SecurityVault = {
    getVaultConfig: jest.fn().mockResolvedValue({ baseUrl: 'https://library' }),
    securePostDirectory: jest.fn().mockResolvedValue(JSON.stringify({ data: { files: [
      { name: 'Example.2009.iso', size: '50000000000', id: 'outer', mimeType: 'application/octet-stream' },
    ] } })),
    listZipMediaEntries: jest.fn(),
    reregisterArchiveMember: jest.fn(),
    stopArchivePlayback: jest.fn().mockResolvedValue(true),
    getArchiveWatchAliases: jest.fn().mockResolvedValue(['inner', 'Example.2009 [Main Movie - 2h].m2ts', 'http://127.0.0.1:99/zip/inner/movie.m2ts']),
    writeDebugLog: jest.fn(),
    dvdPlaybackUrl: jest.fn(),
    dvdSubtitleTracks: jest.fn().mockResolvedValue([]),
    registerFolderSubtitles: jest.fn().mockResolvedValue(true),
  };
  rn.NativeModules.SecurityVault.prepareArchivePlayback = jest.fn().mockResolvedValue(true);
  rn.NativeModules.IntroSoundModule = {playIntroSound: jest.fn(), stopIntroSound: jest.fn(), exitAppCompletely: jest.fn()};
  rn.NativeModules.SubtitleFileModule = { pickAudioFile: jest.fn(), pickSubtitleFile: jest.fn() };
  rn.NativeModules.DownloadEngine = {
    getDownloads: jest.fn().mockResolvedValue([]), openDownloadFolder: jest.fn(),
    reconcileDownloads: jest.fn().mockResolvedValue(true),
    redownload: jest.fn().mockResolvedValue(true), removeMissingDownload: jest.fn().mockResolvedValue(true),
    pauseDownload: jest.fn(), resumeDownload: jest.fn(), deleteDownload: jest.fn(),
  };
  rn.NativeModules.MediaInfoModule = { inspectMedia: jest.fn() };
  rn.NativeModules.VideoPlayerManager = {
    getAllWatchProgress: jest.fn(),
    playVideo: jest.fn().mockResolvedValue(true),
    resetWindowBrightness: jest.fn(),
    setDvdDialogue: jest.fn(),
    setLiveCaptions: jest.fn(), captionModels: jest.fn(),
    getDeviceHdrCapabilities: jest.fn().mockResolvedValue({dv: true, hdr10: true, hdr10Plus: false, hlg: true}),
    setSystemVolume: jest.fn(),
    setPreferredHdrMode: jest.fn().mockResolvedValue(true),
    finishPlaybackHandoff: jest.fn().mockResolvedValue(true),
    removeWatchProgress: jest.fn().mockResolvedValue(true),
  };
  return rn;
});
// These catalog/player regressions exercise both legacy and profile namespaces independently
// of the authenticated launch flow. The profile UI integration tests mount the real gate.
jest.mock('../src/profiles/ui/ProfileExperience', () => ({
  ProfileExperience: ({children}: {children: Function}) => children({covered:false, openProfiles:jest.fn()}),
}));
jest.mock('react-native-orientation-locker', () => ({ lockToLandscape: jest.fn(), lockToPortrait: jest.fn() }));
jest.mock('react-native-vector-icons/Feather', () => 'Feather');
jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');
jest.mock('react-native-video', () => 'Video');
jest.mock('axios', () => ({ get: jest.fn().mockRejectedValue(new Error('offline')) }));
jest.mock('@react-native-async-storage/async-storage', () => {
  const values: Record<string, string> = {};
  const get = (key: string) => values[key] ?? null;
  return {
    getItem: jest.fn(async (key: string) => get(key)),
    getMany: jest.fn(async (keys: string[]) => Object.fromEntries(keys.map(key => [key, get(key)]))),
    setMany: jest.fn(async (rows: Record<string, string>) => { Object.assign(values, rows); }),
    setItem: jest.fn(async (key: string, value: string) => { values[key] = value; }),
    removeItem: jest.fn(async (key: string) => { delete values[key]; }),
    removeMany: jest.fn(async (keys: string[]) => keys.forEach(key => { delete values[key]; })),
    getAllKeys: jest.fn(async () => Object.keys(values)),
    clear: jest.fn(async () => Object.keys(values).forEach(key => { delete values[key]; })),
  };
});

function renderedText(node: any): string {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(renderedText).join(' ');
  return node?.children ? renderedText(node.children) : '';
}
let renderer: Renderer.ReactTestRenderer;
async function pressLabel(label: string) {
  let node = renderer.root.findAll(n => typeof n.type === 'string' && n.children.join('') === label)[0];
  if (!node) throw new Error('Missing control ' + label);
  while (typeof node.props.onPress !== 'function') node = node.parent!;
  await Renderer.act(async () => node.props.onPress());
}

async function refreshFromHub() {
  await pressControl('hdr_profile');
  await pressLabel('Sync Catalog');
}
async function submitSearch(text: string) {
  const field = renderer.root.findByType(TextInput);
  await Renderer.act(async () => {
    field.props.onChangeText(text);
    field.props.onSubmitEditing({nativeEvent: {text}});
  });
}
async function enableDebugMode() {
  const wasOpen = renderer.root.findByProps({focusId: 'hdr_search'}).props.accessibilityState.expanded;
  if (!wasOpen) await pressControl('hdr_search');
  await submitSearch('/settings/');
  if (!wasOpen) await pressControl('search_close');
}
async function openLogsShortcut() {
  await enableDebugMode();
  await Renderer.act(async () => renderer.root.findByProps({focusId: 'hdr_brand'}).props.onLongPress());
}
async function finishSpecsEntrance() {
  const sheet = renderer.root.findByProps({testID: 'swipe-sheet'});
  await Renderer.act(async () => sheet.props.onLayout({nativeEvent: {layout: {height: 520}}}));
  await Renderer.act(async () => { jest.advanceTimersByTime(300); });
}
async function settleDock() {
  await Renderer.act(async () => { jest.advanceTimersByTime(850); });
}
function watchGesture(id: string) {
  return renderer.root.find(node => node.props.gesture?.config?.withTestId === id).props.gesture.config;
}
async function firstFrame() {
  await Renderer.act(async () => renderer.root.findByType('Video' as any).props.onReadyForDisplay());
}
async function navigationFrame() {
  await Renderer.act(async () => { jest.advanceTimersByTime(17); });
}
async function pressControl(focusId: string) {
  await Renderer.act(async () => renderer.root.findByProps({focusId}).props.onPress());
  if (/^(?:f?card_|featured_details)/.test(focusId)) await navigationFrame();
}
async function landscapeLayout() {
  await Renderer.act(async () => {
    renderer.root.findByProps({testID: 'player-root'}).props.onLayout({nativeEvent: {layout: {width: 844, height: 390}}});
    jest.advanceTimersByTime(32);
  });
}
async function enterLandscape() {
  await pressControl('player_fullscreen');
  await landscapeLayout();
}
// Exercise Pressability's actual enabled state and responder dispatch on the mounted cell.
async function tapPosterNow(id: string, root = renderer.root) {
  const button = root.findByProps({focusId: id});
  const host = button.find(node => typeof node.type === 'string' && !!node.props.onResponderGrant);
  const event = {persist: () => {}, currentTarget: {measure: jest.fn()}, nativeEvent: {pageX: 12, pageY: 25}};
  expect(host.props.onStartShouldSetResponder(event)).toBe(true);
  await Renderer.act(async () => {
    host.props.onResponderGrant(event);
    host.props.onResponderRelease(event);
  });
}
async function tapPoster(id: string, root = renderer.root) {
  await tapPosterNow(id, root);
  if (/^(?:f?card_|featured_details)/.test(id)) await navigationFrame();
}

async function openDockFilters() {
  const track = renderer.root.findByProps({testID: 'dock-tabs'});
  if (renderer.root.findByProps({testID: 'dock-filter-slot'}).props.pointerEvents === 'none') {
    await Renderer.act(async () => track.props.onLayout({nativeEvent: {layout: {width: 360}}}));
    const touch = (x: number, time: number) => ({
      nativeEvent: {touches: [{pageX: x, pageY: 35}]},
      touchHistory: {numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: time,
        touchBank: [{touchActive: true, previousPageX: 100, currentPageX: x, previousPageY: 35, currentPageY: 35, currentTimeStamp: time}]},
    });
    const move = touch(136, 30);
    track.props.onStartShouldSetResponderCapture(touch(100, 1));
    expect(track.props.onMoveShouldSetResponderCapture(move)).toBe(true);
    await Renderer.act(async () => { track.props.onResponderGrant(move); track.props.onResponderRelease(move); });
  }
  await pressControl('dock_filter');
}
async function closeSpecs() {
  await pressControl('specs_close');
  await Renderer.act(async () => { jest.advanceTimersByTime(1200); });
}

const clearSource = jest.fn();
async function mount(onRender?: React.ProfilerOnRenderCallback, onLogout = jest.fn()) {
  const app = <AuthenticatedApp uid="test-user" onLogout={onLogout} />;
  await Renderer.act(async () => {
    renderer = Renderer.create(onRender ? <React.Profiler id="details" onRender={onRender}>{app}</React.Profiler> : app, {
      createNodeMock: element => element.type === 'Video' ? {setSource: clearSource, seek: jest.fn()} : null,
    });
  });
  await Renderer.act(async () => { jest.advanceTimersByTime(500); });
}
// Series classification can request IMDb suggestions in the background.
// AuthenticatedApp is mounted directly, outside the normal LoginGate.
jest.mock('../src/auth/tmdbSession', () => ({tmdbSession: () => ({token: 'fixture'})}));
const originalFetch = globalThis.fetch;
beforeEach(async () => {
  jest.useFakeTimers();
  // A stale-history fixture must not turn later fresh ISO plays into resumes.
  NativeModules.VideoPlayerManager.getAllWatchProgress.mockResolvedValue({times: {}, durations: {}});
  jest.spyOn(ToastAndroid, 'show').mockImplementation(() => {});
  let savedDebugMode = false;
  NativeModules.DebugClipboard = {
    getDebugModeEnabled: jest.fn(async () => savedDebugMode),
    setDebugModeEnabled: jest.fn(async (enabled: boolean) => {
      savedDebugMode = enabled;
      return enabled;
    }),
  };
  await AsyncStorage.clear();
  await AsyncStorage.setItem(metadataCacheKey(parseMediaFilename('Example.2009.iso')), JSON.stringify({ title: 'TMDB Movie Title', year: '2009', rating: '7.8', poster: 'https://image/poster', backdrop: 'https://image/backdrop', overview: 'Card overview' }));
  jest.clearAllMocks();
  globalThis.fetch = jest.fn(async () => new Response(JSON.stringify({d: []}), {status: 200}));
});
afterEach(async () => {
  await Renderer.act(async () => renderer?.unmount());
  globalThis.fetch = originalFetch;
  delete NativeModules.DebugClipboard;
  jest.mocked(ToastAndroid.show).mockRestore();
  jest.useRealTimers();
});

// No timer advance, native text measurement or row onLayout before these checks.
function openingDetails() {
  const content = renderer.root.findByProps({testID: 'detail-content'});
  const get = (testID: string) => content.findByProps({testID});
  const header = get('detail-header');
  const actions = get('detail-actions');
  for (const node of [header, actions]) {
    const style = StyleSheet.flatten(node.props.style);
    expect(style.opacity ?? 1).toBe(1);
    expect(style.transform).toBeUndefined();
  }
  const badges = get('detail-meta-row');
  expect(StyleSheet.flatten(badges.props.contentContainerStyle).opacity).toBe(1);
  expect(StyleSheet.flatten(badges.props.style).minHeight).toBe(24);
  expect(renderedText(badges)).toContain('★ 7.6');
  const play = actions.findByProps({focusId: 'detail_play_btn'});
  const row = get('detail-action-row');
  for (const id of ['detail_trailer_btn', 'detail_dl_btn', 'detail_fav_btn', 'detail_ext_btn']) {
    expect(row.find(n => n.props.focusId === id || n.props.buttonId === id)).toBeTruthy();
  }
  expect(content.findAllByProps({testID: 'cast-loading'})).toHaveLength(0);
  const cast = get('cast-loaded');
  expect(StyleSheet.flatten(cast.props.style).minHeight).toBe(214);
  expect(renderedText(cast)).toContain('Lead Actor');
  return [header, actions, play, row, cast, get('cast-avatar')];
}

const cachedCredits = {year: '2024', rating: '7.6', cast: [{id: 445, name: 'Lead Actor', profileUrl: '/lead.jpg'}]};

test('Movie Details opens with visible controls, metadata and cached cast before the first frame', async () => {
  const file = {name: 'Voyager.2024.1080p.mkv', id: 'movie-open', mimeType: 'video/x-matroska',
    metadata: {title: 'Voyager', mediaType: 'movie', ...cachedCredits}};
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [file]}}));
  await mount();
  await Renderer.act(async () => renderer.root.findByProps({focusId: 'card_0'}).props.onPress());
  const initial = openingDetails();
  await Renderer.act(async () => { jest.advanceTimersByTime(400); });
  openingDetails().forEach((node, i) => expect(node === initial[i]).toBe(true));
});

test('uncached ISO opens details before inspection resolves; back rejects late completion', async () => {
  let finish!: (json: string) => void;
  NativeModules.SecurityVault.listZipMediaEntries.mockImplementation(() => new Promise<string>(resolve => { finish = resolve; }));
  await mount();
  await Renderer.act(async () => renderer.root.findByProps({ focusId: 'card_0' }).props.onPress());
  expect(renderer.root.findByProps({ focusId: 'detail_play_btn' }).props.disabled).toBe(true);
  expect(renderedText(renderer.toJSON())).toContain('Inspecting Blu-ray disc...');
  expect(renderer.root.findAllByType(MediaSpecsCard)).toHaveLength(0);
  expect(renderer.root.findAllByProps({accessibilityRole: 'header'}).some(n => n.props.children === 'MEDIAINFO')).toBe(true);
  expect(renderedText(renderer.toJSON())).toContain('Full Specs');
  await pressControl('detail_specs_btn');
  expect(renderer.root.findByType(MediaSpecsCard).props.status).toBe('scanning');
  expect(renderedText(renderer.toJSON())).toContain('Scanning streams...');
  expect(renderedText(renderer.toJSON())).toContain('TMDB Movie Title');
  expect(renderedText(renderer.toJSON())).toContain('Card overview');
  expect(renderedText(renderer.toJSON())).not.toContain('Opening disc');
  expect(NativeModules.MediaInfoModule.inspectMedia).not.toHaveBeenCalled();
  await closeSpecs();
  await Renderer.act(async () => renderer.root.findByProps({ focusId: 'detail_back_btn' }).props.onPress());
  await Renderer.act(async () => finish(JSON.stringify([{ name: 'feature.m2ts', link: 'http://127.0.0.1/zip/id/feature.m2ts' }])));
  expect(renderer.root.findAllByProps({ focusId: 'detail_play_btn' })).toHaveLength(0);
}, 20000);

test('the Details action row preserves My List, expandable synopsis and selectable source filename', async () => {
  const filename = 'Example.2009.iso';
  NativeModules.SecurityVault.listZipMediaEntries.mockImplementationOnce(() => new Promise(() => {}));
  await mount();
  const control = (focusId: string) => renderer.root.findByProps({focusId});
  await pressControl('card_0');
  const row = control('detail_trailer_btn').parent!;
  expect(row.children.map(child => typeof child !== 'string' && (child.props.focusId || child.props.buttonId)))
    .toEqual(['detail_trailer_btn', 'detail_dl_btn', 'detail_fav_btn', 'detail_ext_btn']);
  await Renderer.act(async () => control('detail_fav_btn').props.onPress());
  expect(control('detail_fav_btn').props.accessibilityState.selected).toBe(true);
  const measure = renderer.root.findAllByType(Text).find(n => n.props.children === 'Card overview' && n.props.onTextLayout)!;
  expect(measure.props.numberOfLines).toBe(4);
  const preview = () => StyleSheet.flatten(renderer.root.findByProps({testID: 'synopsis-copy'}).props.style);
  expect(preview().position).toBe('absolute');
  await Renderer.act(async () => measure.props.onTextLayout({nativeEvent: {lines: [{}, {}, {}, {}]}}));
  expect(preview().position).toBe('absolute');
  const toggle = () => control('detail_synopsis');
  for (const expanded of [false, true]) {
    expect(toggle().props.accessibilityState.expanded).toBe(expanded);
    const button = toggle().findByProps({nativeID: 'detail_synopsis'});
    expect(button.props).toMatchObject({focusable: false, scaleOnly: true});
    await Renderer.act(async () => button.props.onFocus({}));
    expect(button.props.highlighted).toBe(false);
    expect(StyleSheet.flatten(button.props.style)).toMatchObject({borderWidth: 0, borderColor: 'transparent'});
    await tapPoster('detail_synopsis');
  }
  expect(toggle().props.accessibilityState.expanded).toBe(false);
  const header = renderer.root.findByType(DetailHeaderGlass);
  const backdrop = header.findByProps({testID: 'detail-header-glass'});
  expect(backdrop.findByType(GlassSurface)).toBeTruthy();
  const opacity = StyleSheet.flatten(backdrop.props.style).opacity;
  for (const [y, expected] of [[0, 0], [16, 0], [32, .5], [48, 1]]) {
    await Renderer.act(async () => header.props.scrollY.setValue(y));
    expect(opacity.__getValue()).toBe(expected);
  }
  await pressLabel('Full Specs');
  const source = renderer.root.findByProps({testID: 'spec-source-file'});
  expect(source.findByProps({selectable: true}).props.children).toBe(filename);
  expect(renderedText(source)).not.toContain('Copy');
  await Renderer.act(async () => renderer.root.findByProps({testID: 'choice-backdrop'}).props.onPress());
  await Renderer.act(async () => { jest.advanceTimersByTime(300); });
  expect(renderer.root.findAllByType(MediaSpecsCard)).toHaveLength(0);
  expect(control('detail_fav_btn').props.accessibilityState.selected).toBe(true);
}, 20000);

test('inspection completion enables playback and failures keep details with retry', async () => {
  const trace = Array.from({length: 15}, (_, i) =>
    `ISO upstream bytes=2048-4095 HTTP unavailable attempt=${i + 1} url=https://library.example/movie.iso`).join('\n');
  NativeModules.SecurityVault.listZipMediaEntries.mockRejectedValueOnce(new Error(trace)).mockResolvedValueOnce(JSON.stringify([
    { name: 'feature.m2ts', link: 'http://127.0.0.1/zip/id/feature.m2ts', durationSec: 7200, mediaInfo: { resolution: '2160p', videoCodec: 'HEVC @ 27.8 Mbps', audioSpecs: [], subtitleSpecs: [], languages: [] } },
  ]));
  await mount();
  await enableDebugMode();
  await pressControl('card_0');
  const screen = renderedText(renderer.toJSON());
  expect(screen).toContain('Retry disc inspection');
  expect(renderer.root.findByProps({testID: 'disc-error-message'}).props.children).toBe(
    "Couldn't load disc details right now. Check your connection and try again.");
  expect(screen).not.toMatch(/workers\.dev|bytes=|attempt=|HTTP unavailable/);
  expect(NativeModules.SecurityVault.writeDebugLog).toHaveBeenCalledWith('APP_ARCHIVE_ERR', expect.stringContaining(trace));
  await pressControl('detail_specs_btn');
  expect(renderer.root.findByType(MediaSpecsCard).props.status).toBe('unavailable');
  await closeSpecs();
  await Renderer.act(async () => renderer.root.findByProps({ focusId: 'detail_play_btn' }).props.onPress());
  await navigationFrame();
  expect(renderer.root.findByProps({ focusId: 'detail_play_btn' }).props.disabled).toBe(false);
  expect(renderedText(renderer.toJSON())).not.toContain('Retry disc inspection');
  expect(renderedText(renderer.toJSON())).toContain('4K');
  expect(renderedText(renderer.toJSON())).toContain('27.8 Mbps');
  await pressControl('detail_specs_btn');
  await finishSpecsEntrance();
  expect(renderer.root.findByType(BitrateMeterBar).props.bitrateMbps).toBe(27.8);
});

test('Full Specs slides in before mounting dense tracks and expanding subtitles keeps memoized tiles and audio', async () => {
  const name = 'Cinema.2025.mkv';
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {name, size: '3000000000', id: 'example', mimeType: 'video/x-matroska'},
  ]}}));
  await AsyncStorage.setItem('mediainfo_v9_' + name, JSON.stringify({
    width: 1920, height: 1080, durationSec: 9660, totalBytes: 3000000000, videoCodec: 'AVC @ 5 Mbps',
    audioTracks: [{language: 'Tamil', codec: 'AAC'}], languages: [],
    subtitleTracks: Array.from({length: 32}, (_, i) => ({language: 'Track ' + i, format: 'SRT'})),
  }));
  await mount();
  await pressControl('card_0');
  await pressControl('detail_specs_btn');
  const card = renderer.root.findByType(MediaSpecsCard);
  expect(card.props.status).toBe('ready');
  const sheet = card.findByProps({testID: 'swipe-sheet'});
  expect(StyleSheet.flatten(sheet.props.style).backgroundColor).toBe('#12141B');
  expect(sheet.findAllByType(GlassSurface)).toHaveLength(0);
  expect(StyleSheet.flatten(card.findByProps({testID: 'sheet-scrim'}).props.style).backgroundColor).toBe('rgba(0,0,0,0.62)');
  const tiles = () => card.findAllByType(SpecTile);
  expect(tiles()).toHaveLength(4);
  expect(renderedText(card.findByProps({testID: 'spec-audio-summary'}))).toContain('Tamil');
  expect(card.findAllByType(SpecReveal)).toHaveLength(0);
  const contents = tiles().map(n => n.props.children);
  await finishSpecsEntrance();
  const tracks = card.findByType(SpecReveal);
  expect(renderedText(tracks)).toContain('Track 5');
  expect(renderedText(tracks)).not.toContain('Track 6');
  await pressControl('detail_subs_toggle');
  expect(renderedText(tracks)).toContain('Track 31');
  contents.forEach((children, i) => expect(tiles()[i].props.children).toBe(children));
}, 20000);

test('a direct stream scan reveals the bento before its tracks and cached Details use the fast cadence', async () => {
  const name = 'Example.2009.mkv';
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {name, size: '3000000000', id: 'example', mimeType: 'video/x-matroska'},
  ]}}));
  const info = {width: 1920, height: 1080, durationSec: 9660, totalBytes: 3000000000,
    videoCodec: 'AVC @ 72.98 Mbps', frameRate: 23.976,
    audioTracks: [{language: 'Tamil', codec: 'AC-3'}, {language: 'English', codec: 'AAC'}],
    subtitleTracks: [{language: 'English', format: 'SRT'}], languages: []};
  let finish!: (data: typeof info) => void;
  const inspect = NativeModules.MediaInfoModule.inspectMedia.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const press = (focusId: string) => Renderer.act(async () => renderer.root.findByProps({focusId}).props.onPress());
  const reveals = () => renderer.root.findAllByType(SpecReveal);
  await mount();
  await press('card_0');
  await Renderer.act(async () => { jest.advanceTimersByTime(400); });
  await pressControl('detail_specs_btn');
  const card = renderer.root.findByType(MediaSpecsCard);
  expect(card.props.status).toBe('scanning');
  expect(React.Children.count(card.findByProps({style: specStyles.grid}).props.children)).toBe(4);
  expect(reveals()).toHaveLength(0);
  await finishSpecsEntrance();
  const source = card.findByProps({testID: 'spec-source-file'});
  expect(renderedText(source)).toContain('SOURCE FILE');
  expect(renderedText(source)).toContain(card.props.filename);
  expect(renderedText(source)).not.toContain('Copy');
  expect(card.findAllByProps({focusId: 'detail_source_btn'})).toHaveLength(0);
  expect(StyleSheet.flatten(card.findByType(ScrollView).props.style)).toMatchObject({flexGrow: 0, maxHeight: expect.any(Number)});
  expect(StyleSheet.flatten(card.findByType(ScrollView).props.style).height).toBeUndefined();
  await Renderer.act(async () => finish(info));
  expect(card.props.status).toBe('ready');
  expect(card.findByProps({testID: 'spec-source-file'})).toBe(source);
  expect(card.findAllByType(SpecTile)).toHaveLength(4);
  expect(reveals()).toHaveLength(1);
  expect(renderer.root.findByType(BitrateMeterBar).props).toMatchObject({bitrateMbps: 72.98, delayMs: 0});
  await closeSpecs();
  await press('detail_back_btn');
  await press('card_0');
  await pressControl('detail_specs_btn');
  expect(renderer.root.findAllByType(SpecTile)).toHaveLength(4);
  expect(renderedText(renderer.toJSON())).not.toContain('Scanning streams...');
  expect(inspect).toHaveBeenCalledTimes(1);
}, 20000);

test('reopening the same archive member while its native MediaInfo scan is pending joins that scan', async () => {
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {name: 'Series.zip', size: '3000000000', mimeType: 'application/zip'},
  ]}}));
  const name = 'Series.S01E01.mkv';
  const url = 'http://127.0.0.1:42/zip/member/episode.mkv';
  const index = JSON.stringify([
    {name, link: url, size: '1200000000', isZipEntry: true, archiveFormat: 'ZIP', mimeType: 'video/x-matroska'},
  ]);
  NativeModules.SecurityVault.listZipMediaEntries.mockResolvedValueOnce(index).mockResolvedValueOnce(index).mockResolvedValueOnce(index);
  let finish!: (info: any) => void;
  const inspect = NativeModules.MediaInfoModule.inspectMedia.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await mount();
  await pressControl('card_0');
  await pressControl('fcard_0');
  await Renderer.act(async () => { jest.advanceTimersByTime(500); });
  expect(inspect).toHaveBeenCalledWith(url, name, '');
  await pressControl('detail_back_btn');
  await pressControl('fcard_0');
  await Renderer.act(async () => { jest.advanceTimersByTime(500); });
  expect(inspect).toHaveBeenCalledTimes(1);
  await Renderer.act(async () => finish({width: 1920, height: 1080, totalBytes: 1200000000,
    durationSec: 1800, videoCodec: 'AVC', audioTracks: [{codec: 'AC-3', language: 'Tamil'}]}));
  await pressControl('detail_specs_btn');
  expect(renderer.root.findByType(MediaSpecsCard).props.status).toBe('ready');
  expect(inspect).toHaveBeenCalledTimes(1);
}, 20000);

test('inline ZIP Next Episode inspects a separate probe handle without replacing the playback handle', async () => {
  const vault = NativeModules.SecurityVault;
  const original = vault.listZipMediaEntries.getMockImplementation();
  const pack = {name: 'Crest.S01.zip', size: '5000000', mimeType: 'application/zip'};
  const rows = [1, 2].map(n => ({name: 'Crest.S01E0' + n + '.mkv', archiveFormat: 'ZIP',
    link: 'http://127.0.0.1:42/zip/member' + n + '/episode.mkv', size: '2000000', isZipEntry: true, mimeType: 'video/x-matroska'}));
  const live = rows[1];
  const alternate = live.link.replace('member2', 'member2_probe');
  vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [pack]}}));
  vault.listZipMediaEntries.mockResolvedValue(JSON.stringify(rows));
  vault.reregisterArchiveMember.mockResolvedValueOnce(JSON.stringify([{...live, link: alternate}]));
  const inspect = NativeModules.MediaInfoModule.inspectMedia.mockResolvedValueOnce({width: 1920, totalBytes: 2000000,
    videoCodec: 'AVC @ 4 Mbps', audioTracks: [{codec: 'AAC'}]});
  try {
    await mount();
    await pressControl('card_0');
    await pressControl('fcard_0');
    await pressControl('detail_play_btn');
    await pressControl('detail_next_ep_btn');
    await Renderer.act(async () => { jest.advanceTimersByTime(500); });
    const next = renderer.root.findByType('Video' as any);
    expect(next.props.source.uri).toBe(live.link);
    expect(inspect).not.toHaveBeenCalled();
    await Renderer.act(async () => { next.props.onLoadStart(); next.props.onReadyForDisplay(); });
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(inspect).toHaveBeenCalledWith(alternate, live.name, '');
    expect(renderedText(renderer.root.findByProps({focusId: 'detail_specs_btn'}))).toContain('AAC');
  } finally { vault.listZipMediaEntries.mockImplementation(original); }
}, 20000);

test.each([false, true])('Series Detail rebinds stale ZIP registrations for probes and playback (second 404: %s)', async second404 => {
  const vault = NativeModules.SecurityVault;
  const previous = vault.listZipMediaEntries.getMockImplementation();
  const name = 'Daredevil.Born.Again.S01E01.Heavens.Half.Hour.mkv';
  const path = 'Season 1/' + name;
  const pack = {name: 'Daredevil.Born.Again.S01.zip', mimeType: 'application/zip', size: 20480};
  const link = (id: number) => 'http://127.0.0.1:4242/zip/ze_' + id + '/' + name;
  let id = 6;
  const index = () => JSON.stringify([{name, archiveEntryPath: path, archiveFormat: 'ZIP', archiveEntryOffset: '256',
    link: link(id), size: '4608', isZipEntry: true, mimeType: 'video/x-matroska'}]);
  vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [pack]}}));
  vault.listZipMediaEntries.mockImplementation(async () => index());
  vault.reregisterArchiveMember.mockImplementationOnce(async () => { id = 8; return index(); });
  const missing = Object.assign(new Error('Local archive HTTP 404'), {code: 'E_ARCHIVE_REGISTRATION_404'});
  const probe = NativeModules.MediaInfoModule.inspectMedia.mockRejectedValueOnce(missing);
  if (second404) probe.mockRejectedValueOnce(missing);
  else probe.mockResolvedValueOnce({width: 1920, durationSec: 1800, totalBytes: 4608, audioTracks: [{codec: 'AC3'}]});
  try {
    await mount();
    await pressControl('card_0');
    id = 7; // The listing still contains ze_6. Another registration is now live.
    await pressControl('fcard_0');
    await Renderer.act(async () => { jest.advanceTimersByTime(500); });
    expect(probe.mock.calls.map(([url]: [string]) => url)).toEqual([link(7), link(8)]);
    expect(vault.reregisterArchiveMember).toHaveBeenCalledWith(expect.stringContaining(pack.name), pack.size, path, link(7));
    await Renderer.act(async () => { jest.advanceTimersByTime(40000); });
    expect(probe).toHaveBeenCalledTimes(2);

    await pressControl('detail_play_btn');
    expect(renderer.root.findByType('Video' as any).props.source.uri).toBe(link(8));
    await pressControl('player_back');
    await settleDock();
    await pressControl('mini_close');
    await pressControl('f_back');
    await pressControl('card_0');
    id = 9;
    await pressControl('fcard_0');
    await pressControl('detail_play_btn');
    expect(renderer.root.findByType('Video' as any).props.source.uri).toBe(link(9));
    expect(vault.reregisterArchiveMember).toHaveBeenCalledTimes(1);
  } finally { vault.listZipMediaEntries.mockImplementation(previous); }
}, 20000);

test('X removes outer and persisted inner progress and remains removed after remount with stale native history', async () => {
  const inner = 'Example.2009 [Main Movie - 2h].m2ts';
  const times = { 'Example.2009.iso': 100, [inner]: 120, 'http://127.0.0.1:42/zip/inner/movie.m2ts': 150 };
  NativeModules.VideoPlayerManager.getAllWatchProgress.mockResolvedValue({ times, durations: {} });
  await AsyncStorage.setItem('gdstream_cw_history_v2', JSON.stringify({ times, durations: {} }));
  await AsyncStorage.setItem(`time_${inner}`, '120');
  await mount();
  await Renderer.act(async () => renderer.root.findAllByType(FlatList)[0].props.onScroll({nativeEvent: {contentOffset: {y: 80}}}));
  await Renderer.act(async () => renderer.root.findAllByProps({ accessibilityLabel: 'Remove TMDB Movie Title from Continue Watching' })[0].props.onPress());
  expect(renderer.root.findAllByProps({accessibilityLabel: 'Remove TMDB Movie Title from Continue Watching'})).toHaveLength(0);
  const saved = JSON.parse((await AsyncStorage.getItem('gdstream_cw_history_v2'))!);
  expect(saved.times).toEqual({});
  expect(saved.removed).toEqual(expect.arrayContaining(Object.keys(times)));
  expect(await AsyncStorage.getItem(`time_${inner}`)).toBeNull();
  expect(NativeModules.VideoPlayerManager.removeWatchProgress).toHaveBeenCalledWith(inner);
  await Renderer.act(async () => renderer.unmount());
  await mount();
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Remove TMDB Movie Title from Continue Watching' })).toHaveLength(0);
  // Resolving the ISO after removal must not migrate the stale inner position back to the outer name.
  NativeModules.SecurityVault.listZipMediaEntries.mockResolvedValue(JSON.stringify([{ name: inner, link: 'http://127.0.0.1:99/zip/inner/movie.m2ts' }]));
  await pressControl('card_0');
  expect(renderedText(renderer.root.findByProps({focusId: 'detail_play_btn'}).findAllByType(Text).map(n => n.props.children))).toBe('Play');
});

test('ducking respects the selected volume and gain never undoes an unplug or permanent pause', async () => {
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {id: 'focus', name: 'Focus.2025.mkv', mimeType: 'video/x-matroska'},
  ]}}));
  await mount();
  await pressControl('card_0');
  await pressControl('detail_play_btn');
  await firstFrame();
  const player = () => renderer.root.findByType('Video' as any).props;
  const focus = (change: number) => Renderer.act(async () =>
    player().onAudioFocusChanged({hasAudioFocus: change === 1, focusChange: change}));
  const normal = player().volume;
  await focus(-3);
  expect(player().volume).toBeCloseTo(normal * 0.2);
  await focus(1);
  expect(player().volume).toBe(normal);
  await focus(-2);
  expect(renderer.root.findByProps({focusId: 'player_play_btn'}).props.accessibilityLabel).toBe('Play');
  await focus(1);
  expect(player().paused).toBe(false);
  await focus(-2);
  await Renderer.act(async () => player().onAudioBecomingNoisy());
  await focus(1);
  expect(player().paused).toBe(true);
  await pressControl('player_play_btn');
  await focus(-1);
  await focus(1);
  expect(player().paused).toBe(true);
});

test('playback clock updates the HUD without reconciling the player or Home, checkpoints history and saves pause and exit', async () => {
  const name = 'Clock.2025.1080p.mkv';
  const file = {id: 'clock', name, mimeType: 'video/x-matroska'};
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [file]}}));
  await mount();
  const hero = () => renderer.root.findByType(HeroCarousel).props.active;
  expect(hero()).toBe(true);
  await pressControl('card_0');
  expect(hero()).toBe(false);
  let prepared!: () => void;
  NativeModules.SecurityVault.prepareArchivePlayback.mockImplementationOnce(() => new Promise<void>(done => { prepared = done; }));
  await pressControl('detail_play_btn');
  expect(NativeModules.IntroSoundModule.stopIntroSound.mock.invocationCallOrder[0]).toBeLessThan(
    NativeModules.SecurityVault.prepareArchivePlayback.mock.invocationCallOrder[0]);
  expect(renderedText(renderer.toJSON())).toContain('Loading stream...');
  expect(renderer.root.findAllByProps({focusId: 'detail_play_btn'})).toHaveLength(0);
  await Renderer.act(async () => prepared());
  await firstFrame();
  await enterLandscape();
  expect(renderer.root.findAllByProps({testID: 'tray-card-list'})).toHaveLength(0);
  const player = renderer.root.findByType('Video' as any);
  await Renderer.act(async () => { await player.props.onLoad({duration: 600}); player.props.onBuffer({isBuffering: false}); });
  expect(hero()).toBe(false);
  const writes = () => jest.mocked(AsyncStorage.setItem).mock.calls.filter(([key]) => key === 'time_' + name).map(([, value]) => value);
  const tick = (time: number) => Renderer.act(async () => player.props.onProgress({currentTime: time}));
  await tick(4);
  expect(writes()).toEqual(['4']);
  const homeCard = renderer.root.findByProps({focusId: 'card_0'});
  const homeChildren = homeCard.props.children;
  const props = player.props;
  const tray = renderer.root.findByProps({testID: 'tray-card-list'});
  const renderItem = tray.props.renderItem;
  for (const time of [4.5, 5, 5.5, 6, 6.5]) await tick(time);
  expect(player.props).toBe(props);
  expect(homeCard.props.children).toBe(homeChildren);
  expect(tray.props.renderItem).toBe(renderItem);
  expect(renderedText(renderer.toJSON())).toContain('00:06');
  expect(writes()).toEqual(['4']);
  const now = Date.now();
  jest.setSystemTime(now + 12000);
  await tick(16);
  await tick(17);
  expect(writes()).toEqual(['4', '16']);
  await pressControl('player_play_btn');
  expect(writes().at(-1)).toBe('17');
  await pressControl('player_play_btn');
  await tick(18);
  await pressControl('player_back');
  await settleDock();
  await pressControl('player_back');
  await settleDock();
  expect(hero()).toBe(true);
  await pressControl('mini_close');
  expect(writes().at(-1)).toBe('18');
  expect(hero()).toBe(true);
});

test('Back during preparation returns to Details and ignores a late source from the cancelled attempt', async () => {
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {id: 'slow', name: 'Slow.1080p.mkv', mimeType: 'video/x-matroska'}]}}));
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const late = 'http://127.0.0.1:99/zip/slow/onyx_' + 'cd'.repeat(16) + '/movie.mkv';
  let complete!: (source: string) => void;
  try {
    await mount();
    await pressControl('card_0');
    NativeModules.SecurityVault.prepareArchivePlayback.mockImplementationOnce(() => new Promise<string>(done => { complete = done; }));
    await pressControl('detail_play_btn');
    const handler = back.mock.calls.filter(([name]) => name === 'hardwareBackPress').pop()![1];
    await Renderer.act(async () => { handler({type: 'hardwareBackPress', timeStamp: Date.now()}); });
    expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBeTruthy();
    await Renderer.act(async () => complete(late));
    expect(NativeModules.SecurityVault.stopArchivePlayback).toHaveBeenCalledWith(late);
    expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
    await pressControl('detail_play_btn');
    expect(renderer.root.findByType('Video' as any)).toBeTruthy();
  } finally { back.mockRestore(); }
});

test('opening a Blu-ray title once keeps the same native player and source through track setup', async () => {
  const url = 'http://127.0.0.1:99/zip/title/feature.m2ts';
  const vault = NativeModules.SecurityVault;
  const authorized = url.replace('/title/', '/title/onyx_' + 'ab'.repeat(16) + '/');
  vault.prepareArchivePlayback.mockResolvedValueOnce(authorized);
  vault.listZipMediaEntries.mockResolvedValue(JSON.stringify([{ name: 'feature.m2ts', link: url, durationSec: 7200 }]));
  await mount();
  await pressControl('card_0');
  expect(vault.registerFolderSubtitles).toHaveBeenCalled();
  expect(renderedText(renderer.toJSON())).not.toContain('Blu-ray PGS subtitles are supported');
  await Renderer.act(async () => {
    const play = renderer.root.findByProps({ focusId: 'detail_play_btn' }).props.onPress;
    play();
    play();
  });
  expect(vault.prepareArchivePlayback).toHaveBeenCalledTimes(1);
  const player = () => renderer.root.findByType('Video' as any);
  const original = player();
  const { source, selectedTextTrack, subtitleStyle } = original.props;
  expect(source.uri).toBe(authorized);
  expect(source.bufferConfig).toEqual({
    minBufferMs: 9000, maxBufferMs: 18000,
    bufferForPlaybackMs: 2500, bufferForPlaybackAfterRebufferMs: 5000,
  });
  await Renderer.act(async () => {
    await original.props.onLoad({ duration: 7200, audioTracks: [{ language: 'tam' }] });
    original.props.onTextTracks({ textTracks: [{ language: 'eng' }] });
    original.props.onProgress({ currentTime: 1 });
  });
  expect(player()).toBe(original);
  expect(player().props.source).toBe(source);
  expect(player().props.selectedTextTrack).toBe(selectedTextTrack);
  expect(player().props.subtitleStyle).toBe(subtitleStyle);
});

test('selecting SAF audio mutes the primary and forwards URI, offset and volume to native', async () => {
  const url = 'http://127.0.0.1:99/zip/title/movie.m2ts';
  const uri = 'content://documents/audio/123';
  NativeModules.SecurityVault.listZipMediaEntries.mockResolvedValue(JSON.stringify([{ name: 'movie.m2ts', link: url }]));
  NativeModules.SubtitleFileModule.pickAudioFile.mockResolvedValue({ name: 'English.m4a', uri });
  await mount();
  await pressControl('card_0');
  await Renderer.act(async () => renderer.root.findByProps({focusId: 'detail_play_btn'}).props.onPress());
  const primary = renderer.root.findByType('Video' as any);
  await firstFrame();
  await pressControl('player_settings');
  await pressLabel('Load External Audio File');
  await pressLabel('System Picker');
  expect(renderer.root.findAllByType('Video' as any)).toEqual([primary]);
  expect(primary.props.muted).toBe(true);
  expect(primary.props.volume).toBe(0);
  expect(primary.props.selectedAudioTrack.type).toBe('external');
  expect(JSON.parse(primary.props.selectedAudioTrack.value)).toEqual({uri, syncMs: 0, volume: 0.8});
  await Renderer.act(async () => primary.props.onAudioFocusChanged({hasAudioFocus: false, focusChange: -3}));
  expect(JSON.parse(primary.props.selectedAudioTrack.value).volume).toBeCloseTo(0.16);
  expect(primary.props.volume).toBe(0);
  await Renderer.act(async () => primary.props.onAudioFocusChanged({hasAudioFocus: true, focusChange: 1}));
  expect(JSON.parse(primary.props.selectedAudioTrack.value).volume).toBe(0.8);
});

test.each(['both', 'HDR only', 'neither'])('Details uses launch display capabilities and keeps external playback available (%s)', async support => {
  const manager = NativeModules.VideoPlayerManager;
  manager.getDeviceHdrCapabilities.mockResolvedValueOnce({dv: support === 'both', hdr10: support !== 'neither', hdr10Plus: false, hlg: false});
  NativeModules.SecurityVault.listZipMediaEntries.mockResolvedValue(JSON.stringify([{
    name: 'feature.m2ts', link: 'http://127.0.0.1/zip/id/feature.m2ts', durationSec: 1200,
    mediaInfo: {hasDV: true, hasHDR: true, audioSpecs: [], subtitleSpecs: [], languages: []},
  }]));
  await mount();
  expect(manager.getDeviceHdrCapabilities).toHaveBeenCalledTimes(1);
  await pressControl('card_0');
  const play = renderer.root.findByProps({focusId: 'detail_play_btn'});
  expect(renderer.root.findByProps({focusId: 'detail_ext_btn'}).props.disabled).toBe(false);
  expect(play.props.disabled).toBe(support === 'neither');
  expect(renderedText(renderer.toJSON()).includes('Your display supports HDR10 — plays in HDR10')).toBe(support === 'HDR only');
  await Renderer.act(async () => play.props.onPress());
  expect(renderer.root.findAllByProps({focusId: 'hdr_dv_btn'})).toHaveLength(support === 'both' ? 1 : 0);
  if (support === 'HDR only') expect(manager.setPreferredHdrMode).toHaveBeenCalledWith('hdr');
  if (support === 'neither') {
    expect(renderedText(renderer.toJSON())).toContain('DV and HDR are not supported on your device');
    expect(manager.setPreferredHdrMode).not.toHaveBeenCalled();
  }
});

test('Recents preserves the Home dock, Filter Orb and spotlight throughout silent foreground refresh', async () => {
  const listeners = new Set<(state: 'active' | 'background') => void>();
  const subscribe = jest.mocked(AppState.addEventListener);
  const originalSubscribe = subscribe.getMockImplementation()!;
  subscribe.mockImplementation((type, fn) => {
    if (type === 'change') listeners.add(fn);
    return {remove: () => { listeners.delete(fn); }};
  });
  const transition = (state: 'active' | 'background') => Renderer.act(async () => listeners.forEach(fn => fn(state)));
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const saved = {mediaKey: 'Example.2009.iso', updatedAt: 123};
  const otherFetch = globalThis.fetch;
  let resumed = false;
  const cloudRead = jest.fn(async (url: string) => {
    if (resumed) await pending;
    if (url.endsWith('/profileMeta')) return new Response('{}', {status:404});
    const rows = resumed && url.endsWith('/myList') ? [saved] : [];
    return new Response(JSON.stringify({fields: {payloadJson: {stringValue: JSON.stringify(rows)}}}), {status: 200});
  });
  globalThis.fetch = (url, options) => String(url).includes('/userData/') ? cloudRead(String(url)) : otherFetch(url, options);
  try {
    await Renderer.act(async () => {
      renderer = Renderer.create(<AuthenticatedApp uid="test-user" idToken="test-token" onLogout={jest.fn()}/>);
    });
    await Renderer.act(async () => { jest.advanceTimersByTime(500); });
    await pressControl('dock_movies');
    const get = (testID: string) => renderer.root.findByProps({testID});
    const area = (bottom: number, width = 360, height = 800, right = 0) => Renderer.act(async () =>
      renderer.root.findByType(SafeAreaListener).props.onChange({
        insets: {bottom, top: 24, left: 0, right}, frame: {x: 0, y: 0, width, height},
      }));
    const track = (width: number) => Renderer.act(async () =>
      get('dock-tabs').props.onLayout({nativeEvent: {layout: {width}}}));
    await area(24);
    await track(360);
    const bar = get('liquid-bottom-bar');
    const orb = renderer.root.findByProps({focusId: 'dock_filter'});
    const spotlight = get('dock-pill');
    const assertDock = (bottom: number) => {
      expect(get('liquid-bottom-bar')).toBe(bar);
      expect(renderer.root.findByProps({focusId: 'dock_filter'})).toBe(orb);
      expect(get('dock-pill')).toBe(spotlight);
      expect(StyleSheet.flatten(get('home-navigation').props.style).bottom).toBe(bottom + 8);
      expect(renderer.root.findByProps({focusId: 'dock_movies'}).props.accessibilityState.selected).toBe(true);
      expect(get('dock-filter-slot').props.pointerEvents).toBe('none');
    };
    assertDock(24);
    cloudRead.mockClear();
    await transition('background');
    assertDock(24);
    await track(0);
    await area(0);
    assertDock(24);
    resumed = true;
    await transition('active');
    expect(cloudRead.mock.calls.map(([url]) => url.split('/').pop()).sort()).toEqual(['myList', 'profileMeta', 'watchHistory']);
    assertDock(24);
    await area(24);
    await track(360);
    await Renderer.act(async () => { finish(); jest.advanceTimersByTime(300); });
    expect(await AsyncStorage.getItem('gdstream.userData.test-user.myList')).toBe(JSON.stringify([saved]));
    assertDock(24);

    // A detached frame carries no usable insets. A valid new landscape frame does.
    await area(0, 0, 0);
    await Renderer.act(async () => { jest.advanceTimersByTime(300); });
    assertDock(24);
    await area(0, 800, 360, 28);
    await track(772);
    await Renderer.act(async () => { jest.advanceTimersByTime(300); });
    assertDock(0);
    expect(StyleSheet.flatten(get('home-navigation').props.style).right).toBe(40);
    await openDockFilters();
    expect(renderer.root.findByProps({focusId: 'filter_newest'})).toBeDefined();
  } finally {
    await transition('active');
    finish();
    globalThis.fetch = otherFetch;
    subscribe.mockImplementation(originalSubscribe);
  }
}, 20000);

test('the Home dock combines tabs, sort and filters, and resets without losing My List membership', async () => {
  const name = 'Solstice.2026.DV.1080p.mkv';
  const episode = 'Nightfall.S01E01.2160p.mkv';
  const folder = {id: 'collection', name: 'Pirates of the Caribbean', mimeType: 'folder', modifiedTime: '2026-11-01'};
  const tick = jest.spyOn(onyxHaptics, 'tick');
  const listing = NativeModules.SecurityVault.securePostDirectory;
  const original = listing.getMockImplementation();
  listing.mockImplementation(async (path: string) => JSON.stringify({data: {files: path === '/0:/' ? [
    {id: 'movie', name, mimeType: 'video/x-matroska', modifiedTime: '2026-12-10'},
    {id: 'episode', name: episode, mimeType: 'video/x-matroska', modifiedTime: '2026-10-10'}, folder,
  ] : ['Black.Pearl.2003.DV.mkv', 'Dead.Mans.Chest.2006.mkv'].map((n, i) => ({id: 'part' + i, name: n, mimeType: 'video/x-matroska'}))}}));
  try {
    await mount();
    const control = (focusId: string) => renderer.root.findByProps({focusId});
    const names = () => renderer.root.findAllByType(FlatList)[0].props.data.map((item: any) => item.name);
    const indicator = () => renderer.root.findAllByProps({testID: 'filter-active-dot'}).length > 0;
    expect(renderer.root.findAll(n => /^chip_|^hdr_sort$/.test(n.props.focusId || ''))).toHaveLength(0);
    expect(renderer.root.findAllByType(Text).some(n => n.props.children === '4K UHD')).toBe(false);
    expect(indicator()).toBe(false);
    await openDockFilters();
    expect(renderer.root.findByProps({testID: 'swipe-sheet'}).findByType(GlassSurface)).toBeTruthy();
    expect(control('filter_newest').props.accessibilityState.selected).toBe(true);
    const mark = (id: string) => StyleSheet.flatten(renderer.root.findByProps({testID: 'filter_mark_' + id}).props.style);
    for (const id of ['az', 'dv', 'collections']) {
      expect(mark(id)).toMatchObject({position: 'absolute'});
      expect(StyleSheet.flatten(control('filter_' + id).props.style)).toMatchObject({
        paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center',
      });
    }
    await pressControl('filter_az');
    expect(mark('az')?.position).toBeUndefined();
    expect(mark('newest')).toMatchObject({position: 'absolute'});
    expect(indicator()).toBe(true);
    expect(names()).toEqual([episode, folder.name, name]);
    await pressControl('filter_dv');
    expect(names()).toEqual([folder.name, name]);
    await pressControl('filter_collections');
    expect(names()).toEqual([folder.name]);
    await pressControl('filter_dv');
    expect(names()).toEqual([folder.name]);
    await pressControl('filter_reset');
    expect(indicator()).toBe(false);
    expect(control('filter_newest').props.accessibilityState.selected).toBe(true);
    expect(names()[0]).toBe(name);
    expect(tick).toHaveBeenCalledTimes(5);
    await Renderer.act(async () => renderer.root.findByProps({testID: 'choice-backdrop'}).props.onPress());
    await Renderer.act(async () => jest.advanceTimersByTime(400));
    expect(renderer.root.findAllByProps({focusId: 'filter_newest'})).toHaveLength(0);
    await openDockFilters();
    const sheet = renderer.root.findByProps({testID: 'swipe-sheet'});
    await Renderer.act(async () => sheet.props.onLayout({nativeEvent: {layout: {height: 280}}}));
    await Renderer.act(async () => { jest.advanceTimersByTime(1000); });
    const handle = sheet.findByProps({testID: 'sheet-drag-header'}).props;
    const touch = sheetTouch(), start = touch();
    handle.onStartShouldSetResponderCapture(start);
    expect(handle.onStartShouldSetResponder(start)).toBe(true);
    handle.onResponderGrant(start);
    const pull = touch(90, 400);
    handle.onResponderMove(pull);
    await Renderer.act(async () => handle.onResponderRelease(pull));
    await Renderer.act(async () => { jest.advanceTimersByTime(400); });
    expect(renderer.root.findAllByProps({focusId: 'filter_newest'})).toHaveLength(0);
    await pressControl('dock_series');
    expect(names()).toEqual([episode]);
    await pressControl('dock_movies');
    expect(names()).toEqual([name]);
    await pressControl('card_0');
    await pressControl('detail_fav_btn');
    await pressControl('detail_back_btn');
    await pressControl('dock_watchlist');
    expect(names()).toEqual([name]);
    await pressControl('dock_all');
    expect(names()).toHaveLength(3);
  } finally { listing.mockImplementation(original); tick.mockRestore(); }
}, 20000);

test('My List displays a legacy reaction, removes it, then centers the empty guide above the dock', async () => {
  const name = 'Legacy.2026.mkv';
  await AsyncStorage.setItem('gdstream_watchlist_v1', JSON.stringify({[name]: 'Loved'}));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({
    data: {files: [{name, id: 'legacy', mimeType: 'video/x-matroska'}]},
  }));
  await mount();
  await pressControl('dock_watchlist');
  const guide = () => renderer.root.findAllByProps({testID: 'empty-my-list'});
  expect(guide()).toHaveLength(0);
  await pressControl('card_0');
  const heart = renderer.root.findByProps({focusId: 'detail_fav_btn'});
  expect(heart.props.accessibilityState.selected).toBe(true);
  expect(heart.props.onLongPress).toBeUndefined();
  await pressControl('detail_fav_btn');
  await pressControl('detail_back_btn');
  expect(renderer.root.findAllByProps({focusId: 'card_0'})).toHaveLength(0);
  for (const bottom of [16, 48]) {
    await Renderer.act(async () => renderer.root.findByType(SafeAreaListener).props.onChange({
      insets: {top: 24, left: 0, right: 0, bottom}, frame: {x: 0, y: 0, width: 360, height: 800},
    }));
    const empty = guide()[0];
    expect(StyleSheet.flatten(empty.props.style)).toMatchObject({
      top: expect.any(Number), bottom: bottom + dockClearance, justifyContent: 'center', alignItems: 'center',
    });
    expect(renderedText(empty)).toContain('Your List is Empty');
    expect(renderedText(empty)).toContain('Tap the heart icon on any movie or series to save it here for quick access.');
  }
  await pressControl('dock_all');
  expect(guide()).toHaveLength(0);
  await pressControl('card_0');
  await pressControl('detail_fav_btn');
  await pressControl('detail_back_btn');
  await pressControl('dock_watchlist');
  expect(guide()).toHaveLength(0);
  expect(renderer.root.findByProps({focusId: 'card_0'})).toBeTruthy();
}, 20000);

test('scrubbing updates the time pill without requesting thumbnails or capturing the player', async () => {
  const create = jest.spyOn(PanResponder, 'create');
  const previews = {previewIndex: jest.fn().mockResolvedValue([]), requestSeekPreview: jest.fn(),
    captureSeekPlaceholder: jest.fn().mockResolvedValue(null), cancelSeekPreview: jest.fn()};
  Object.assign(NativeModules.MediaInfoModule, previews);
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {name: 'Clock.2025.mkv', id: 'clock', mimeType: 'video/x-matroska'},
  ]}}));
  try {
    await mount();
    await pressControl('card_0');
    await pressControl('detail_play_btn');
    const player = renderer.root.findByType('Video' as any);
    await Renderer.act(async () => {
      await player.props.onLoad({duration: 600});
      player.props.onReadyForDisplay?.();
      player.props.onBuffer({isBuffering: false});
    });
    const bar = renderer.root.findByProps({testID: 'player-seekbar'});
    bar.instance.measureInWindow.mockImplementationOnce((cb: Function) => cb(10, 10, 400, 32));
    const index = create.mock.results.findIndex(r => r.value.panHandlers.onResponderGrant === bar.props.onResponderGrant);
    const gesture = create.mock.calls[index][0];
    const event = (pageX: number) => ({nativeEvent: {pageX}} as any);
    await Renderer.act(async () => { gesture.onPanResponderGrant!(event(110), {} as any); });
    const readout = () => renderedText(renderer.root.findByProps({testID: 'scrub-time'})).replace(/\s/g, '');
    expect(readout()).toBe('02:30/10:00');
    await Renderer.act(async () => { gesture.onPanResponderMove!(event(210), {} as any); });
    await Renderer.act(async () => { jest.advanceTimersByTime(800); });
    expect(readout()).toBe('05:00/10:00');
    expect(bar.findAll(node => !!node.props.source)).toHaveLength(0);
    await Renderer.act(async () => { gesture.onPanResponderRelease!(event(210), {} as any); });
    expect(renderer.root.findAllByProps({testID: 'scrub-time'})).toHaveLength(0);
    expect(renderedText(renderer.root.findByProps({testID: 'hud-bottom'}))).toContain('05:00');
    for (const spy of Object.values(previews)) expect(spy).not.toHaveBeenCalled();
  } finally {
    create.mockRestore();
    for (const key of Object.keys(previews)) delete NativeModules.MediaInfoModule[key];
  }
}, 20000);

const savedMovie = {
  id: 'clock', title: 'Clock', fileName: 'Clock.2025.1080p.mkv', filePath: '/downloads/Clock.2025.1080p.mkv',
  url: 'https://library/0:/Clock.2025.1080p.mkv', status: 'completed', progress: 100,
  downloadedBytes: 1000, totalBytes: 1000, speedBytesPerSec: 0,
};

function loadSavedMovie(item = savedMovie) {
  NativeModules.DownloadEngine.getDownloads.mockResolvedValueOnce([item]);
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {id: item.id, name: item.fileName, mimeType: 'video/x-matroska', size: 1000},
  ]}}));
}

// The native registry emits the full snapshot on status changes, including restoration.
function nextDiskCheck(status: 'missing' | 'completed', item = savedMovie) {
  NativeModules.DownloadEngine.reconcileDownloads.mockImplementationOnce(async () => {
    DeviceEventEmitter.emit('onDownloadUpdate', [{...item, status}]);
    return status === 'completed';
  });
}

test.each([
  {root: 38, status: 24},
  {root: 0, status: 38},
])('Series keeps the opening inset through depth motion and reopen (root $root, status $status)', async ({root, status}) => {
  const listing = NativeModules.SecurityVault.securePostDirectory;
  const original = listing.getMockImplementation();
  const event = (top: number) => ({insets: {top, bottom: 0, left: 0, right: 0}});
  const metrics = jest.replaceProperty(require('react-native-safe-area-context'), 'initialWindowMetrics', event(0));
  const bar = jest.replaceProperty(StatusBar, 'currentHeight', status);
  listing.mockImplementation(async (path: string) => JSON.stringify({data: {files: path === '/0:/'
    ? [{name: 'Summit.S01', mimeType: 'folder'}] : [{name: 'Summit.S01E01.mkv', mimeType: 'video/x-matroska'}]}}));
  try {
    await mount();
    const catalog = renderer.root.findByType(SafeAreaListener);
    await Renderer.act(async () => catalog.props.onChange(event(root)));
    for (const pass of ['cold', 'warm']) {
      await tapPosterNow('card_0');
      const page = renderer.root.findByProps({testID: 'series-detail'});
      const style = (testID: string) => StyleSheet.flatten(page.findByProps({testID}).props.style);
      const checkLayout = () => {
        expect(style('series-nav').marginTop).toBe(38);
        expect(style('series-status-ambient').height).toBe(38);
        expect(style('series-hero')).toMatchObject({width: '100%', aspectRatio: 16 / 9});
        expect(StyleSheet.flatten(page.findByType(FlatList).props.contentContainerStyle).paddingTop).toBeUndefined();
      };
      checkLayout();
      await navigationFrame();
      for (const top of [0, 14, 38]) {
        await Renderer.act(async () => {
          catalog.props.onChange(event(top));
          page.props.onChange(event(top));
        });
        checkLayout();
      }
      if (pass === 'cold') await pressControl('f_back');
    }
  } finally {
    metrics.restore();
    bar.restore();
    listing.mockImplementation(original);
  }
}, 30000);

test('Series shows tapped badges before measurement and keeps their space as episode specs arrive', async () => {
  const listing = NativeModules.SecurityVault.securePostDirectory;
  const original = listing.getMockImplementation();
  const show = {name: 'VisionQuest.S01.2026.2160p', mimeType: 'folder', metadata: {mediaType: 'tv', rating: '8.1'}};
  let finish!: () => void;
  const episodes = new Promise<void>(resolve => { finish = resolve; });
  listing.mockImplementation(async (path: string) => {
    if (path !== '/0:/') await episodes;
    return JSON.stringify({data: {files: path === '/0:/' ? [show] :
      [{name: 'VisionQuest.S01E01.2160p.WEB-DL.DDP5.1.Atmos.mkv', mimeType: 'video/x-matroska'}]}});
  });
  try {
    await mount();
    await tapPosterNow('card_0');
    const find = (testID: string) => renderer.root.findByProps({testID});
    const slot = find('series-metadata-slot');
    const actions = find('series-actions');
    const reserved = StyleSheet.flatten(slot.props.style).minHeight;
    expect(reserved).toBeGreaterThanOrEqual(24);
    const checkBadges = () => {
      expect(find('series-metadata-slot')).toBe(slot);
      expect(StyleSheet.flatten(slot.props.style).minHeight).toBe(reserved);
      expect(find('series-actions')).toBe(actions);
      const row = find('series-metadata');
      expect(StyleSheet.flatten(row.props.contentContainerStyle)).toMatchObject({opacity: 1, flexWrap: 'nowrap'});
      expect(row.findAllByType(Text).map(text => text.props.children)).toEqual(expect.arrayContaining(['2026', '★ 8.1', '4K']));
    };
    checkBadges();
    const play = actions.findByProps({focusId: 'series_start'});
    expect(play.props.disabled).toBe(true);
    expect(renderedText(play)).toContain('Play');
    await navigationFrame();
    await Renderer.act(async () => finish());
    checkBadges();
    expect(actions.findByProps({focusId: 'series_start'})).toBe(play);
    expect(play.props.disabled).toBe(false);
    expect(renderedText(find('series-metadata'))).toContain('1 Season');
    expect(renderedText(actions)).toContain('Start S1 E1');
  } finally {
    finish();
    listing.mockImplementation(original);
  }
}, 30000);

test('a cold series notification covers Home through sync and reserves controls during episode inspection', async () => {
  const old = NativeModules.AppUpdater;
  const show = {name: 'VisionQuest.S01', id: 'vision', mimeType: 'application/vnd.google-apps.folder'};
  const target = require('../src/libraryNotifications').titleKeys({item: show, episodes: []})[0];
  const consume = jest.fn().mockResolvedValue(null).mockResolvedValueOnce({kind: 'details', target});
  NativeModules.AppUpdater = {consumeLibraryIntent: consume, hasPendingTitleIntent: async () => true};
  const listing = NativeModules.SecurityVault.securePostDirectory;
  const original = listing.getMockImplementation();
  let finishCatalog!: () => void, finishEpisodes!: () => void;
  const catalog = new Promise<void>(resolve => { finishCatalog = resolve; });
  const episodes = new Promise<void>(resolve => { finishEpisodes = resolve; });
  listing.mockImplementation(async (path: string) => {
    const root = path === '/0:/';
    await (root ? catalog : episodes);
    return JSON.stringify({data: {files: root ? [show] : Array.from({length: 8}, (_, i) =>
      ({name: 'VisionQuest.S01E0' + (i + 1) + '.2160p.WEB-DL.DDP5.1.Atmos.mkv', mimeType: 'video/x-matroska'}))}});
  });
  const find = (testID: string) => renderer.root.findByProps({testID});
  const heights = () => ['series-metadata', 'series-actions', 'series-season-header']
    .map(id => StyleSheet.flatten(find(id).props.style).minHeight);
  try {
    await mount();
    await Renderer.act(async () => { jest.advanceTimersByTime(3500); });
    const cover = find('opening-notification');
    expect(StyleSheet.flatten(cover.props.style).backgroundColor).toBe('#07080C');
    expect(cover.findAllByType(ActivityIndicator)).toHaveLength(0);
    expect(cover.findAllByProps({testID: 'studio-spinner'})).toHaveLength(0);
    expect(cover.findAllByType(Text)).toHaveLength(0);
    for (const slot of ['notice-hero', 'notice-poster', 'notice-play']) {
      expect(find(slot).findByProps({testID: 'obsidian-shimmer'})).toBeTruthy();
    }
    expect(renderer.root.findAllByProps({importantForAccessibility: 'no-hide-descendants', pointerEvents: 'none'})
      .some(layer => layer.findAllByProps({focusId: 'hdr_brand'}).length)).toBe(true);
    await Renderer.act(async () => finishCatalog());
    expect(renderer.root.findAllByProps({testID: 'opening-notification'})).toHaveLength(0);
    const reserved = heights();
    expect(reserved).toEqual([expect.any(Number), 55, 44]);
    expect(find('series-actions').findByProps({focusId: 'series_start'}).props.disabled).toBe(true);
    for (const slot of ['badge', 'season']) {
      expect(find('series-' + slot + '-skeleton').props.pointerEvents).toBe('none');
    }
    await navigationFrame();
    await Renderer.act(async () => finishEpisodes());
    expect(heights()).toEqual(reserved);
    expect(renderedText(find('series-actions'))).toContain('Start S1 E1');
    expect(renderedText(find('series-season-header'))).toContain('Season 01');
    const badges = find('series-metadata');
    expect(badges.props.horizontal).toBe(true);
    expect(StyleSheet.flatten(badges.props.contentContainerStyle).flexWrap).toBe('nowrap');
    expect(renderedText(badges)).toContain('4K');
    expect(renderer.root.findAllByProps({testID: 'series-play-skeleton'})).toHaveLength(0);
  } finally {
    finishCatalog(); finishEpisodes();
    listing.mockImplementation(original);
    NativeModules.AppUpdater = old;
  }
}, 30000);

test('notification Details hydrates a punctuated movie before Home has credits or a backdrop', async () => {
  const old = NativeModules.AppUpdater;
  const file = {name: 'The.Fantastic_Four- First Steps.2025.2160p.mkv', id: 'first-steps', mimeType: 'video/x-matroska', size: 1000};
  const similar = [99102, 99103].map(id => ({...file, id: String(id), name: 'Related.' + id + '.2024.mkv',
    metadata: {tmdbId: id, mediaType: 'movie', originalLanguage: 'en'}}));
  const target = require('../src/libraryNotifications').titleKeys({item: file, episodes: []})[0];
  const consume = jest.fn().mockResolvedValue(null);
  NativeModules.AppUpdater = {consumeLibraryIntent: consume};
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [file, ...similar]}}));
  try {
    await mount();
    const movie = {id: 99101, title: 'The Fantastic 4: First Steps', vote_average: 7.5, release_date: '2025-07-25',
      poster_path: '/vertical.jpg', backdrop_path: '/landscape.jpg', original_language: 'en'};
    const images = {backdrops: [{file_path: '/english-wide.jpg', iso_639_1: 'en', width: 1920, height: 1080}], posters: [], logos: []};
    const cast = Array.from({length: 15}, (_, i) => ({id: i + 1, name: 'Actor ' + i, profile_path: '/cast' + i + '.jpg', order: i}));
    const requests: string[] = [];
    let finishCredits!: () => void;
    const credits = new Promise<void>(resolve => { finishCredits = resolve; });
    globalThis.fetch = jest.fn(async url => {
      const uri = String(url);
      requests.push(uri);
      if (uri.includes('/movie/99101?append_to_response=credits,images')) await credits;
      const result = uri.includes('/search/movie?query=The%20Fantastic%20Four%20First%20Steps') ? {results: [movie]} :
        uri.includes('/movie/99101/images') ? {id: movie.id, ...images} :
        uri.includes('/movie/99101?') ? {...movie, images, overview: 'Four explorers defend Earth.', credits: {cast}} : {};
      return new Response(JSON.stringify(result), {status: 200});
    });
    consume.mockResolvedValueOnce({kind: 'details', target});
    await Renderer.act(async () => DeviceEventEmitter.emit('LibraryNotification'));
    await Renderer.act(async () => { jest.advanceTimersByTime(500); });
    expect(requests.some(uri => uri.includes('/movie/99101?append_to_response=credits,images'))).toBe(true);
    const placeholders = renderer.root.findByProps({testID: 'cast-loading'});
    const avatars = placeholders.findAllByType(View).filter(view => view.props.testID === 'cast-placeholder');
    expect(avatars.length).toBe(4);
    for (const avatar of avatars) {
      expect(avatar.findByProps({testID: 'obsidian-shimmer'})).toBeTruthy();
    }
    const reserve = StyleSheet.flatten(placeholders.props.style).minHeight;
    expect(reserve).toBeGreaterThan(0);
    const chips = () => renderer.root.findByProps({testID: 'detail-meta-row'}).props;
    expect(chips().horizontal).toBe(true);
    expect(StyleSheet.flatten(chips().contentContainerStyle).flexWrap).toBe('nowrap');
    const rowHeight = StyleSheet.flatten(chips().style).minHeight;
    await Renderer.act(async () => finishCredits());
    await Renderer.act(async () => { jest.advanceTimersByTime(500); });
    expect(StyleSheet.flatten(chips().style).minHeight).toBe(rowHeight);
    expect(renderer.root.findAllByProps({testID: 'cast-placeholder'})).toHaveLength(0);
    expect(StyleSheet.flatten(renderer.root.findByProps({testID: 'cast-loaded'}).props.style).minHeight).toBe(reserve);
    const sectionMargin = (testID: string) => StyleSheet.flatten(renderer.root.findByProps({testID}).props.style).marginTop;
    expect(sectionMargin('cast-loaded')).toBe(24);
    expect(sectionMargin('detail-related')).toBe(12);
    const screen = renderedText(renderer.toJSON());
    expect(screen).toContain(movie.title);
    expect(screen).toContain('★ 7.5');
    const headings = ['External', 'Four explorers defend Earth.', 'MEDIAINFO', 'CAST & CREW', 'MORE LIKE THIS', 'ABOUT', 'Released'];
    expect(screen.slice(screen.indexOf('ABOUT'))).not.toContain('Four explorers defend Earth.');
    expect(screen).not.toContain('SYNOPSIS');
    for (const heading of headings) expect(screen).toContain(heading);
    const positions = headings.map(heading => screen.indexOf(heading));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(renderer.root.findByProps({testID: 'backdrop-incoming'}).props.source.uri).toContain('/english-wide.jpg');
    const people = renderer.root.findAllByType(FlatList).find(list => list.props.data?.[0]?.name === 'Actor 0');
    expect(people?.props.data).toHaveLength(12);
    expect(people?.findAllByProps({testID: 'cast-avatar'})[0].props.source.uri).toBe(TMDB_IMAGES + '/w185/cast0.jpg');
    expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
  } finally { NativeModules.AppUpdater = old; }
}, 20000);

test.each(['play', 'details', 'savedPlay', 'savedDetails'])('notification %s opens the correct movie through the live app', async kind => {
  const old = NativeModules.AppUpdater;
  const {titleKeys} = require('../src/libraryNotifications');
  const target = titleKeys({item: {name: savedMovie.fileName, id: savedMovie.id}, episodes: []})[0];
  const saved = kind.startsWith('saved');
  const consume = jest.fn().mockResolvedValue(null);
  NativeModules.AppUpdater = {consumeLibraryIntent: consume};
  const action = {kind, target};
  if (saved) consume.mockResolvedValueOnce(action);
  try {
    const task = {...savedMovie, noticeKey: target};
    loadSavedMovie(task);
    await mount();
    if (!saved) {
      consume.mockResolvedValueOnce(action);
      await Renderer.act(async () => DeviceEventEmitter.emit('LibraryNotification'));
    }
    if (kind.toLowerCase().endsWith('play')) {
      expect(renderer.root.findByType('Video' as any)).toBeDefined();
    } else {
      expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBeDefined();
      expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
    }
    if (saved) expect(NativeModules.DownloadEngine.reconcileDownloads).toHaveBeenCalledWith(savedMovie.filePath);
  } finally { NativeModules.AppUpdater = old; }
}, 20000);

test('deleted download disappears from the badge on foreground and can be restored, re-downloaded or removed', async () => {
  loadSavedMovie();
  await mount();
  const badge = () => renderer.root.findAllByProps({testID: 'download-badge'});
  expect(badge().length).toBeGreaterThan(0);
  const listeners = jest.mocked(AppState.addEventListener).mock.calls.filter(([event]) => event === 'change');
  const transition = (state: 'background' | 'active') => Renderer.act(async () => {
    listeners.forEach(([, fn]) => fn(state));
  });
  await transition('background');
  nextDiskCheck('missing');
  await transition('active');
  expect(NativeModules.DownloadEngine.reconcileDownloads).toHaveBeenCalledWith(null);
  expect(badge()).toHaveLength(0);
  nextDiskCheck('completed');
  await pressControl('hdr_dl');
  expect(renderedText(renderer.toJSON())).toContain('Play in App');
  await pressControl('dl_back_btn');
  expect(badge().length).toBeGreaterThan(0);
  nextDiskCheck('missing');
  await pressControl('hdr_dl');
  const text = renderedText(renderer.toJSON());
  expect(text).toContain('File deleted from device');
  expect(text).not.toMatch(/COMPLETED|100[.]0%|Play in App|External Player/);
  await pressLabel('Re-download');
  expect(NativeModules.DownloadEngine.redownload).toHaveBeenCalledWith(savedMovie.id);
  await pressLabel('Remove');
  expect(NativeModules.DownloadEngine.removeMissingDownload).toHaveBeenCalledWith(savedMovie.id);
  expect(NativeModules.DownloadEngine.deleteDownload).not.toHaveBeenCalled();
}, 20000);

test.each(['Play in App', 'External Player'])('Downloads checks newly deleted file before %s', async action => {
  const item = {...savedMovie, filePath: 'content://media/external/video/media/77'};
  loadSavedMovie(item);
  await mount();
  await pressControl('hdr_dl');
  nextDiskCheck('missing', item);
  await pressLabel(action);
  expect(NativeModules.DownloadEngine.reconcileDownloads).toHaveBeenLastCalledWith(item.filePath);
  expect(ToastAndroid.show).toHaveBeenCalledWith('File was deleted from storage', ToastAndroid.SHORT);
  expect(renderedText(renderer.toJSON())).toContain('File deleted from device');
  expect(NativeModules.VideoPlayerManager.playVideo).not.toHaveBeenCalled();
  expect(NativeModules.SecurityVault.prepareArchivePlayback).not.toHaveBeenCalled();
  expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
});

test.each(['entry', 'press'])('Detail uses online playback if local file disappears at %s', async when => {
  loadSavedMovie();
  if (when === 'press') {
    await AsyncStorage.setItem('gdstream_cw_history_v2', JSON.stringify({
      times: {[savedMovie.fileName]: 120}, durations: {[savedMovie.fileName]: 600},
    }));
  }
  await mount();
  if (when === 'entry') nextDiskCheck('missing');
  await pressControl('card_0');
  const action = () => renderer.root.findByProps({focusId: 'detail_dl_btn'}).props.accessibilityLabel;
  expect(NativeModules.DownloadEngine.reconcileDownloads).toHaveBeenCalledWith(savedMovie.filePath);
  expect(action()).toBe(when === 'entry' ? 'Download' : 'Saved');
  expect(renderedText(renderer.root.findByProps({focusId: 'detail_play_btn'}))).toContain(when === 'press' ? 'Resume' : 'Play');
  if (when === 'press') nextDiskCheck('missing');
  await pressControl('detail_play_btn');
  expect(renderer.root.findByType('Video' as any).props.source.uri).toBe(savedMovie.url);
  expect(NativeModules.SecurityVault.prepareArchivePlayback).toHaveBeenCalledWith(savedMovie.url);
  await pressControl('player_back');
  await settleDock();
  await pressControl('mini_close');
  await pressControl('card_0');
  expect(action()).toBe('Download');
});

test('Detail sends the online URL to External Player when the local copy disappears', async () => {
  loadSavedMovie();
  await mount();
  await pressControl('card_0');
  nextDiskCheck('missing');
  await pressControl('detail_ext_btn');
  await Renderer.act(async () => { jest.advanceTimersByTime(32); });
  expect(NativeModules.VideoPlayerManager.playVideo).toHaveBeenCalledWith(savedMovie.url, expect.any(String));
});

test.each(['content://media/external/video/media/77', 'file:///downloads/Clock.2025.1080p.mkv'])(
  'verified downloads keep their original URI for offline playback (%s)', async filePath => {
    loadSavedMovie({...savedMovie, filePath});
    await mount();
    await pressControl('hdr_dl');
    await pressControl('dl_item_0');
    expect(renderer.root.findByType('Video' as any).props.source.uri).toBe(filePath);
  },
);

test('episode Details follows real download events and preserves active and completed task actions', async () => {
  const impact = jest.spyOn(onyxHaptics, 'impact');
  const confirm = jest.spyOn(onyxHaptics, 'confirm');
  const engine = NativeModules.DownloadEngine;
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const fileName = 'Nightfall.S01E01.1080p.mkv';
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {id: 'ep1', name: fileName, mimeType: 'video/x-matroska', size: 1000},
  ]}}));
  engine.startDownload = jest.fn().mockResolvedValue(undefined);
  const task = {id: 'ep1', fileName, title: 'Nightfall', status: 'downloading', totalBytes: 1000, speedBytesPerSec: 100};
  const update = async (props: object) => Renderer.act(async () => DeviceEventEmitter.emit('onDownloadUpdate', [{...task, ...props}]));
  const tile = () => renderer.root.findByProps({focusId: 'detail_dl_btn'});
  try {
    await mount();
    await pressControl('card_0');
    expect(tile().props.accessibilityLabel).toBe('Download');
    NativeModules.OnyxHaptics.tick.mockClear();
    await pressControl('detail_dl_btn');
    expect(NativeModules.OnyxHaptics.tick).toHaveBeenCalledTimes(1);
    expect(engine.startDownload).toHaveBeenCalledWith(expect.any(String), fileName, expect.any(String), expect.any(String));
    await update({progress: 24, downloadedBytes: 240});
    expect(tile().props.accessibilityLabel).toBe('Downloading, 24%');
    expect(renderedText(tile().findByProps({testID: 'download-orbit'}))).toContain('24%');
    await update({progress: 83.5, downloadedBytes: 835});
    expect(renderedText(tile())).toContain('83%');
    expect(impact).not.toHaveBeenCalled(); // No second pulse from an immediate download event.
    await update({progress: 100, downloadedBytes: 1000});
    expect(renderedText(tile())).toContain('99%');
    await update({status: 'paused', progress: 83, downloadedBytes: 830});
    expect(tile().props.accessibilityLabel).toBe('Paused');
    expect(tile().findByProps({testID: 'download-orbit'})).toBeTruthy();
    await update({status: 'error', progress: 83, downloadedBytes: 830});
    expect(tile().props.accessibilityLabel).toBe('Failed');
    await pressControl('detail_dl_btn');
    expect(renderer.root.findByProps({focusId: 'dl_item_0'})).toBeTruthy();
    await pressControl('dl_back_btn');
    await pressControl('card_0');
    await update({status: 'completed', progress: 100, downloadedBytes: 1000, filePath: '/downloads/episode.mkv'});
    expect(renderedText(tile())).toContain('Saved');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(tile().findAllByProps({testID: 'download-orbit'})).toHaveLength(0);
    const saved = tile();
    expect(saved.props.accessibilityHint).toBe('Open Downloads');
    await pressControl('detail_dl_btn');
    expect(engine.openDownloadFolder).not.toHaveBeenCalled();
    expect(renderer.root.findByProps({focusId: 'dl_back_btn'}).props.accessibilityLabel).toBe('Back to details');
    expect(renderer.root.findAllByProps({nativeID: 'dl_item_0'}).length).toBeGreaterThan(0);
    expect(renderer.root.findAllByProps({nativeID: 'detail_dl_btn'})).toHaveLength(0);
    await pressControl('dl_back_btn');
    expect(tile()).toBe(saved);
    await pressControl('detail_dl_btn');
    const handler = back.mock.calls.filter(([name]) => name === 'hardwareBackPress').pop()![1];
    await Renderer.act(async () => { expect(handler({type: 'hardwareBackPress', timeStamp: Date.now()})).toBe(true); });
    expect(tile()).toBe(saved);
    expect(renderer.root.findAllByProps({focusId: 'dl_back_btn'})).toHaveLength(0);
    expect(engine.startDownload).toHaveBeenCalledTimes(1);
    expect(engine.openDownloadFolder).not.toHaveBeenCalled();
  } finally { back.mockRestore(); impact.mockRestore(); confirm.mockRestore(); delete engine.startDownload; }
}, 20000);

test('downloads render a clean episode caption and route glass controls to the native task', async () => {
  const engine = NativeModules.DownloadEngine;
  const task = {id: 'pilot', title: 'Series', fileName: 'Series.S01E01.The.Pilot.1080p.WEB-DL.Multi.mkv',
    progress: 23, speedBytesPerSec: 1048576, downloadedBytes: 23, totalBytes: 100, status: 'downloading'};
  engine.getDownloads.mockResolvedValueOnce([task]);
  const control = (focusId: string) => renderer.root.findByProps({focusId});
  await mount();
  await Renderer.act(async () => control('hdr_dl').props.onPress());
  expect(renderedText(renderer.toJSON())).toContain('S01E01 • The Pilot');
  expect(renderedText(renderer.toJSON())).not.toContain(task.fileName);
  await Renderer.act(async () => control('dl_folder').props.onPress());
  expect(engine.openDownloadFolder).toHaveBeenCalledTimes(1);
  await Renderer.act(async () => control('dl_item_0').props.onPress());
  expect(engine.pauseDownload).toHaveBeenCalledWith(task.id);
  await Renderer.act(async () => DeviceEventEmitter.emit('onDownloadUpdate', [{...task, status: 'paused'}]));
  await Renderer.act(async () => control('dl_item_0').props.onPress());
  expect(engine.resumeDownload).toHaveBeenCalledWith(task.id);
  const remove = renderer.root.findByProps({accessibilityLabel: 'Delete download: Series'});
  await Renderer.act(async () => remove.props.onPress());
  expect(engine.deleteDownload).toHaveBeenCalledWith(task.id);
  const animate = jest.spyOn(LayoutAnimation, 'configureNext');
  try {
    await Renderer.act(async () => DeviceEventEmitter.emit('onDownloadUpdate', []));
    expect(animate).toHaveBeenCalledWith(LayoutAnimation.Presets.easeInEaseOut);
    expect(renderedText(renderer.toJSON())).toContain('No Downloads Yet');
  } finally { animate.mockRestore(); }
});

test.each(['dv', 'hdr'])('compact format tiles dismiss without playback, then start the chosen %s engine', async mode => {
  NativeModules.SecurityVault.listZipMediaEntries.mockResolvedValueOnce(JSON.stringify([{
    name: 'feature.m2ts', link: 'http://127.0.0.1/zip/id/feature.m2ts', durationSec: 1200,
    mediaInfo: {hasDV: true, hasHDR: true, languages: []},
  }]));
  const spring = Animated.spring;
  let finish!: (result: {finished: boolean}) => void;
  const motion = jest.spyOn(Animated, 'spring').mockImplementation((value, config) => {
    const animation = spring(value, config);
    return config.stiffness === 420 ? {...animation, start: cb => { finish = cb!; }} : animation;
  });
  const press = (focusId: string) => Renderer.act(async () => renderer.root.findByProps({focusId}).props.onPress());
  try {
    await mount();
    await pressControl('card_0');
    await press('detail_play_btn');
    const modal = renderer.root.findByType(ChoiceModal);
    expect(StyleSheet.flatten(modal.props.cardStyle).backgroundColor).toBe('#12141B');
    const tiles = modal.findByProps({testID: 'format-tiles'});
    expect(StyleSheet.flatten(tiles.props.style)).toMatchObject({flexDirection: 'row', alignItems: 'stretch'});
    const choices = tiles.findAll(node => !!node.props.focusId);
    expect(choices.map(node => node.props.focusId)).toEqual(['hdr_dv_btn', 'hdr_10_btn']);
    for (const tile of choices) expect(StyleSheet.flatten(tile.props.style)).toMatchObject({flex: 1, minHeight: 88});
    const labels = renderedText(modal);
    for (const label of ['Play Format', 'Dolby Vision', 'Dynamic HDR', 'HDR10', 'Standard HDR']) expect(labels).toContain(label);
    expect(labels).not.toMatch(/Cancel|TMDB Movie Title|SELECT DISPLAY FORMAT/);
    if (mode === 'dv') await press('hdr_close_btn');
    else await Renderer.act(async () => modal.findByProps({testID: 'choice-backdrop'}).props.onPress());
    expect(modal.props.control.closing).toBe(true);
    expect(NativeModules.VideoPlayerManager.setPreferredHdrMode).not.toHaveBeenCalled();
    await Renderer.act(async () => finish({finished: true}));
    expect(renderer.root.findAllByType(ChoiceModal)).toHaveLength(0);
    await press('detail_play_btn');
    await press(mode === 'dv' ? 'hdr_dv_btn' : 'hdr_10_btn');
    expect(NativeModules.VideoPlayerManager.setPreferredHdrMode).toHaveBeenCalledWith(mode);
  } finally { motion.mockRestore(); }
}, 20000);

test('long-pressing the wordmark opens frosted logs without a second Device specs shortcut', async () => {
  const manager = NativeModules.VideoPlayerManager;
  manager.getDeviceHdrCapabilities.mockResolvedValueOnce({manufacturer: 'Xiaomi', model: 'Test panel', sdkInt: 35,
    androidVersion: '15', dv: true, hdr10: true, hdr10Plus: false, hlg: false, displayHdrTypes: [1], hardwareDecoders: ['c2.qti.hevc.decoder']});
  manager.getRecentDebugLog = jest.fn().mockResolvedValue('[DEVICE_HDR_CAPS] dv=true');
  await mount();
  expect(renderedText(renderer.toJSON())).not.toContain('DV • HDR10');
  expect(renderer.root.findAllByProps({focusId: 'hdr_device'})).toHaveLength(0);
  expect(renderer.root.findAllByProps({focusId: 'hdr_logs'})).toHaveLength(0);
  const press = async (focusId: string) => Renderer.act(async () => renderer.root.findByProps({focusId}).props.onPress());
  await openLogsShortcut();
  expect(renderer.root.findByProps({testID: 'swipe-sheet'}).findByType(GlassSurface)).toBeTruthy();
  expect(renderer.root.findByProps({testID: 'sheet-drag-header'}).findByProps({focusId: 'logs_copy'})).toBeTruthy();
  expect(renderedText(renderer.toJSON())).toMatch(/\[DEVICE_HDR_CAPS\]\s+dv=true/);
  expect(renderer.root.findAllByProps({focusId: 'logs_device'})).toHaveLength(0);
  expect(renderedText(renderer.toJSON())).not.toContain('Device specs');
  await press('diagnostics_close');
  await Renderer.act(async () => { jest.advanceTimersByTime(500); });
  expect(renderedText(renderer.toJSON())).not.toContain('Debug Logs');
});

test('Copy All requests the full live buffer and shows temporary success only after the clipboard accepts it', async () => {
  const manager = NativeModules.VideoPlayerManager;
  manager.getRecentDebugLog = jest.fn().mockResolvedValue('[2026-12-07 00:00:00.001] [PCM_BOOST] preview');
  const copyAll = jest.fn().mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('Clipboard unavailable'));
  NativeModules.DebugClipboard.copyAll = copyAll;
  try {
    await mount();
    await openLogsShortcut();
    await pressControl('logs_copy');
    expect(copyAll).toHaveBeenCalledWith();
    expect(renderedText(renderer.toJSON())).toContain('Copied');
    await Renderer.act(async () => { jest.advanceTimersByTime(1500); });
    expect(renderedText(renderer.toJSON())).toContain('Copy All');
    await pressControl('logs_copy');
    expect(renderedText(renderer.toJSON())).toContain('Could not copy the debug log.');
    expect(renderedText(renderer.toJSON())).not.toContain('Copied');
  } finally { delete NativeModules.DebugClipboard; }
});

test('the minimal hub shows the installed version and leaves sound and diagnostics out by default', async () => {
  const oldUpdater = NativeModules.AppUpdater;
  NativeModules.AppUpdater = {getInstalledVersion: jest.fn(async () => ({versionName: '2.5.7', versionCode: 442}))};
  try {
    await mount();
    const list = renderer.root.findAllByType(FlatList)[0];
    const scroll = jest.spyOn(list.instance, 'scrollToOffset').mockImplementation(() => {});
    await pressControl('hdr_brand');
    expect(scroll).toHaveBeenCalledWith({offset: 0, animated: true});
    expect(renderer.root.findAllByType(Modal)).toHaveLength(0);
    expect(renderer.root.findAllByProps({focusId: 'hdr_refresh'})).toHaveLength(0);
    const brand = renderer.root.findByProps({focusId: 'hdr_brand'});
    expect(brand.props.onLongPress).toBeUndefined();
    expect(brand.props.accessibilityHint).toBeUndefined();
    const avatar = renderer.root.findByProps({testID: 'header-avatar'});
    expect(avatar.props.collapsable).toBe(false);
    expect(avatar.instance.measureInWindow).toBeDefined();
    await pressControl('hdr_profile');
    const hub = renderer.root.findByProps({testID: 'profile-hub'});
    const text = renderedText(hub);
    for (const label of ['Profiles', 'Manage', 'Preferences', 'Remember last profile on launch',
      'Skip profile picker when opening Onyx', 'Library & System', 'Sync Catalog', 'Refresh movies & series from Drive',
      'Device & Display Specs', 'Check for Updates', 'Log Out', 'Version: 2.5.7 (442)']) expect(text).toContain(label);
    for (const label of ['Active Profile', 'Switch Profile', 'Devices:', 'Startup Sound', 'Preview',
      'Developer', 'Debug Logs', 'Disable Debug Mode']) expect(text).not.toContain(label);
    expect(NativeModules.DebugClipboard.setDebugModeEnabled).not.toHaveBeenCalled();
    const remember = () => hub.findByProps({accessibilityLabel: 'Remember last profile on launch'});
    await Renderer.act(async () => remember().props.onPress());
    expect(remember().props.accessibilityState.checked).toBe(true);
    await pressLabel('Device & Display Specs');
    expect(renderer.root.findByProps({testID: 'swipe-sheet'}).findByType(GlassSurface)).toBeDefined();
    expect(renderedText(renderer.root.findByProps({testID: 'swipe-sheet'}))).not.toContain('Check for Updates');
    expect(renderer.root.findAllByProps({focusId: 'diagnostics_update'})).toHaveLength(0);
    await pressControl('diagnostics_close');
    await Renderer.act(async () => { jest.advanceTimersByTime(500); });
    expect(renderer.root.findAllByProps({focusId: 'logs_copy'})).toHaveLength(0);
  } finally { NativeModules.AppUpdater = oldUpdater; }
});

test('only an exact submitted command toggles the native writer, shortcut and developer rows together', async () => {
  const setMode = NativeModules.DebugClipboard.setDebugModeEnabled;
  const toast = ToastAndroid.show;
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  const brand = () => renderer.root.findByProps({focusId: 'hdr_brand'}).props;
  const input = () => renderer.root.findByType(TextInput);
  try {
    await mount();
    await pressControl('hdr_search');
    writeDebugLog('TEST', 'default off');
    expect(NativeModules.SecurityVault.writeDebugLog).not.toHaveBeenCalled();
    await submitSearch('/settings/film');
    expect(input().props.value).toBe('/settings/film');
    await Renderer.act(async () => input().props.onChangeText('/settings/'));
    await Renderer.act(async () => jest.advanceTimersByTime(250));
    expect(setMode).not.toHaveBeenCalled();
    dismiss.mockClear();
    await submitSearch('  /SeTTings/  ');
    expect(dismiss).toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith('Debug Mode Enabled', ToastAndroid.SHORT);
    expect(brand().onLongPress).toBeDefined();
    writeDebugLog('TEST', 'enabled');
    expect(NativeModules.SecurityVault.writeDebugLog).toHaveBeenCalledWith('TEST', 'enabled');
    await Renderer.act(async () => jest.advanceTimersByTime(300));
    expect(input().props.value).toBe('');
    await pressControl('hdr_profile');
    const hub = renderer.root.findByProps({testID: 'profile-hub'});
    expect(renderedText(hub)).toContain('Developer');
    expect(renderedText(hub)).toContain('Debug Logs');
    await pressLabel('Disable Debug Mode');
    expect(renderedText(hub)).not.toContain('Debug Logs');
    writeDebugLog('TEST', 'after disable');
    expect(NativeModules.SecurityVault.writeDebugLog).not.toHaveBeenCalledWith('TEST', 'after disable');
    await Renderer.act(async () => hub.findByProps({accessibilityLabel: 'Back'}).props.onPress());
    expect(brand().onLongPress).toBeUndefined();
    await submitSearch('/settings/');
    await submitSearch('/settings/');
    expect(toast).toHaveBeenCalledWith('Debug Mode Disabled', ToastAndroid.SHORT);
    expect(setMode.mock.calls).toEqual([[true], [false], [true], [false]]);
    expect(brand().onLongPress).toBeUndefined();
    expect(input().props.value).toBe('');
    setMode.mockRejectedValueOnce(new Error('bridge unavailable'));
    await submitSearch('/settings/');
    expect(brand().onLongPress).toBeUndefined();
  } finally {
    dismiss.mockRestore();
  }
});

test('the avatar rail stays compact and only the footer absorbs spare space with Developer off or on', async () => {
  await mount();
  const layout = () => {
    const hub = renderer.root.findByProps({testID: 'profile-hub'});
    const lists = hub.findAllByType(ScrollView);
    const rail = lists.find(list => list.props.horizontal)!;
    const body = lists.find(list => !list.props.horizontal)!;
    const logout = hub.findByProps({accessibilityLabel: 'Log Out'});
    return {
      rail: StyleSheet.flatten(rail.props.style),
      spacing: StyleSheet.flatten(rail.props.contentContainerStyle),
      body: StyleSheet.flatten(body.props.contentContainerStyle),
      footer: StyleSheet.flatten(logout.parent!.props.style),
    };
  };
  await pressControl('hdr_profile');
  const off = layout();
  expect(off.body.flexGrow).toBe(1);
  expect(off.body.paddingBottom).toBe(16);
  expect(off.body.justifyContent).not.toBe('space-between');
  expect(off.rail).toMatchObject({flexGrow: 0, flexShrink: 0});
  expect(off.footer).toMatchObject({marginTop: 'auto', paddingTop: 24});
  await Renderer.act(async () => renderer.root.findByProps({testID: 'profile-hub'})
    .findByProps({accessibilityLabel: 'Back'}).props.onPress());
  await enableDebugMode();
  await pressControl('hdr_profile');
  expect(renderedText(renderer.toJSON())).toContain('Developer');
  expect(layout()).toEqual(off);
});

test.each(['Search', 'Settings'])('Debug Mode survives a remount until explicitly disabled from %s', async source => {
  const native = NativeModules.DebugClipboard;
  const shortcut = () => renderer.root.findByProps({focusId: 'hdr_brand'}).props.onLongPress;
  const restart = async () => {
    await Renderer.act(async () => renderer.unmount());
    await mount();
  };
  await mount();
  expect(shortcut()).toBeUndefined();
  await enableDebugMode();
  expect(await AsyncStorage.getItem('debugModeEnabled')).toBe('true');
  await restart();
  expect(native.setDebugModeEnabled.mock.calls).toEqual([[true]]);
  expect(shortcut()).toBeDefined();
  writeDebugLog('TEST', 'restored');
  expect(NativeModules.SecurityVault.writeDebugLog).toHaveBeenCalledWith('TEST', 'restored');
  await pressControl('hdr_profile');
  const hub = renderer.root.findByProps({testID: 'profile-hub'});
  expect(renderedText(hub)).toContain('Developer');
  if (source === 'Settings') {
    await pressLabel('Disable Debug Mode');
  } else {
    await Renderer.act(async () => hub.findByProps({accessibilityLabel: 'Back'}).props.onPress());
    await pressControl('hdr_search');
    await submitSearch('/settings/');
  }
  expect(await AsyncStorage.getItem('debugModeEnabled')).toBe('false');
  await restart();
  expect(native.setDebugModeEnabled.mock.calls).toEqual([[true], [false]]);
  expect(shortcut()).toBeUndefined();
  await pressControl('hdr_profile');
  expect(renderedText(renderer.toJSON())).not.toContain('Developer');
  writeDebugLog('TEST', 'still disabled');
  expect(NativeModules.SecurityVault.writeDebugLog).not.toHaveBeenCalledWith('TEST', 'still disabled');
});

test('unmounting while enabling debug mode does not issue a second command or revoke the opt-in', async () => {
  const native = NativeModules.DebugClipboard;
  let acknowledge!: (enabled: boolean) => void;
  native.setDebugModeEnabled.mockReturnValueOnce(new Promise<boolean>(resolve => { acknowledge = resolve; }));
  await mount();
  await enableDebugMode();
  writeDebugLog('TEST', 'pending');
  expect(NativeModules.SecurityVault.writeDebugLog).not.toHaveBeenCalledWith('TEST', 'pending');
  await Renderer.act(async () => renderer.unmount());
  native.getDebugModeEnabled.mockResolvedValueOnce(true);
  await mount();
  await Renderer.act(async () => acknowledge(true));
  expect(native.setDebugModeEnabled.mock.calls).toEqual([[true]]);
  expect(await AsyncStorage.getItem('debugModeEnabled')).toBe('true');
  expect(renderer.root.findByProps({focusId: 'hdr_brand'}).props.onLongPress).toBeDefined();
});

test('a stale JS opt-in cannot reactivate native logging after a saved disable', async () => {
  await AsyncStorage.setItem('debugModeEnabled', 'true');
  await mount();
  expect(renderer.root.findByProps({focusId: 'hdr_brand'}).props.onLongPress).toBeUndefined();
  expect(NativeModules.DebugClipboard.setDebugModeEnabled).not.toHaveBeenCalled();
  expect(await AsyncStorage.getItem('debugModeEnabled')).toBe('false');
});

test('an early Search command waits for the saved native choice before toggling it', async () => {
  const native = NativeModules.DebugClipboard;
  let restore!: (enabled: boolean) => void;
  native.getDebugModeEnabled.mockReturnValueOnce(new Promise<boolean>(resolve => { restore = resolve; }));
  await mount();
  await pressControl('hdr_search');
  await submitSearch('/settings/');
  expect(native.setDebugModeEnabled).not.toHaveBeenCalled();
  await Renderer.act(async () => restore(true));
  expect(native.setDebugModeEnabled.mock.calls).toEqual([[false]]);
  expect(await AsyncStorage.getItem('debugModeEnabled')).toBe('false');
});

describe('inline trailer', () => {
  const vault = NativeModules.SecurityVault;
  const stage = () => renderer.root.findByProps({testID: 'trailer-stage'});
  const signal = async (action: string) => Renderer.act(async () =>
    stage().props.onTrailerAction({nativeEvent: {action}}));

  beforeEach(() => {
    vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
      {id: 'film', name: 'Movie.2025.mkv', mimeType: 'video/x-matroska'},
      {id: 'other', name: 'Second.2024.mkv', mimeType: 'video/x-matroska'},
    ]}}));
    vault.resolveVerifiedTrailer = jest.fn(async (cacheKey: string) => ({available: true, cacheKey}));
    vault.playYoutubeTrailer = jest.fn();
  });
  afterEach(() => {
    delete vault.resolveVerifiedTrailer;
    delete vault.playYoutubeTrailer;
  });

  test('inline trailer masks the status inset before reveal and shares the portrait seek pill', async () => {
    await mount();
    await pressControl('card_0');
    await pressControl('detail_trailer_btn');
    const get = (testID: string) => renderer.root.findByProps({testID});
    const backing = get('inline-video-backing');
    const slot = StyleSheet.flatten(get('inline-trailer').props.style);
    expect(backing.props.pointerEvents).toBe('none');
    expect(StyleSheet.flatten(backing.props.style)).toMatchObject({
      position: 'absolute', top: 0, left: 0, right: 0, height: slot.top + slot.height,
      opacity: 1, backgroundColor: '#000000',
    });
    expect(get('inline-trailer').findAllByProps({testID: 'inline-video-backing'})).toHaveLength(0);
    await signal('ready');
    const original = stage();
    for (const seconds of [10, 20, 30]) {
      await signal('seekForward');
      expect(renderedText(get('seek-feedback-pill'))).toBe(`+ ${seconds}s »`);
      expect(stage().props.seekSide).toBe('right');
    }
    await signal('seekBack');
    expect(renderedText(get('seek-feedback-pill'))).toBe('« 10s -');
    expect(stage().props.seekSide).toBe('left');
    await Renderer.act(async () => { jest.advanceTimersByTime(800); });
    expect(stage()).toBe(original);
    expect(stage().props.seekSide).toBeUndefined();
    expect(renderer.root.findAllByProps({testID: 'seek-feedback-pill'})).toHaveLength(0);
    await signal('fullscreen');
    expect(renderer.root.findAllByProps({testID: 'inline-video-backing'})).toHaveLength(0);
  });

  test('the first native Settings tap after each fullscreen entry owns the header and disables the pan', async () => {
    await mount();
    await pressControl('card_0');
    await pressControl('detail_trailer_btn');
    await signal('ready');
    const original = stage();
    const key = original.props.cacheKey;
    for (let entry = 0; entry < 2; entry++) {
      await signal('fullscreen');
      expect(stage()).toBe(original);
      expect(stage().props).toMatchObject({cacheKey: key, fullscreen: true});
      expect(renderer.root.findAllByProps({testID: 'trailer-loading-back'})).toHaveLength(0);
      // No timer advance, volume key or HUD visibility cycle before the native tap.
      expect(watchGesture('trailer-pan')).toMatchObject({enabled: true, hitSlop: {top: -88, bottom: -76}});
      await signal('settings');
      expect(watchGesture('trailer-pan').enabled).toBe(false);
      await signal('dismissed');
      await signal('back');
      expect(stage().props.fullscreen).toBe(false);
      expect(stage()).toBe(original);
    }
  }, 20000);

  test('starts in portrait with cancel and scrollable Details, keeps the same stage through fullscreen and Back', async () => {
    const back = jest.spyOn(BackHandler, 'addEventListener');
    const hardwareBack = async () => {
      const handler = back.mock.calls.filter(([name]) => name === 'hardwareBackPress').pop()![1];
      await Renderer.act(async () => { expect(handler({type: 'hardwareBackPress', timeStamp: Date.now()})).toBe(true); });
    };
    try {
      await mount();
      await pressControl('card_0');
      await pressControl('detail_trailer_btn');
      expect(NativeModules.IntroSoundModule.stopIntroSound).toHaveBeenCalled();
      expect(vault.playYoutubeTrailer).not.toHaveBeenCalled();
      const original = stage();
      expect(original.props.fullscreen).toBe(false);
      expect(renderedText(renderer.toJSON())).toContain('Loading trailer...');
      expect(renderer.root.findByProps({testID: 'detail-scroll'})).toBeTruthy();
      expect(renderer.root.findAllByProps({focusId: 'mini_close'})).toHaveLength(0);
      expect(watchGesture('trailer-pan').enabled).toBe(false);
      await signal('ready');
      const swipe = async (dy: number) => Renderer.act(async () => {
        const pan = watchGesture('trailer-pan');
        pan.onBegin({absoluteY: 120});
        pan.onUpdate({absoluteY: 120 + dy});
        pan.onEnd({absoluteY: 120 + dy, velocityY: 0}, true);
      });
      expect(watchGesture('trailer-pan')).toMatchObject({enabled: true, failOffsetY: 8, hitSlop: {bottom: -52}});
      await swipe(90);
      expect(stage().props.fullscreen).toBe(false);
      expect(renderer.root.findAllByProps({testID: 'miniplayer'})).toHaveLength(0);
      await swipe(-80);
      expect(stage().props.fullscreen).toBe(true);
      await signal('hidden');
      expect(watchGesture('trailer-pan').enabled).toBe(false);
      await signal('shown');
      await swipe(80);
      expect(stage().props.fullscreen).toBe(false);
      await signal('fullscreen');
      expect(stage()).toBe(original);
      expect(stage().props.fullscreen).toBe(true);
      await hardwareBack();
      expect(stage()).toBe(original);
      expect(stage().props.fullscreen).toBe(false);
      await hardwareBack();
      expect(renderer.root.findAllByProps({testID: 'trailer-stage'})).toHaveLength(0);
      expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBeTruthy();
      await pressControl('detail_trailer_btn');
      const close = renderer.root.findByProps({testID: 'trailer-loading-back'});
      expect(close.props.accessibilityLabel).toBe('Close trailer');
      await Renderer.act(async () => close.props.onPress());
      expect(renderer.root.findAllByProps({testID: 'trailer-stage'})).toHaveLength(0);
    } finally { back.mockRestore(); }
  }, 30000);

  test('releases the floating movie before a trailer, then removes the trailer for Play', async () => {
    await mount();
    await pressControl('card_0');
    await pressControl('detail_play_btn');
    await firstFrame();
    await pressControl('player_back');
    await settleDock();
    await pressControl('card_1');
    expect(renderer.root.findByProps({focusId: 'mini_close'})).toBeTruthy();
    await pressControl('detail_trailer_btn');
    expect(stage().props.fullscreen).toBe(false);
    expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
    expect(renderer.root.findAllByProps({focusId: 'mini_close'})).toHaveLength(0);
    await pressControl('detail_play_btn');
    expect(renderer.root.findAllByProps({testID: 'trailer-stage'})).toHaveLength(0);
    expect(renderer.root.findByType('Video' as any)).toBeTruthy();
  }, 30000);
});

test('Device specs shows HDR tiles and decoders, and signs out only on explicit confirmation', async () => {
  const logout = jest.fn();
  NativeModules.VideoPlayerManager.getDeviceHdrCapabilities.mockResolvedValueOnce({
    manufacturer: 'Acme', model: 'Panel', androidVersion: '15', sdkInt: 35, displayHdrTypes: [1, 2],
    hardwareDecoders: ['vendor.hardware.hevc'], dv: true, hdr10: true, hdr10Plus: false, hlg: false,
  });
  await mount(undefined, logout);
  await pressControl('hdr_profile');
  await pressLabel('Device & Display Specs');
  const read = () => renderedText(renderer.toJSON());
  for (const text of ['Acme Panel', 'Android 15 • SDK 35', 'Dolby Vision', 'HDR10+', 'HLG', 'Not Supported',
    '1 • 2', 'vendor.hardware.hevc']) expect(read()).toContain(text);
  const specs = renderer.root.findByProps({testID: 'swipe-sheet'});
  expect(renderedText(specs)).not.toMatch(/log ?out/i);
  expect(specs.findAllByProps({focusId: 'account_logout'})).toHaveLength(0);
  await pressControl('diagnostics_close');
  await Renderer.act(async () => { jest.advanceTimersByTime(500); });
  await pressLabel('Log Out');
  expect(read()).toContain('Log out of Onyx?');
  expect(logout).not.toHaveBeenCalled();
  const sheet = renderer.root.findByProps({testID: 'swipe-sheet'});
  expect(sheet.findByType(GlassSurface)).toBeTruthy();
  await Renderer.act(async () => sheet.props.onLayout({nativeEvent: {layout: {height: 195}}}));
  await Renderer.act(async () => { jest.advanceTimersByTime(1000); });
  const drag = sheet.findByProps({testID: 'sheet-drag-header'}).props;
  const touch = sheetTouch(), down = touch();
  drag.onStartShouldSetResponderCapture(down);
  drag.onResponderGrant(down);
  const pull = touch(100, 400);
  drag.onResponderMove(pull);
  await Renderer.act(async () => drag.onResponderRelease(pull));
  await Renderer.act(async () => { jest.advanceTimersByTime(1000); });
  expect(read()).toContain('Device & Display Specs');
  expect(logout).not.toHaveBeenCalled();
  await pressLabel('Log Out');
  await Renderer.act(async () => renderer.root.findByType(Modal).props.onRequestClose());
  await Renderer.act(async () => { jest.advanceTimersByTime(1000); });
  expect(read()).toContain('Device & Display Specs');
  await pressLabel('Log Out');
  await pressControl('studio_cancel');
  await Renderer.act(async () => { jest.advanceTimersByTime(1000); });
  expect(read()).toContain('Device & Display Specs');
  expect(logout).not.toHaveBeenCalled();
  await pressLabel('Log Out');
  await pressControl('studio_confirm');
  await Renderer.act(async () => { jest.advanceTimersByTime(1500); });
  expect(logout).toHaveBeenCalledTimes(1);
});

test('Android Back closes overlays and returns to Home before starting the two-second exit window', async () => {
  type Listener = Parameters<typeof BackHandler.addEventListener>[1];
  const listeners = new Set<Listener>();
  const sub = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, handler) => {
    listeners.add(handler);
    return {remove: () => listeners.delete(handler)};
  });
  const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => {});
  const advance = (ms: number) => Renderer.act(async () => { jest.advanceTimersByTime(ms); });
  const back = async () => {
    await Renderer.act(async () => {
      const [dialog] = renderer.root.findAllByType(Modal);
      if (dialog) dialog.props.onRequestClose();
      else expect(Array.from(listeners).reverse().some(handle =>
        handle({type: 'hardwareBackPress', timeStamp: Date.now()}))).toBe(true);
    });
  };
  const prompt = () => renderer.root.findAllByProps({testID: 'home-exit-prompt'})[0];
  try {
    await mount();
    await pressControl('hdr_search');
    await openLogsShortcut();
    expect(renderedText(renderer.toJSON())).toContain('Debug Logs');
    await back();
    await advance(1500);
    expect(renderer.root.findByProps({focusId: 'hdr_search'}).props.accessibilityState.expanded).toBe(true);
    await back();
    expect(renderer.root.findByProps({focusId: 'hdr_search'}).props.accessibilityState.expanded).toBe(false);
    expect(prompt()).toBeUndefined();
    for (const id of ['movies', 'series', 'watchlist']) {
      await pressControl('dock_' + id);
      await back();
      expect(renderer.root.findByProps({focusId: 'dock_all'}).props.accessibilityState.selected).toBe(true);
      expect(prompt()).toBeUndefined();
    }

    NativeModules.OnyxHaptics.tick.mockClear();
    await back();
    expect(renderer.root.findAllByType(Modal)).toHaveLength(0);
    expect(renderedText(renderer.toJSON())).not.toContain('Exit Onyx?');
    expect(renderedText(prompt())).toContain('Press back again to exit');
    expect(prompt().props.pointerEvents).toBe('none');
    expect(NativeModules.OnyxHaptics.tick).toHaveBeenCalledTimes(1);
    await advance(2000);
    expect(prompt()).toBeUndefined();
    await back();
    expect(prompt()).toBeDefined();
    await pressControl('hdr_search');
    expect(prompt()).toBeUndefined();
    await back(); // close Search
    await back(); // arm a fresh window
    const intro = NativeModules.IntroSoundModule;
    const complete = intro.exitAppCompletely;
    expect(complete).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
    await advance(1999);
    await back();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();
    expect(prompt()).toBeUndefined();

    try {
      delete intro.exitAppCompletely;
      await back();
      expect(renderedText(prompt())).toContain('Press back again to exit');
      expect(exit).not.toHaveBeenCalled();
      await back();
      expect(exit).toHaveBeenCalledTimes(1);
      expect(prompt()).toBeUndefined();
    } finally { intro.exitAppCompletely = complete; }
  } finally { sub.mockRestore(); exit.mockRestore(); }
}, 20000);

test.each(['movie', 'series', 'TV movie'])('Continue Watching hold opens %s details and consumes the release click', async kind => {
  const tv = jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(kind === 'TV movie');
  const series = kind === 'series';
  const file = {name: series ? 'Crest.S01E02.1080p.mkv' : 'North.2024.mkv', id: 'tracked', mimeType: 'video/x-matroska'};
  const listing = NativeModules.SecurityVault.securePostDirectory;
  const original = listing.getMockImplementation();
  const folder = {name: 'Crest', mimeType: 'application/vnd.google-apps.folder'};
  listing.mockImplementation(async (path: string) => JSON.stringify({listingComplete: true, data: {
    files: series && path === '/0:/' ? [folder] : [file],
  }}));
  try {
    const row = watchRecord(file, series ? '/0:/Crest/' : '/0:/', 'https://library', {}, 80, 800, 1)!;
    await AsyncStorage.setItem('gdstream.userData.test-user.watchHistory', JSON.stringify([row]));
    await mount();
    const card = renderer.root.findByProps({focusId: 'cw_play_0'}).props;
    if (kind === 'TV movie') {
      await Renderer.act(async () => card.onFocus());
      await Renderer.act(async () => {
        DeviceEventEmitter.emit('onHWKeyEvent', {eventType: 'select', eventKeyAction: 0});
        jest.advanceTimersByTime(350);
        DeviceEventEmitter.emit('onHWKeyEvent', {eventType: 'select', eventKeyAction: 1});
      });
    } else {
      await Renderer.act(async () => { card.onPressIn(); card.onLongPress(); });
    }
    await Renderer.act(async () => card.onPress());
    const action = renderer.root.findByProps({focusId: series ? 'series_start' : 'detail_play_btn'});
    expect(renderedText(action)).toContain(series ? 'Continue S1 E2' : 'Resume');
    expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
  } finally { listing.mockImplementation(original); tv.mockRestore(); }
}, 20000);

test('Sync Catalog prunes only missing Drive cards and persists the deletion through restart', async () => {
  const file = {name: 'North.2024.mkv', mimeType: 'video/x-matroska'};
  const row = watchRecord(file, '/0:/', 'https://library', {}, 80, 800, 1)!;
  const local = watchRecord({name: 'Local.mkv', localPath: '/Download/Local.mkv'}, '/0:/', '', {}, 24, 200, 2)!;
  const key = 'gdstream.userData.test-user.watchHistory';
  await AsyncStorage.setItem(key, JSON.stringify([row, local]));
  const list = NativeModules.SecurityVault.securePostDirectory;
  const page = (files: any[], listingComplete = true) => JSON.stringify({listingComplete, data: {files}});
  list.mockResolvedValueOnce(page([file]));
  await mount();
  const count = () => renderer.root.findAll(n => /^cw_play_\d+$/.test(n.props.focusId)).length;
  expect(count()).toBe(2);
  const other = {...file, name: 'Other.mkv'};
  const error = JSON.stringify({error: 'offline', listingComplete: true, data: {files: [other]}});
  for (const [response, expected] of [[error, 2], [page([]), 2], [page([other], false), 2], [page([other]), 1]] as const) {
    list.mockResolvedValueOnce(response);
    await refreshFromHub();
    await Renderer.act(async () => { jest.advanceTimersByTime(500); });
    expect(count()).toBe(expected);
  }
  const stored = JSON.parse((await AsyncStorage.getItem(key))!);
  expect(stored).toContainEqual(expect.objectContaining({mediaKey: row.mediaKey, deleted: true}));
  await Renderer.act(async () => renderer.unmount());
  list.mockResolvedValueOnce(page([file]));
  await mount();
  expect(count()).toBe(1);
  expect(renderer.root.findByProps({focusId: 'cw_play_0'}).props.accessibilityLabel).toContain('Local');
}, 20000);

test('Removing the last card clamps a scrolled Continue Watching rail without moving an in-bounds offset', async () => {
  const files = ['North.2024.mkv', 'South.2023.mkv', 'East.2022.mkv', 'West.2021.mkv']
    .map((name, i) => ({name, id: 'movie' + i, mimeType: 'video/x-matroska'}));
  await AsyncStorage.setItem('gdstream_cw_history_v2', JSON.stringify({
    times: Object.fromEntries(files.map(f => [f.name, 80])),
    durations: Object.fromEntries(files.map(f => [f.name, 800])),
  }));
  const list = NativeModules.SecurityVault.securePostDirectory;
  const initial = list.getMockImplementation();
  list.mockResolvedValue(JSON.stringify({data: {files}}));
  const rail = () => renderer.root.findAllByType(FlashList).find(node => node.props.horizontal)!;
  const scrollTo = (x: number) => rail().props.onScroll({nativeEvent: {contentOffset: {x}}});
  const removeLast = async () => {
    const buttons = rail().findAll(node => node.props.onPress && node.props.accessibilityLabel?.endsWith('from Continue Watching'));
    await Renderer.act(async () => buttons[buttons.length - 1].props.onPress());
  };
  try {
    await mount();
    expect(rail().props.data).toHaveLength(4);
    const scroll = jest.spyOn(rail().findByType(FlatList).instance, 'scrollToOffset').mockImplementation(() => {});
    rail().props.onLayout({nativeEvent: {layout: {width: 390}}});
    rail().props.onContentSizeChange(882, 140);
    scrollTo(492);
    await removeLast();
    expect(rail().props.data).toHaveLength(3);
    expect(scroll).toHaveBeenLastCalledWith({offset: 662 - 390, animated: true});
    rail().props.onContentSizeChange(662, 140);
    expect(scroll).toHaveBeenCalledTimes(1);

    // A smaller measured width also corrects the offset without a count change.
    rail().props.onContentSizeChange(650, 140);
    expect(scroll).toHaveBeenLastCalledWith({offset: 650 - 390, animated: true});
    scroll.mockClear();
    scrollTo(30);
    await removeLast();
    rail().props.onContentSizeChange(442, 140);
    expect(scroll).not.toHaveBeenCalled();

    scrollTo(52);
    await removeLast();
    expect(rail().props.data).toHaveLength(1);
    expect(scroll).toHaveBeenCalledWith({offset: 0, animated: true});
  } finally { list.mockImplementation(initial); }
}, 20000);

test('Continue Watching appears only on Home and returns after leaving a series folder', async () => {
  const file = {name: 'Example.2009.mkv', id: 'movie', mimeType: 'video/x-matroska'};
  const show = {name: 'Show.S01', id: 'show', mimeType: 'folder'};
  await AsyncStorage.setItem('gdstream_cw_history_v2', JSON.stringify({times: {[file.name]: 80}, durations: {[file.name]: 800}}));
  const list = NativeModules.SecurityVault.securePostDirectory;
  const initial = list.getMockImplementation();
  list.mockImplementation(async (path: string) => JSON.stringify({data: {files: path === '/0:/' ? [file, show] :
    [{name: 'Show.S01E01.mkv', mimeType: 'video/x-matroska'}]}}));
  const rail = () => renderer.root.findAllByProps({focusId: 'cw_play_0'}).length;
  try {
    await mount();
    expect(rail()).toBeGreaterThan(0);
    await pressControl('hdr_search');
    expect(rail()).toBe(0);
    await pressControl('search_close');
    await pressControl('dock_series');
    expect(rail()).toBe(0);
    await pressControl('dock_all');
    const headerCard = renderer.root.findByProps({focusId: 'cw_play_0'});
    await pressControl('card_0');
    expect(renderer.root.findAllByProps({nativeID: 'cw_play_0'})).toHaveLength(0);
    const hidden = renderer.root.findAllByProps({importantForAccessibility: 'no-hide-descendants', pointerEvents: 'none'});
    expect(hidden.some(layer => layer.findAllByProps({focusId: 'cw_play_0'}).length > 0)).toBe(true);
    await pressControl('f_back');
    expect(renderer.root.findByProps({focusId: 'cw_play_0'}) === headerCard).toBe(true);
    expect(renderer.root.findAllByProps({nativeID: 'cw_play_0'}).length).toBeGreaterThan(0);
  } finally { list.mockImplementation(initial); }
});
test('Series Detail covers the catalog, switches inline between seasons and restores Search and its list on Back', async () => {
  const list = NativeModules.SecurityVault.securePostDirectory;
  const original = list.getMockImplementation();
  const folder = (name: string) => ({id: name, name, mimeType: 'application/vnd.google-apps.folder'});
  const root = '/0:/FROM/';
  let deferSeason = false;
  let finishSeason!: () => void;
  const back = jest.spyOn(BackHandler, 'addEventListener');
  list.mockImplementation(async (path: string) => {
    if (deferSeason && path === root + 'S02/') await new Promise<void>(resolve => { finishSeason = resolve; });
    const files = path === '/0:/' ? [folder('FROM')] : path === root ? [folder('S01.1080p.WEB-DL.Multi'), folder('S02')] :
      [{name: path.includes('S02') ? 'FROM.S02E01.Return.2160p.DV.HDR10.WEB-DL.DDP5.1.Atmos.mkv' : 'FROM.S01E01.Pilot.1080p.WEB-DL.mkv', mimeType: 'video/x-matroska'}];
    return JSON.stringify({data: {files}});
  });
  const control = (focusId: string) => renderer.root.findByProps({focusId});
  try {
    await mount();
    await pressControl('hdr_search');
    const input = renderer.root.findByType(TextInput);
    await Renderer.act(async () => input.props.onChangeText('FROM'));
    await Renderer.act(async () => { jest.advanceTimersByTime(250); });
    const home = renderer.root.findAllByType(FlatList)[0];
    const reset = jest.spyOn(home.instance, 'scrollToOffset');
    await Renderer.act(async () => home.props.onScroll({nativeEvent: {contentOffset: {y: 360}}}));
    await pressControl('card_0');
    const screen = renderer.root.findByProps({testID: 'series-detail'});
    await pressControl('series_fav_btn');
    expect(control('series_fav_btn').props.accessibilityState.selected).toBe(true);
    expect(screen.findAllByProps({focusId: 'chip_all'})).toHaveLength(0);
    expect(renderer.root.findAllByProps({importantForAccessibility: 'no-hide-descendants', pointerEvents: 'none'})
      .some(layer => layer.findAllByProps({focusId: 'hdr_brand'}).length > 0)).toBe(true);
    expect(renderedText(screen)).toContain('Start S1 E1');
    await pressControl('f_season');
    expect(screen.findByProps({testID: 'inline-seasons'})).toBeTruthy();
    expect(screen.findAllByType(Modal)).toHaveLength(0);
    expect(control('season_opt_0').props.accessibilityState.selected).toBe(true);
    expect(renderedText(control('season_opt_0')).trim()).toBe('Season 01');
    expect(renderedText(control('season_opt_1')).trim()).toBe('Season 02');
    expect(renderedText(control('f_season')).trim()).toBe('Season 01');
    deferSeason = true;
    await pressControl('season_opt_1');
    expect(list).toHaveBeenCalledWith(root + 'S02/', 0, expect.anything());
    const loader = screen.findByProps({testID: 'series-episode-loader'});
    expect(loader.findAll(node => typeof node.type === 'string' && node.props.testID === 'episode-skeleton')).toHaveLength(4);
    expect(screen.findAllByType(ActivityIndicator)).toHaveLength(0);
    expect(renderedText(control('f_season')).trim()).toBe('Season 02');
    await Renderer.act(async () => finishSeason());
    expect(screen.findAllByProps({testID: 'series-episode-loader'})).toHaveLength(0);
    expect(screen.findAllByProps({testID: 'inline-seasons'})).toHaveLength(0);
    const chips = screen.findByProps({testID: 'series-metadata'}).findAllByType(Text).map(text => text.props.children);
    expect(chips).toEqual(expect.arrayContaining(['2 Seasons', '4K', 'DV', 'HDR10', 'WEB-DL', 'DDP 5.1', 'Atmos']));
    expect(StyleSheet.flatten(control('series_start').props.style).backgroundColor).toBe('#FFFFFF');
    expect(StyleSheet.flatten(control('series_start').findByType(Text).props.style).color).toBe('#08080B');
    expect(renderedText(control('fcard_0'))).toContain('Return');
    expect(renderedText(control('fcard_0'))).toContain('4K');
    expect(renderedText(control('series_start'))).toContain('Start S1 E1');
    await pressControl('f_back');
    expect(renderer.root.findAllByProps({testID: 'series-detail'})).toHaveLength(0);
    expect(renderer.root.findAllByType(FlatList)[0] === home).toBe(true);
    expect(renderer.root.findByType(TextInput)).toBe(input);
    expect(renderer.root.findByType(TextInput).props.value).toBe('FROM');
    await pressControl('card_0');
    const handler = back.mock.calls.filter(([name]) => name === 'hardwareBackPress').pop()![1];
    await Renderer.act(async () => { expect(handler({type: 'hardwareBackPress', timeStamp: Date.now()})).toBe(true); });
    expect(renderer.root.findAllByProps({testID: 'series-detail'})).toHaveLength(0);
    expect(renderer.root.findByType(TextInput).props.value).toBe('FROM');
    expect(renderer.root.findAllByType(FlatList)[0] === home).toBe(true);
    expect(reset).not.toHaveBeenCalled();
  } finally { back.mockRestore(); list.mockImplementation(original); }
}, 20000);

test('Home reads all seasons in a restored parent and reconciles them with the fresh directory', async () => {
  const vault = NativeModules.SecurityVault;
  const original = vault.securePostDirectory.getMockImplementation();
  const folder = (name: string) => ({name, id: name, mimeType: 'application/vnd.google-apps.folder'});
  const path = '/0:/The%20White%20Lotus/';
  const seasons = [1, 2, 3].map(n => ({seasonNum: n, folderName: 'Season ' + n, path: path + 'Season%20' + n + '/'}));
  await AsyncStorage.setItem(JSON.stringify(['directory_v1', 'https://library', '', path]), JSON.stringify({
    files: [{name: 'The.White.Lotus.S01E01.mkv', mimeType: 'video/x-matroska'}], displayPath: seasons[0].path, seasons,
  }));
  let finish!: (raw: string) => void;
  const listing = (files: any[]) => JSON.stringify({data: {files}});
  vault.securePostDirectory.mockImplementation((url: string) => {
    if (url === path) return new Promise<string>(resolve => { finish = resolve; });
    if (url === '/0:/From/') return Promise.resolve(listing([1, 2, 3, 4].map(n => folder('S0' + n))));
    return Promise.resolve(listing([folder('The White Lotus'), folder('From')]));
  });
  try {
    await mount();
    expect(renderedText(renderer.toJSON())).toContain('S01-S03');
    expect(renderedText(renderer.toJSON())).toContain('S01-S04');
    await Renderer.act(async () => renderer.root.findByProps({focusId: 'hdr_view'}).props.onPress());
    expect(renderedText(renderer.toJSON())).toContain('S01-S03');
    await Renderer.act(async () => finish(listing([folder('S01'), folder('S03')])));
    expect(renderedText(renderer.toJSON())).toContain('S01, S03');
    expect(renderedText(renderer.toJSON())).not.toContain('S01-S03');
  } finally {
    vault.securePostDirectory.mockImplementation(original);
  }
});

test('portrait seek pill replaces only the active skip glyph and preserves repeated taps', async () => {
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {name: 'Scene.2026.mkv', id: 'scene', mimeType: 'video/x-matroska'},
  ]}}));
  await mount();
  await pressControl('card_0');
  await pressControl('detail_play_btn');
  await firstFrame();
  const get = (testID: string) => renderer.root.findByProps({testID});
  const glyph = (name: string) => get('player-hud').findAllByProps({name});
  for (const [label, icon, opposite, right] of [
    ['Forward 10 seconds', 'forward-10', 'replay-10', true],
    ['Rewind 10 seconds', 'replay-10', 'forward-10', false],
  ] as const) {
    const button = get('player-hud').findByProps({accessibilityLabel: label});
    for (const seconds of [10, 20, 30]) {
      await Renderer.act(async () => button.props.onPress());
      const pill = get('seek-feedback-pill');
      expect(renderedText(pill)).toBe(right ? `+ ${seconds}s »` : `« ${seconds}s -`);
      expect(StyleSheet.flatten(pill.parent!.props.style)).toMatchObject({width: '34%', maxWidth: 112});
      expect(glyph(icon)).toHaveLength(0);
      expect(glyph(opposite).length).toBeGreaterThan(0);
      await Renderer.act(async () => { jest.advanceTimersByTime(120); });
    }
    await Renderer.act(async () => { jest.advanceTimersByTime(700); });
    expect(glyph(icon).length).toBeGreaterThan(0);
    expect(renderer.root.findAllByProps({testID: 'seek-feedback-pill'})).toHaveLength(0);
  }
}, 30000);

test('portrait buffering stays centered with and without controls and boost crosses hardware steps', async () => {
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {name: 'Scene.2026.mkv', id: 'scene', mimeType: 'video/x-matroska'},
  ]}}));
  await mount();
  await pressControl('card_0');
  await pressControl('detail_play_btn');
  const video = renderer.root.findByType('Video' as any);
  const get = (testID: string) => renderer.root.findByProps({testID});
  const toggle = () => Renderer.act(async () => {
    const surface = get('player-gesture-surface');
    surface.props.onResponderGrant(displayTouch(220, 80));
    surface.props.onResponderRelease(displayTouch(220, 80, 0));
    jest.advanceTimersByTime(350);
  });
  await firstFrame();
  await Renderer.act(async () => {
    video.props.onLoad({duration: 1200});
    video.props.onBuffer({isBuffering: true});
  });
  const centered = () => {
    const layer = get('player-overlay-viewport').findByProps({testID: 'buffering-layer'});
    expect(layer.props.pointerEvents).toBe('none');
    expect(StyleSheet.flatten(layer.props.style)).toEqual({...StyleSheet.absoluteFill,
      alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent'});
    expect(layer.findByProps({testID: 'studio-spinner'})).toBeTruthy();
    expect(get('hud-header').findAllByProps({testID: 'studio-spinner'})).toHaveLength(0);
  };
  centered();
  expect(renderer.root.findByProps({focusId: 'player_play_btn'}).findAllByProps({name: 'pause'})).toHaveLength(0);
  await toggle();
  await Renderer.act(async () => { jest.advanceTimersByTime(300); });
  expect(renderer.root.findAllByProps({testID: 'player-hud'})).toHaveLength(0);
  expect(StyleSheet.flatten(get('buffering-layer').props.style)).toMatchObject({
    top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center',
  });
  await toggle();
  await Renderer.act(async () => { video.props.onBuffer({isBuffering: false}); });
  await pressControl('player_fullscreen');
  await Renderer.act(async () => {
    get('player-root').props.onLayout({nativeEvent: {layout: {width: 800, height: 400}}});
    jest.advanceTimersByTime(32);
  });
  await toggle();
  const manager = NativeModules.VideoPlayerManager;
  const original = manager.getSystemLevels;
  manager.getSystemLevels = jest.fn(async () => ({volume: 1.2, brightness: 0.5, volumeSteps: 15}));
  try {
    const pan = watchGesture('landscape-pan');
    await Renderer.act(async () => pan.onBegin({x: 700, absoluteY: 200}));
    await Renderer.act(async () => {
      pan.onStart({absoluteY: 158});
      pan.onUpdate({absoluteY: 156.32});
    });
    expect(manager.setSystemVolume).toHaveBeenLastCalledWith(1.46);
    expect(StyleSheet.flatten(get('player-level-fill').props.style).transform[0].scaleY).toBeCloseTo(0.73);
    expect(StyleSheet.flatten(get('player-level-boost').props.style).opacity).toBe(1);
    await Renderer.act(async () => {
      pan.onUpdate({absoluteY: 40});
      pan.onEnd({absoluteY: 40, velocityY: 0}, true);
    });
    expect(manager.setSystemVolume).toHaveBeenLastCalledWith(2);
    expect(get('player-level-osd').findByProps({accessibilityLabel: 'Volume'}).props.accessibilityValue)
      .toMatchObject({max: 200, now: 200});
    expect(video.props.volume).toBe(1);
  } finally { manager.getSystemLevels = original; }
}, 30000);

test('fullscreen swipe routes by visibility and drawer state without replacing the movie', async () => {
  const manager = NativeModules.VideoPlayerManager;
  manager.setSystemBrightness = jest.fn();
  manager.setSystemVolume = jest.fn();
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {name: 'Scene.2026.mkv', id: 'scene', mimeType: 'video/x-matroska'},
    {name: 'Other.2025.mkv', id: 'other', mimeType: 'video/x-matroska'},
  ]}}));
  await mount();
  await pressControl('card_0');
  await pressControl('detail_play_btn');
  const movie = renderer.root.findByType('Video' as any);
  await firstFrame();
  await Renderer.act(async () => {
    movie.props.onLoad({duration: 1200});
    movie.props.onBuffer({isBuffering: false});
  });
  const swipe = async (name: string, x: number, dy: number, velocityY: number, success = true) => {
    const pan = watchGesture(name);
    expect(pan.enabled).toBe(true);
    await Renderer.act(async () => {
      pan.onBegin({absoluteY: 140, y: 100, x});
      pan.onStart({absoluteY: 140 + Math.sign(dy) * 10});
      pan.onUpdate({absoluteY: 140 + dy});
      pan.onEnd({absoluteY: 140 + dy, velocityY}, success);
    });
  };
  await swipe('portrait-pan', 120, -90, -700, false);
  expect(watchGesture('portrait-pan').enabled).toBe(true);
  await swipe('portrait-pan', 120, -19, -780);
  expect(renderer.root.findAllByProps({testID: 'tray-card-list'})).toHaveLength(0);
  await landscapeLayout();
  expect(renderer.root.findByType('Video' as any)).toBe(movie);
  const get = (testID: string) => renderer.root.findByProps({testID});
  // A transparent JS responder is not an Android RNGH hit. Exercise the
  // actual detector child as well as invoking the gesture callbacks.
  const detector = renderer.root.find(node => node.props.gesture?.config?.withTestId === 'landscape-pan');
  expect(detector.props.children.props).toMatchObject({
    testID: 'player-overlay-viewport', collapsable: false, pointerEvents: 'auto',
  });
  expect(renderer.root.findAll(node => node.props.gesture?.config?.withTestId === 'portrait-pan')).toHaveLength(0);
  expect(get('tray-card-list').props.data.length).toBeGreaterThan(0);
  for (const x of [8, 220, 800]) {
    await swipe('landscape-pan', x, -80, -750);
    expect(get('watch-tray')).toBeTruthy();
    await Renderer.act(async () => { jest.advanceTimersByTime(4000); });
    expect(get('watch-tray')).toBeTruthy();
    await swipe('landscape-pan', x, 110, 800);
    expect(get('watch-collapsed')).toBeTruthy();
  }
  expect(manager.setSystemBrightness).not.toHaveBeenCalled();
  expect(manager.setSystemVolume).not.toHaveBeenCalled();
  await swipe('landscape-pan', 10, 75, 0);
  expect(get('player-overlay-viewport').props.pointerEvents).toBe('box-none');
  expect(watchGesture('landscape-pan').enabled).toBe(false);
  expect(get('player-gesture-surface')).toBeTruthy();
  expect(watchGesture('portrait-pan').enabled).toBe(true);
  expect(renderer.root.findByType('Video' as any)).toBe(movie);
}, 30000);

test('Fit, Fill and pinch zoom only move the picture while both edge meters and player controls use the full viewport', async () => {
  const create = jest.spyOn(PanResponder, 'create');
  const file = {name: 'Scene.2026.mkv', id: 'scene', mimeType: 'video/x-matroska'};
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [file]}}));
  try {
    await mount();
    await pressControl('card_0');
    await pressControl('detail_play_btn');
    await firstFrame();
    await pressControl('player_fullscreen');
    const get = (testID: string) => renderer.root.findByProps({testID});
    const root = get('player-root');
    await Renderer.act(async () => {
      root.props.onLayout({nativeEvent: {layout: {width: 904, height: 407}}});
      jest.advanceTimersByTime(32);
      root.findByType(SafeAreaListener).props.onChange({insets: {top: 0, bottom: 0, left: 38, right: 0}});
    });
    const foreground = get('player-overlay-viewport'), media = get('player-media-viewport');
    const picture = get('player-picture'), video = picture.findByType('Video' as any);
    const source = video.props.source;
    await Renderer.act(async () => {
      video.props.onReadyForDisplay();
      await video.props.onLoad({duration: 7200, naturalSize: {width: 1920, height: 1080}});
      video.props.onBuffer({isBuffering: true});
    });
    const gesture = create.mock.calls.map(([config]) => config).find(config => config.onStartShouldSetPanResponderCapture)!;
    const event = (...xs: number[]) => ({nativeEvent: {touches: xs.map(pageX => ({pageX, pageY: 120}))}} as any);
    const drag = {dx: 0, dy: -38} as any;
    const unscaled = (node: Renderer.ReactTestInstance) => {
      const style = StyleSheet.flatten(node.props.style) || {};
      expect(style.transform).toBeUndefined();
      expect(style.aspectRatio).toBeUndefined();
      expect(style.overflow).not.toBe('hidden');
    };
    expect(foreground.findAllByProps({testID: 'player-level-osd'})).toHaveLength(0);
    const checkOverlay = () => {
      expect(get('player-overlay-viewport')).toBe(foreground);
      expect(foreground.props).toMatchObject({collapsable: false, removeClippedSubviews: false, renderToHardwareTextureAndroid: true});
      expect(StyleSheet.flatten(foreground.props.style)).toMatchObject({position: 'absolute', top: 0, left: 0, right: 0,
        bottom: 0, width: '100%', height: '100%', backgroundImage: expect.any(String)});
      expect(StyleSheet.flatten(media.props.style).overflow).toBe('hidden');
      expect(media.findByType('Video' as any)).toBe(video);
      expect(foreground.findAllByType('Video' as any)).toHaveLength(0);
      unscaled(root);
      for (const id of ['player-hud', 'hud-scrim', 'buffering-layer', 'player-gesture-surface']) {
        const layer = foreground.findByProps({testID: id});
        expect(media.findAllByProps({testID: id})).toHaveLength(0);
        for (let node = layer; node !== foreground; node = node.parent!) unscaled(node);
      }
      unscaled(foreground);
    };
    const toggleHud = async () => {
      await Renderer.act(async () => {
        const surface = get('player-gesture-surface');
        surface.props.onResponderGrant(displayTouch(430, 80));
        surface.props.onResponderRelease(displayTouch(430, 80, 0));
        jest.advanceTimersByTime(320);
      });
      await Renderer.act(async () => { jest.advanceTimersByTime(250); });
    };
    const swipeBothEdges = async () => {
      await toggleHud();
      expect(foreground.props.pointerEvents).toBe('auto');
      for (const [x, label, align] of [[880, 'Volume', 'flex-end'], [8, 'Brightness', 'flex-start']] as const) {
        const pan = watchGesture('landscape-pan');
        expect(pan.enabled).toBe(true);
        await Renderer.act(async () => {
          pan.onBegin({x, absoluteY: 120});
          pan.onStart({absoluteY: 108});
          pan.onUpdate({absoluteY: 82});
          pan.onEnd({absoluteY: 82, velocityY: -400}, true);
        });
        expect(foreground.findAllByProps({testID: 'player-hud'})).toHaveLength(0);
        const meter = foreground.findByProps({testID: 'player-level-osd'});
        expect(media.findAllByProps({testID: 'player-level-osd'})).toHaveLength(0);
        for (let node = meter; node !== foreground; node = node.parent!) unscaled(node);
        expect(StyleSheet.flatten(meter.props.style)).toMatchObject({alignItems: align, paddingLeft: 46, paddingRight: 24});
        expect(meter.findByProps({accessibilityLabel: label}).props.accessibilityValue.now).toBeGreaterThan(0);
        const fill = StyleSheet.flatten(meter.findByProps({testID: 'player-level-fill'}).props.style);
        expect(fill.transformOrigin).toBe('center bottom');
        expect(fill.transform[0]).toHaveProperty('scaleY');
        expect(fill.height).toBeUndefined();
      }
      await toggleHud();
    };
    for (const mode of ['contain', 'cover']) {
      if (mode === 'cover') await pressControl('player_menu_fit');
      expect(video.props.resizeMode).toBe(mode);
      checkOverlay();
      await swipeBothEdges();
    }
    await Renderer.act(async () => {
      gesture.onPanResponderGrant!(event(300, 400), drag);
      gesture.onPanResponderMove!(event(250, 450), drag);
      gesture.onPanResponderRelease!(event(), drag);
    });
    const transform = StyleSheet.flatten(picture.props.style).transform;
    const scale = transform.find((item: any) => 'scale' in item).scale;
    expect(typeof scale === 'number' ? scale : scale.__getValue()).toBe(2);
    await swipeBothEdges();
    checkOverlay();
    await Renderer.act(async () => { jest.advanceTimersByTime(800); });
    expect(get('player-level-osd').props.importantForAccessibility).toBe('no-hide-descendants');
    expect(get('player-overlay-viewport')).toBe(foreground);
    const trayViewport = foreground.findByProps({testID: 'player-tray-viewport'});
    const rail = trayViewport.findByProps({testID: 'tray-card-list'});
    expect(trayViewport.findByProps({testID: 'tray-peek'})).toBeTruthy();
    unscaled(trayViewport);
    expect(StyleSheet.flatten(trayViewport.props.style)).toMatchObject({width: '100%', height: '100%', left: 0, right: 0});
    await pressControl('player_watch');
    expect(trayViewport.findByProps({testID: 'tray-card-list'})).toBe(rail);
    expect(foreground.findByProps({testID: 'watch-tray'})).toBeTruthy();
    expect(media.findAllByProps({testID: 'watch-tray'})).toHaveLength(0);
    expect(video.props.source).toBe(source);
  } finally { create.mockRestore(); }
}, 20000);

function displayTouch(x: number, y: number, count = 1) {
  return {nativeEvent: {locationX: x, locationY: y, pageX: x, pageY: y,
    touches: Array.from({length: count}, (_, i) => ({pageX: x + i * 32, pageY: y}))}};
}

test('a steady display hold locks Fill playback and a single right-edge orb tap restores the HUD immediately', async () => {
  const file = {name: 'Scene.2026.mkv', id: 'lock-scene', mimeType: 'video/x-matroska'};
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [file]}}));
  const haptic = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => {});
  const advance = (ms: number) => Renderer.act(async () => { jest.advanceTimersByTime(ms); });
  const get = (testID: string) => renderer.root.findByProps({testID});
  try {
    await mount();
    await pressControl('card_0');
    await pressControl('detail_play_btn');
    await firstFrame();
    await enterLandscape();
    await pressControl('player_menu_fit');
    const media = get('player-media-viewport'), foreground = get('player-overlay-viewport');
    const video = media.findByType('Video' as any);
    expect(video.props.resizeMode).toBe('cover');
    expect(get('hud-header').findAllByProps({focusId: 'player_lock'})).toHaveLength(0);
    await Renderer.act(async () => {
      get('player-root').props.onLayout({nativeEvent: {layout: {width: 904, height: 408}}});
      jest.advanceTimersByTime(32);
      get('player-root').findByType(SafeAreaListener).props.onChange({insets: {top: 0, left: 0, right: 38, bottom: 16}});
    });
    const display = get('player-gesture-surface');
    expect(display.findAllByProps({focusId: 'player_play_btn'})).toHaveLength(0);
    for (const [x, side] of [[50, 'left'], [810, 'right']] as const) {
      await Renderer.act(async () => {
        for (let tap = 0; tap < 2; tap++) {
          display.props.onResponderGrant(displayTouch(x, 120));
          display.props.onResponderRelease(displayTouch(x, 120, 0));
          jest.advanceTimersByTime(75);
        }
      });
      expect(foreground.findByType(SeekBurstOverlay).props).toMatchObject({visible: true, position: side, time: 10});
      await advance(350);
    }
    const touch = displayTouch(790, 123);
    await Renderer.act(async () => display.props.onResponderGrant(touch));
    await advance(139);
    expect(foreground.findAllByProps({testID: 'lock-aura-charging'})).toHaveLength(0);
    await advance(1);
    expect(StyleSheet.flatten(get('lock-aura-charging').props.style)).toMatchObject({left: 758, top: 91});
    await advance(359);
    expect(foreground.findAllByProps({testID: 'player-lock-layer'})).toHaveLength(0);
    await advance(1);
    expect(haptic.mock.calls).toEqual([[15]]);
    expect(get('lock-aura-pulse')).toBeTruthy();
    expect(display.props.onStartShouldSetResponder()).toBe(false);
    const layer = foreground.findByProps({testID: 'player-lock-layer'});
    expect(StyleSheet.flatten(layer.props.style)).toMatchObject({left: 0, right: 0, top: 0, bottom: 0});
    expect(StyleSheet.flatten(layer.props.style).transform).toBeUndefined();
    expect(media.findAllByProps({testID: 'lock-orb'})).toHaveLength(0);
    expect(StyleSheet.flatten(get('lock-orb-dock').props.style)).toMatchObject({right: 60, top: (408 - 16) / 2 - 23, width: 46, height: 46});
    expect(StyleSheet.flatten(get('lock-confirmation').props.style)).toMatchObject({top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center'});
    expect(get('lock-orb').props.disabled).toBe(true);
    expect(layer.findAllByType(Text)).toHaveLength(0);
    expect(renderedText(renderer.toJSON())).not.toMatch(/Tap to Unlock|Hold to Unlock|Screen Locked/);
    // Releasing the finger that locked the display cannot wake or unlock it.
    await Renderer.act(async () => display.props.onResponderRelease(touch));
    await advance(1200);
    expect(get('lock-orb').props.disabled).toBe(true);
    expect(foreground.findAllByProps({testID: 'player-hud'})).toHaveLength(0);
    expect(foreground.findAllByProps({testID: 'tray-peek'})).toHaveLength(0);
    const wakeTap = () => Renderer.act(async () => {
      const shield = get('lock-wake').props;
      shield.onTouchStart(displayTouch(20, 100));
      shield.onPress();
    });
    await Renderer.act(async () => {
      const shield = get('lock-wake').props;
      shield.onTouchStart(displayTouch(20, 100));
      shield.onTouchMove(displayTouch(20, 145));
      shield.onPress();
    });
    expect(get('lock-orb').props.disabled).toBe(true);
    const paused = video.props.paused;
    await Renderer.act(async () => DeviceEventEmitter.emit('onTVRemoteKey', {keyCode: 85}));
    expect(video.props.paused).toBe(paused);
    await wakeTap();
    expect(layer.findAllByProps({testID: 'lock-confirmation'})).toHaveLength(0);
    await advance(2499);
    expect(get('lock-orb').props.disabled).toBe(false);
    await advance(1);
    expect(get('lock-orb').props.disabled).toBe(true);
    await wakeTap();
    await advance(2480);
    await Renderer.act(async () => get('lock-orb').props.onPressIn());
    await advance(60);
    expect(get('lock-orb').props.disabled).toBe(false);
    await Renderer.act(async () => {
      get('lock-orb').props.onPressOut();
      get('lock-orb').props.onPress();
    });
    expect(haptic.mock.calls).toEqual([[15], [15]]);
    expect(get('player-hud').props.pointerEvents).toBe('box-none');
    expect(layer.props.pointerEvents).toBe('none');
    expect(foreground.findAllByProps({testID: 'lock-wake'})).toHaveLength(0);
    expect(media.findByType('Video' as any)).toBe(video);
    await pressControl('player_watch');
    expect(display.props.onStartShouldSetResponder()).toBe(false);
    expect(get('watch-tray')).toBeTruthy();
  } finally { haptic.mockRestore(); }
}, 20000);

test('Android fit and fill keep the subtitle viewport, font and normal bottom margin', async () => {
  const vault = NativeModules.SecurityVault;
  const url = 'http://127.0.0.1/zip/id/feature.m2ts';
  vault.listZipMediaEntries.mockResolvedValue(JSON.stringify([{ name: 'feature.m2ts', link: url }]));
  await mount();
  await pressControl('card_0');
  await Renderer.act(async () => renderer.root.findByProps({focusId: 'detail_play_btn'}).props.onPress());
  await firstFrame();
  await enterLandscape();
  const viewport = renderer.root.findByType('GDStreamPlayerViewport' as any);
  const picture = viewport.findByType('Video' as any);
  const normal = picture.props.subtitleStyle;
  expect(normal.paddingBottom).toBe(20);
  expect(StyleSheet.flatten(viewport.props.style).transform).toBeUndefined();
  const fit = () => Renderer.act(async () => renderer.root.findByProps({focusId: 'player_menu_fit'}).props.onPress());
  await fit();
  expect(renderer.root.findAllByProps({children: 'Fill Screen'}).length).toBeGreaterThan(0);
  expect(renderer.root.findByProps({focusId: 'player_play_btn'}).props.touchScaleOnly).toBe(true);
  await Renderer.act(async () => { jest.advanceTimersByTime(400); });
  expect(picture.props.resizeMode).toBe('cover');
  expect(picture.props.subtitleStyle).toBe(normal);
  await fit();
  expect(renderer.root.findAllByProps({children: 'Fit to Screen'}).length).toBeGreaterThan(0);
  await Renderer.act(async () => { jest.advanceTimersByTime(1100); });
  expect(renderer.root.findAllByProps({children: 'Fit to Screen'})).toHaveLength(0);
  expect(picture.props.resizeMode).toBe('contain');
  expect(picture.props.subtitleStyle).toBe(normal);
});

test.each([true, false])('Back cancels a delayed external handoff (success=%s)', async succeeds => {
  await mount();
  await pressControl('card_0');
  let finish!: () => void;
  NativeModules.SecurityVault.stopArchivePlayback.mockImplementationOnce(() =>
    new Promise((resolve, reject) => { finish = () => succeeds ? resolve(true) : reject(new Error('late')); }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await Renderer.act(async () => {
      renderer.root.findByProps({focusId: 'detail_ext_btn'}).props.onPress();
      jest.advanceTimersByTime(32);
    });
    expect(finish).toBeDefined();
    await pressControl('detail_back_btn');
    await Renderer.act(async () => finish());
    expect(NativeModules.VideoPlayerManager.playVideo).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  } finally { alert.mockRestore(); }
});

test('an evicted disc handle is rebound from its original title before handoff', async () => {
  const vault = NativeModules.SecurityVault;
  const row = {name: 'feature.m2ts', link: 'http://127.0.0.1:99/zip/old/feature.m2ts', playlistId: '00001'};
  vault.listZipMediaEntries.mockResolvedValue(JSON.stringify([row]));
  await mount();
  await pressControl('card_0');
  const link = row.link.replace('/old/', '/new/');
  vault.hasArchiveRegistration = jest.fn().mockResolvedValue(false);
  vault.listSavedIsoTitle = jest.fn().mockResolvedValue(JSON.stringify([{...row, link}]));
  try {
    await Renderer.act(async () => {
      renderer.root.findByProps({focusId: 'detail_ext_btn'}).props.onPress();
      jest.advanceTimersByTime(32);
    });
    expect(vault.listSavedIsoTitle).toHaveBeenCalledWith(expect.any(String), expect.any(Number), '00001', '', '');
    expect(NativeModules.VideoPlayerManager.playVideo).toHaveBeenCalledWith(link, expect.any(String));
    expect(vault.registerFolderSubtitles).toHaveBeenCalledWith(link, expect.any(Array));
  } finally {
    delete vault.hasArchiveRegistration;
    delete vault.listSavedIsoTitle;
  }
});

test('external DVD chooser gets the virtual VOB after ISO resolution', async () => {
  const direct = 'http://127.0.0.1:99/zip/disc/Example%20%5BDVD%20Main%5D.vob';
  NativeModules.SecurityVault.listZipMediaEntries.mockResolvedValue(JSON.stringify([
    { name: 'Example [DVD Main].vob', link: direct, durationSec: 7200 },
  ]));
  await mount();
  await pressControl('card_0');
  await Renderer.act(async () => {
    const launch = renderer.root.findByProps({ focusId: 'detail_ext_btn' }).props.onPress();
    jest.advanceTimersByTime(32);
    await launch;
  });
  expect(NativeModules.VideoPlayerManager.playVideo).toHaveBeenCalledWith(direct, expect.any(String));
  expect(NativeModules.SecurityVault.dvdPlaybackUrl).not.toHaveBeenCalled();
});

test('voice results replace pending typed text and only an explicit unique open command navigates', async () => {
  const list = NativeModules.SecurityVault.securePostDirectory;
  const original = list.getMockImplementation();
  const file = {name: 'Example.2009.mkv', id: 'movie', mimeType: 'video/x-matroska'};
  list.mockResolvedValue(JSON.stringify({data: {files: [file]}}));
  const api = NativeModules.VideoPlayerManager;
  const permission = jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
  api.supportsLiveCaptions = true;
  api.voiceSearchReady = jest.fn().mockResolvedValue(true);
  api.startVoiceSearch = jest.fn().mockResolvedValueOnce('TMDB movie title.').mockResolvedValueOnce('Open TMDB movie title.');
  try {
    await mount();
    await pressControl('hdr_search');
    const input = () => renderer.root.findByType(TextInput).props;
    await Renderer.act(async () => input().onChangeText('stale query'));
    await pressControl('search_mic');
    await Renderer.act(async () => { jest.advanceTimersByTime(200); });
    expect(api.startVoiceSearch).toHaveBeenCalledWith(expect.any(String), 'TMDB Movie Title');
    expect(input().value).toBe('TMDB Movie Title');
    expect(renderer.root.findByProps({focusId: 'card_0'})).toBeDefined();
    expect(renderer.root.findAllByProps({focusId: 'detail_play_btn'})).toHaveLength(0);
    await pressControl('search_mic');
    await navigationFrame();
    expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBeDefined();
  } finally {
    permission.mockRestore();
    list.mockImplementation(original);
    delete api.supportsLiveCaptions;
    delete api.voiceSearchReady;
    delete api.startVoiceSearch;
  }
}, 20000);

test('frosted Search dismisses the keyboard on a result tap', async () => {
  await mount();
  await pressControl('hdr_search');
  const input = renderer.root.findByType(TextInput);
  await Renderer.act(async () => input.props.onFocus());
  const row = renderer.root.findByProps({testID: 'search-glass'});
  expect(row.findByType(GlassSurface)).toBeDefined();
  expect(StyleSheet.flatten(row.findByProps({testID: 'search-focus-ring'}).props.style).borderColor).toBe('#FFFFFF80');
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  try {
    await tapPoster('card_0');
    expect(dismiss).toHaveBeenCalled();
    expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBeDefined();
  } finally { dismiss.mockRestore(); }
});

test('header Search opens a focused field and either close control clears the catalog filter', async () => {
  await mount();
  const control = (focusId: string) => renderer.root.findByProps({focusId});
  const press = (id: string) => Renderer.act(async () => control(id).props.onPress());
  const input = () => renderer.root.findByType(TextInput);
  expect(control('hdr_brand').props.touchScaleOnly).toBe(true);
  for (const close of ['search_close', 'hdr_search']) {
    expect(control('hdr_search').props.accessibilityState.expanded).toBe(false);
    expect(renderer.root.findAllByType(TextInput)).toHaveLength(0);
    NativeModules.OnyxHaptics.tick.mockClear();
    await press('hdr_search');
    expect(NativeModules.OnyxHaptics.tick).toHaveBeenCalledTimes(1);
    expect(input().props.autoFocus).toBeFalsy();
    expect(input().props.value).toBe('');
    await Renderer.act(async () => input().props.onChangeText('no such'));
    await Renderer.act(async () => { jest.advanceTimersByTime(100); });
    await Renderer.act(async () => input().props.onChangeText('no such movie'));
    expect(input().props.value).toBe('no such movie');
    await Renderer.act(async () => { jest.advanceTimersByTime(174); });
    expect(control('card_0')).toBeTruthy();
    await Renderer.act(async () => { jest.advanceTimersByTime(1); });
    expect(renderer.root.findAllByProps({focusId: 'card_0'})).toHaveLength(0);
    await press(close);
    expect(renderer.root.findAllByType(TextInput)).toHaveLength(0);
    expect(control('card_0')).toBeTruthy();
  }
});

test('a warm homepage renders its last listing while the worker is still pending', async () => {
  await mount();
  expect(renderer.root.findByProps({ focusId: 'card_0' })).toBeTruthy();
  await Renderer.act(async () => renderer.unmount());
  let refresh!: (value: string) => void;
  NativeModules.SecurityVault.securePostDirectory.mockImplementationOnce(() => new Promise<string>(resolve => { refresh = resolve; }));
  await Renderer.act(async () => { renderer = Renderer.create(<AuthenticatedApp uid="test-user" onLogout={jest.fn()} />); });
  expect(renderer.root.findByProps({ focusId: 'card_0' })).toBeTruthy();
  const brand = renderer.root.findByProps({focusId: 'hdr_brand'});
  try {
    expect(brand.props.accessibilityState.busy).toBe(true);
  } finally {
    await Renderer.act(async () => refresh(JSON.stringify({ data: { files: [] } })));
  }
  expect(renderer.root.findAllByProps({ focusId: 'card_0' })).toHaveLength(0);
  expect(brand.props.accessibilityState.busy).toBe(false);
});

test('Home updates featured metadata from TMDB release dates while a newly uploaded classic keeps the first grid slot', async () => {
  jest.setSystemTime(new Date('2026-12-05T12:00:00Z'));
  const files = [
    {name: 'Mumbai.Express.2005.mkv', id: 'classic', modifiedTime: '2026-12-05', mimeType: 'video/x-matroska'},
    {name: 'December.Feature.2026.HDR.mkv', id: 'fresh', modifiedTime: '2026-11-01', mimeType: 'video/x-matroska'},
  ];
  for (const [i, file] of files.entries()) {
    const info = parseMediaFilename(file.name);
    await AsyncStorage.setItem(metadataCacheKey(info), JSON.stringify({title: info.cleanTitle, year: info.year,
      poster: '/poster.jpg', backdrop: '/backdrop.jpg', rating: i ? '6.4' : '8.8', mediaType: 'movie', tmdbId: 65000 + i}));
  }
  NativeModules.SecurityVault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const foreground = jest.spyOn(require('../LoadingAnimations'), 'useIsAppActive').mockReturnValue(true);
  const api = jest.spyOn(require('../catalogRequests'), 'catalogJson').mockImplementation(async (...args: unknown[]) => {
    const match = String(args[0]).match(/movie\/(6500[01])\?/);
    if (!match) return {};
    await waiting;
    const date = match[1] === '65001' ? '2026-12-02' : '2005-04-15';
    return {id: Number(match[1]), release_date: date, genres: [{name: 'Science Fiction'}, {name: 'Fantasy'}],
      release_dates: {results: [{iso_3166_1: 'IN', release_dates: [{type: 4, release_date: date, certification: 'U/A 13+'}]}]}};
  });
  try {
    await mount();
    const grid = renderer.root.findAllByType(FlatList)[0];
    const originalData = grid.props.data;
    const play = renderer.root.findByProps({focusId: 'featured_details'});
    expect(play.props.accessibilityLabel).toMatch(/December Feature/i);
    expect(originalData[0].id).toBe('classic');
    expect(api.mock.calls.filter(([url]) => String(url).includes('append_to_response=release_dates'))).toHaveLength(2);
    const scroll = jest.spyOn(grid.instance, 'scrollToOffset');
    await Renderer.act(async () => release());
    expect(renderer.root.findByProps({focusId: 'featured_details'})).toBe(play);
    expect(play.props.accessibilityLabel).toMatch(/December Feature/i);
    expect(renderer.root.findByProps({testID: 'hero-metadata'}).findAllByType(Text).map(n => n.props.children))
      .toEqual(['U/A 13+', '★ 6.4', '2026 • Sci-Fi • Fantasy', 'HDR']);
    expect(renderedText(renderer.toJSON())).not.toContain('NEW ON OTT');
    expect(grid.props.data).toBe(originalData);
    expect(scroll).not.toHaveBeenCalled();
  } finally { release(); foreground.mockRestore(); api.mockRestore(); }
}, 20000);

test('Home renders the unrated Summer Holidays Hero with certification, genres and a right-aligned 4K chip', async () => {
  jest.setSystemTime(new Date('2026-12-05T12:00:00Z'));
  const file = {name: 'Summer.Holidays.2026.4K.ETVWIN.mkv', id: 'summer', modifiedTime: '2026-12-05', mimeType: 'video/x-matroska'};
  const id = 67001;
  const backdrop = 'https://image.tmdb.org/t/p/w1280/summer.jpg';
  // The catalog copy predates the zero score in the new TMDB release response.
  await AsyncStorage.setItem(metadataCacheKey(parseMediaFilename(file.name)), JSON.stringify({tmdbId: id, title: 'Summer Holidays',
    year: '2026', mediaType: 'movie', rating: '6.4', backdrop, detailBackdrops: [backdrop]}));
  NativeModules.SecurityVault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [file]}}));
  const foreground = jest.spyOn(require('../LoadingAnimations'), 'useIsAppActive').mockReturnValue(true);
  const api = jest.spyOn(require('../catalogRequests'), 'catalogJson').mockImplementation(async (...args: unknown[]) =>
    String(args[0]).includes('append_to_response=release_dates') ? {id, release_date: '2026-11-06', vote_average: 0,
      backdrop_path: '/summer.jpg', genres: ['Comedy', 'Drama', 'Family'].map(name => ({name})),
      release_dates: {results: [{iso_3166_1: 'IN', release_dates: [{type: 3, certification: 'U/A 7+', release_date: '2026-11-06'}]}]}} : {});
  try {
    await mount();
    expect(renderer.root.findByProps({focusId: 'featured_details'}).props.accessibilityLabel).toBe('Details • Summer Holidays');
    const strip = renderer.root.findByProps({testID: 'hero-metadata'});
    expect(strip.findAllByType(Text).map(n => n.props.children)).toEqual(['U/A 7+', '2026 • Comedy • Drama', '4K']);
    expect(StyleSheet.flatten(strip.props.style).justifyContent).toBe('space-between');
    expect(strip.props.children[1].props.children.props.children).toBe('4K');
  } finally { foreground.mockRestore(); api.mockRestore(); }
}, 20000);

test.each([4, 3])('Home Refresh keeps Summer Holidays below eight later TMDB premieres despite a new upload (release type %i)', async type => {
  jest.setSystemTime(new Date('2026-12-06T12:00:00Z'));
  const title = 'Summer Holidays';
  const name = 'Summer.Holidays.2026.2160p.AMZN.WEB-DL.MULTI.DDP5.1.H.265-JeRi.mkv';
  const dates = ['2026-12-05', '2026-12-03', '2026-12-01', '2026-11-30', '2026-11-25', '2026-11-18', '2026-11-10', '2026-11-07'];
  const base = 68000 + type * 100;
  const movie = (id: number, name: string, modifiedTime: string) => ({id: String(id), name, modifiedTime, mimeType: 'video/x-matroska'});
  const summer = movie(base, name, '2026-11-01');
  const classic = movie(base + 1, 'Classic.2009.AMZN.WEB-DL.mkv', '2026-12-06T08:00:00Z');
  const rivals = dates.map((_, i) => movie(base + 2 + i, 'Premiere.' + String.fromCharCode(65 + i) + '.2026.mkv', '2026-10-01'));
  const files = [classic, ...rivals, summer];
  const details = (id: number) => {
    const isSummer = id === base;
    const file = files.find(f => f.id === String(id))!;
    const released = isSummer ? '2026-11-06' : id === base + 1 ? '2009-04-15' : dates[id - base - 2];
    const genres = isSummer ? ['Comedy', 'Drama', 'Family'] : ['Drama'];
    return {id, title: parseMediaFilename(file.name).cleanTitle, release_date: released, runtime: 144, vote_average: isSummer ? 0 : 8,
      overview: 'A family reunites.', backdrop_path: '/frame.jpg', genres: genres.map((name, i) => ({id: i + 1, name})),
      images: {backdrops: [{file_path: '/frame.jpg', iso_639_1: null, aspect_ratio: 1.78}], posters: [],
        logos: [{file_path: '/title.png', iso_639_1: 'te', aspect_ratio: 3}]},
      credits: {crew: [{job: 'Director', name: 'Srikar Nayan G'}], cast: [{id: 1, name: 'Lead', profile_path: '/actor.jpg'}]},
      release_dates: {results: [{iso_3166_1: 'IN', release_dates: [{type: isSummer ? type : 4, release_date: released, certification: 'U/A 7+'}]}]}};
  };
  for (const file of files) {
    const raw = details(Number(file.id));
    await AsyncStorage.setItem(metadataCacheKey(parseMediaFilename(file.name)), JSON.stringify({tmdbId: raw.id, title: raw.title,
      year: raw.release_date.slice(0, 4), mediaType: 'movie', voteAverage: raw.vote_average, overview: raw.overview, poster: '/poster.jpg',
      runtimeMinutes: raw.runtime, director: raw.credits.crew[0].name, detailBackdrops: ['/frame.jpg'], genres: raw.genres.map(g => g.name),
      certification: 'U/A 7+', effectiveReleaseDate: raw.release_date, ottReleaseDate: raw.release_dates.results[0].release_dates[0].type === 4 ? raw.release_date : null}));
  }
  const vault = NativeModules.SecurityVault;
  vault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  let finishRefresh!: (response: string) => void;
  vault.securePostDirectory.mockImplementationOnce(() => new Promise<string>(resolve => { finishRefresh = resolve; }));
  const foreground = jest.spyOn(require('../LoadingAnimations'), 'useIsAppActive').mockReturnValue(true);
  const api = jest.spyOn(require('../catalogRequests'), 'catalogJson').mockImplementation(async (...args: unknown[]) => {
    const url = String(args[0]);
    const id = Number(url.match(/movie\/(\d+)/)?.[1]);
    if (!files.some(f => f.id === String(id))) return {};
    const raw = details(id);
    return url.includes('/images') ? {id, ...raw.images} : raw;
  });
  try {
    await mount();
    const grid = renderer.root.findAllByType(FlatList)[0];
    const cards = () => renderer.root.findByType(require('../src/components/StudioRails').HeroCarousel).props.cards as {title: string}[];
    expect(cards().map(c => c.title)).toEqual(rivals.map(f => details(Number(f.id)).title));
    await refreshFromHub();
    // A returning network response can land after the reader has scrolled away from the header.
    if (type === 3) await Renderer.act(async () => { grid.props.onScrollBeginDrag(); });
    const fresh = {...summer, createdTime: '2026-12-06T10:00:00Z', modifiedTime: '2026-12-06T11:00:00Z'};
    await Renderer.act(async () => { finishRefresh(JSON.stringify({data: {files: [...files.slice(0, -1), fresh]}})); });
    await Renderer.act(async () => { jest.advanceTimersByTime(500); });
    expect(cards().map(c => c.title)).toEqual(rivals.map(f => details(Number(f.id)).title));
    expect(renderer.root.findByProps({focusId: 'featured_details'}).props.accessibilityLabel)
      .toBe('Details • ' + details(Number(rivals[0].id)).title);
    if (type === 3) {
      expect(grid.props.data[0].id).toBe(classic.id);
      await Renderer.act(async () => { grid.props.onScroll({nativeEvent: {contentOffset: {y: 0}}}); });
    }
    expect(grid.props.data[0].name).toBe(name);
  } finally { api.mockRestore(); foreground.mockRestore(); }
}, 30000);

test('Home finds a current-year movie outside the viewport and re-ranks it when the delayed release date arrives', async () => {
  jest.setSystemTime(new Date('2026-12-06T12:00:00Z'));
  const late = {name: 'John.Doe.2026.mkv', id: 'late', modifiedTime: '2026-01-01', mimeType: 'video/x-matroska'};
  const earlier = Array.from({length: 24}, (_, i) => ({
    id: 'early-' + i, name: 'Earlier' + i + '.2026.mkv', modifiedTime: '2026-12-05', mimeType: late.mimeType,
    metadata: {title: 'Earlier' + i, year: '2026', tmdbId: 951000 + i, mediaType: 'movie', effectiveReleaseDate: '2026-06-01'},
  }));
  const vault = NativeModules.SecurityVault;
  vault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [...earlier, late]}}));
  const foreground = jest.spyOn(require('../LoadingAnimations'), 'useIsAppActive').mockReturnValue(true);
  const movie = {id: 951111, title: 'John Doe', release_date: '2026-11-13', original_language: 'en',
    poster_path: '/john.jpg', backdrop_path: '/john-wide.jpg'};
  let finish!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const api = jest.spyOn(require('../catalogRequests'), 'catalogJson').mockImplementation(async (...args: unknown[]) => {
    const url = String(args[0]);
    if (url.includes('query=John%20Doe')) {
      await wait;
      return {results: [movie]};
    }
    if (url.includes('/movie/951111')) {
      const images = {backdrops: [{file_path: '/clean.jpg', iso_639_1: null, aspect_ratio: 1.78}],
        logos: [{file_path: '/john.png', iso_639_1: 'en'}], posters: []};
      return url.includes('/images') ? {id: movie.id, ...images} : {...movie, images};
    }
    return {results: [], d: []};
  });
  try {
    await mount();
    const cards = () => renderer.root.findByType(HeroCarousel).props.cards;
    expect(cards()).toHaveLength(8);
    expect(cards().some((card: {title: string}) => card.title === movie.title)).toBe(false);
    expect(api.mock.calls.some(([url]) => String(url).includes('query=John%20Doe'))).toBe(true);
    await Renderer.act(async () => finish());
    await Renderer.act(async () => { await jest.advanceTimersByTimeAsync(600); });
    expect(cards()[0].title).toBe(movie.title);
    expect(renderer.root.findByProps({focusId: 'featured_details'}).props.accessibilityLabel).toBe('Details • John Doe');
    expect(api.mock.calls.some(([url]) => String(url).includes('/movie/951111/images'))).toBe(true);
  } finally { finish(); api.mockRestore(); foreground.mockRestore(); }
}, 30000);

test('scrolling beneath the fixed header fades in the glass and preserves the measured logo host', async () => {
  const event = Animated.event;
  const binding = jest.spyOn(Animated, 'event').mockImplementation((mapping, config) =>
    event(mapping, {...config, useNativeDriver: false}));
  try {
    await mount();
    const logo = () => renderer.root.findByProps({testID: 'home-header-logo'});
    const target = logo();
    expect(target.props.collapsable).toBe(false);
    const recycler = renderer.root.findAllByType(FlashList).find(node => !node.props.horizontal)!;
    expect(recycler.props.scrollEventThrottle).toBe(16);
    expect(StyleSheet.flatten(recycler.props.contentContainerStyle).paddingBottom).toBeGreaterThan(48);
    const list = recycler.findByType(FlatList);
    const opacity = () => StyleSheet.flatten(renderer.root.findByProps({testID: 'catalog-header-frost'}).props.style).opacity.__getValue();
    const scroll = (y: number) => Renderer.act(async () => list.props.onScroll({nativeEvent: {contentOffset: {x: 0, y}}}));
    expect(opacity()).toBe(0);
    await scroll(48);
    expect(opacity()).toBe(1);
    expect(logo()).toBe(target);
    await scroll(0);
    expect(opacity()).toBe(0);
    expect(binding).toHaveBeenCalledWith([{nativeEvent: {contentOffset: {y: expect.any(Animated.Value)}}}],
      expect.objectContaining({useNativeDriver: true, listener: expect.any(Function)}));
  } finally { binding.mockRestore(); }
});

test('the Home carousel stops beyond its own measured height and restarts on returning to the top', async () => {
  const files = ['First', 'Second', 'Third'].map((title, i) => ({
    name: title + '.2026.WEB-DL.mkv', id: 'hero-' + i, mimeType: 'video/x-matroska',
    metadata: {title, backdrop: 'https://art.example/' + i + '.jpg'},
  }));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  const foreground = jest.spyOn(require('../LoadingAnimations'), 'useIsAppActive').mockReturnValue(true);
  try {
    await mount();
    const list = renderer.root.findAllByType(FlatList)[0];
    const carousel = renderer.root.findByType(HeroCarousel);
    const label = () => renderer.root.findByProps({focusId: 'featured_details'}).props.accessibilityLabel;
    const scroll = (y: number) => Renderer.act(async () => list.props.onScroll({nativeEvent: {contentOffset: {y}}}));
    await Renderer.act(async () => renderer.root.findByProps({testID: 'home-hero-viewport'}).props.onLayout(
      {nativeEvent: {layout: {height: 220}}}));
    await scroll(219);
    expect(carousel.props.active).toBe(true);
    const first = label();
    await scroll(221);
    expect(carousel.props.active).toBe(false);
    await Renderer.act(async () => { jest.advanceTimersByTime(6000); });
    expect(label()).toBe(first);
    await scroll(90);
    expect(carousel.props.active).toBe(false);
    await scroll(0);
    expect(carousel.props.active).toBe(true);
    await Renderer.act(async () => { jest.advanceTimersByTime(5500); });
    expect(label()).not.toBe(first);
    const second = label();
    const selectedSlide = carousel.findByProps({testID: 'hero-reveal-4'});
    const decoded = selectedSlide.findByType(Image);
    await Renderer.act(async () => decoded.props.onLoad!({} as any));
    await Renderer.act(async () => { jest.advanceTimersByTime(220); });
    const metadata = carousel.findByProps({testID: 'hero-metadata'});
    await pressControl('dock_watchlist');
    expect(carousel.props.active).toBe(false);
    await Renderer.act(async () => { jest.advanceTimersByTime(6000); });
    await pressControl('dock_all');
    expect(renderer.root.findByType(HeroCarousel)).toBe(carousel);
    expect(carousel.findByProps({testID: 'hero-reveal-4'}).findByType(Image)).toBe(decoded);
    expect(carousel.findByProps({testID: 'hero-metadata'})).toBe(metadata);
    expect(label()).toBe(second);
  } finally { foreground.mockRestore(); }
}, 20000);

function posterRims(button: Renderer.ReactTestInstance) {
  return button.findAllByType(View).filter(view => {
    const style = StyleSheet.flatten(view.props.style);
    return view.props.pointerEvents === 'none' && style?.borderColor === '#FFFFFF' && style.borderWidth > 0;
  });
}

test('phone posters keep touch feedback without a press rim or lingering focus after Details', async () => {
  const tv = jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(false);
  try {
    await mount();
    const card = () => renderer.root.findByProps({nativeID: 'card_0'});
    const expectBorderless = () => {
      expect(card().props).toMatchObject({accessible: true, focusable: false, highlighted: false, scaleOnly: true});
      expect(StyleSheet.flatten(card().props.style).boxShadow).toBeUndefined();
      expect(posterRims(card())).toHaveLength(0);
    };
    expectBorderless();
    const press = card().find(node => !!node.props.onPressIn && !!node.props.onPressOut);
    const spring = jest.spyOn(Animated, 'spring');
    try {
      await Renderer.act(async () => {
        card().props.onFocus({});
        press.props.onPressIn({});
      });
      expect(spring).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({toValue: .96, useNativeDriver: true}));
      expectBorderless();
      await Renderer.act(async () => press.props.onPressOut({}));
    } finally { spring.mockRestore(); }
    await tapPoster('card_0');
    await pressControl('detail_back_btn');
    expectBorderless();
  } finally { tv.mockRestore(); }
}, 30000);

test('Fire TV retains the catalog FlatList and its focusable poster cells', async () => {
  const tv = jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
  try {
    await mount();
    expect(renderer.root.findAllByType(FlashList)).toHaveLength(0);
    const list = renderer.root.findAllByType(FlatList)[0];
    expect(list.props.windowSize).toBe(5);
    const card = renderer.root.findByProps({nativeID: 'card_0'});
    expect(card.props).toMatchObject({focusable: true, scaleOnly: false, focusScale: 1.05});
    await Renderer.act(async () => card.props.onFocus({}));
    expect(card.props.highlighted).toBe(true);
    expect(StyleSheet.flatten(card.props.style).boxShadow).toBeTruthy();
    expect(posterRims(card)).toHaveLength(1);
    await Renderer.act(async () => card.props.onBlur({}));
    expect(card.props.highlighted).toBe(false);
    expect(StyleSheet.flatten(card.props.style).boxShadow).toBeUndefined();
  } finally { tv.mockRestore(); }
}, 30000);

test('a 224-movie grid holds its anchor and mounted header across late TMDB edition merges', async () => {
  const files = Array.from({length: 224}, (_, i) => ({
    id: 'drive-' + i, name: 'Movie' + i + '.2009.mkv', mimeType: 'video/x-matroska',
  }));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  NativeModules.SecurityVault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  let hydrate!: () => void;
  const waiting = new Promise<void>(resolve => { hydrate = resolve; });
  const resolve = jest.spyOn(require('../src/components/titleDiscovery'), 'resolveTitleMetadata')
    .mockImplementation(async (...args: unknown[]) => {
      if (!/^Movie22[23]$/i.test(String(args[2]))) return;
      await waiting;
      return {meta: {title: 'A longer hydrated title for two editions', poster: 'https://image/merged',
        rating: '8.2', tmdbId: 321, mediaType: 'movie'}};
    });
  try {
    await mount();
    const list = renderer.root.findAllByType(FlatList)[0];
    const scroll = jest.spyOn(list.instance, 'scrollToOffset').mockImplementation(() => {});
    const card = (index: number) => renderer.root.findByProps({focusId: 'card_' + index});
    const originalData = list.props.data;
    const keys = () => list.props.data.map(list.props.keyExtractor);
    expect(originalData).toHaveLength(224);
    expect(new Set(keys()).size).toBe(224);
    const recycler = renderer.root.findAllByType(FlashList).find(node => !node.props.horizontal)!;
    expect(recycler.props.drawDistance).toBeGreaterThan(0);
    expect(recycler.props.maintainVisibleContentPosition).toEqual({disabled: true});
    expect(recycler.props.getItemType(originalData[0])).toBe('title');
    const header = renderer.root.findByProps({focusId: 'featured_details'});
    await Renderer.act(async () => {
      list.props.onLayout({nativeEvent: {layout: {width: 390}}});
      list.props.ListHeaderComponent.props.onLayout({nativeEvent: {layout: {height: 230}}});
    });
    const anchorIndex = 150;
    const anchor = keys()[anchorIndex];
    const row = Math.floor(anchorIndex / list.props.numColumns);
    const offset = 230 + catalogRowMetrics(390, list.props.numColumns, 1).row * row;
    await Renderer.act(async () => {
      list.props.onScrollBeginDrag();
      list.props.onScroll({nativeEvent: {contentOffset: {y: offset}}});
      list.props.onScrollEndDrag({nativeEvent: {contentOffset: {y: offset}}});
    });
    const untouchedChildren = card(3).props.children;
    await Renderer.act(async () => hydrate());
    expect(renderedText(card(0))).toContain('A longer hydrated title');
    expect(card(3).props.children === untouchedChildren).toBe(true);
    expect(renderer.root.findByProps({focusId: 'featured_details'}) === header).toBe(true);
    expect(list.props.data).toBe(originalData);
    expect(keys()[anchorIndex]).toBe(anchor);
    expect(scroll).not.toHaveBeenCalled();

    await pressControl('dock_movies');
    expect(list.props.data).toHaveLength(223);
    expect(scroll.mock.calls).toEqual([[{offset: 0, animated: false}]]);
    await pressControl('dock_movies');
    expect(scroll).toHaveBeenCalledTimes(1);
    await openDockFilters();
    await pressControl('filter_az');
    await pressControl('filter_close');
    await Renderer.act(async () => jest.advanceTimersByTime(400));
    expect(scroll).toHaveBeenCalledTimes(2);
    await pressControl('hdr_search');
    await Renderer.act(async () => renderer.root.findByType(TextInput).props.onChangeText('Movie17'));
    await Renderer.act(async () => { jest.advanceTimersByTime(175); });
    expect(scroll).toHaveBeenCalledTimes(3);
    await refreshFromHub();
    expect(scroll).toHaveBeenCalledTimes(4);
    expect(NativeModules.SecurityVault.securePostDirectory).toHaveBeenCalledTimes(2);
  } finally { hydrate(); resolve.mockRestore(); }
}, 30000);

test('the first poster tap opens the current editions when a held cached row gains a Drive ID', async () => {
  const name = 'Signal.2026.1080p.mkv';
  const cached = {name, mimeType: 'video/x-matroska'};
  await AsyncStorage.setItem(JSON.stringify(['directory_v1', 'https://library', '', '/0:/']),
    JSON.stringify({files: [cached], displayPath: '/0:/'}));
  let listDrive!: (response: string) => void;
  NativeModules.SecurityVault.securePostDirectory.mockImplementationOnce(() => new Promise<string>(resolve => { listDrive = resolve; }));
  await mount();
  const grid = renderer.root.findAllByType(FlatList)[0];
  expect(grid.props.keyExtractor(grid.props.data[0])).toContain('path:');
  await Renderer.act(async () => {
    grid.props.onScrollBeginDrag();
    grid.props.onScrollEndDrag({nativeEvent: {contentOffset: {y: 45}}});
  });
  await Renderer.act(async () => listDrive(JSON.stringify({data: {files: [
    {...cached, id: '1080'}, {...cached, name: 'Signal.2026.2160p.mkv', id: '2160'},
  ]}})));
  expect(grid.props.keyExtractor(grid.props.data[0])).toContain('path:');
  await tapPoster('card_0');
  expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBeTruthy();
  expect(renderer.root.findByProps({focusId: 'detail_quality_btn'})).toBeTruthy();
});

test('a recycled poster responder opens its new title while the artwork is loading', async () => {
  const files = ['Signal', 'Spider-Man'].map(title => ({id: title, name: title + '.2026.mkv', mimeType: 'video/x-matroska'}));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  await mount();
  // Reuse one cell at the same index, as FlashList does on the phone.
  const grid = renderer.root.findAllByType(FlashList).find(node => !node.props.horizontal)!;
  const row = (item: typeof files[number]) => grid.props.renderItem({item, index: 0, target: 'Cell'});
  let cell!: Renderer.ReactTestRenderer;
  try {
    await Renderer.act(async () => { cell = Renderer.create(row(files[0])); });
    const host = () => cell.root.find(node => typeof node.type === 'string' && !!node.props.onResponderGrant);
    const original = host();
    await Renderer.act(async () => cell.update(row(files[1])));
    expect(host()).toBe(original);
    const skeleton = cell.root.findByProps({testID: 'obsidian-shimmer'});
    expect(skeleton.props.pointerEvents).toBe('none');
    await tapPoster('card_0', cell.root);
    expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBeTruthy();
    const titles = renderer.root.findAllByType(Text).filter(node => node.props.accessibilityRole === 'header');
    expect(titles.map(renderedText)).toEqual(expect.arrayContaining([expect.stringMatching(/Spider[- ]Man/i)]));
  } finally { await Renderer.act(async () => cell?.unmount()); }
});

test('a cold Home keeps its catalog list and replaces only the reserved Hero slot when Drive responds', async () => {
  let reply!: (value: string) => void;
  NativeModules.SecurityVault.securePostDirectory.mockImplementationOnce(() => new Promise<string>(resolve => { reply = resolve; }));
  await mount();
  const list = renderer.root.findByType(FlatList);
  expect(list.props.ListHeaderComponent).toBeDefined();
  const heroHost = renderer.root.findByProps({testID: 'home-hero-viewport'});
  expect(renderer.root.findByProps({testID: 'hero-placeholder'})).toBeDefined();
  await Renderer.act(async () => reply(JSON.stringify({data: {files: [
    {name: 'Example.2009.iso', size: '50000000000', id: 'outer', mimeType: 'application/octet-stream'},
  ]}})));
  expect(renderer.root.findAllByType(FlatList)).toContain(list);
  expect(renderer.root.findAllByProps({testID: 'hero-placeholder'})).toHaveLength(0);
  expect(renderer.root.findByProps({testID: 'home-hero-viewport'})).toBe(heroHost);
});

test('only an explicit refresh bypasses the library edge cache', async () => {
  const list = NativeModules.SecurityVault.securePostDirectory;
  await mount();
  expect(list.mock.calls.map(([path]: [string]) => path)).toEqual(['/0:/']);
  let finish!: (value: string) => void;
  list.mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve; }));
  await refreshFromHub();
  expect(renderer.root.findByProps({focusId: 'hdr_brand'}).props.accessibilityState.busy).toBe(true);
  const pull = renderer.root.findByType(FlatList).props.refreshControl;
  expect(pull.props.colors).toEqual(['transparent']);
  await Renderer.act(async () => finish(JSON.stringify({data: {files: []}})));
  expect(renderer.root.findByProps({focusId: 'hdr_brand'}).props.accessibilityState.busy).toBe(false);
  expect(list.mock.calls.map(([path]: [string]) => path)).toEqual(['/0:/', expect.stringMatching(/^\/0:\/\?_t=\d+$/)]);
});

test('a cold launch from details ignores legacy route storage and opens the Home catalog', async () => {
  const vault = NativeModules.SecurityVault;
  vault.listZipMediaEntries.mockResolvedValue(JSON.stringify([{ name: 'feature.vob', link: 'http://127.0.0.1/zip/id/feature.vob' }]));
  await mount();
  await Renderer.act(async () => renderer.root.findByProps({ focusId: 'card_0' }).props.onPress());
  expect(renderer.root.findByProps({ focusId: 'detail_play_btn' })).toBeTruthy();
  await Renderer.act(async () => renderer.unmount());
  const key = JSON.stringify(['navigation_v1', 'https://library', '']);
  expect(await AsyncStorage.getItem(key)).toBeNull();
  await AsyncStorage.setItem(key, JSON.stringify({ screen: 'details', item: { name: 'Osthe.iso' },
    currentPath: '/0:/Tamil/', pathStack: ['/0:/', '/0:/Tamil/'] }));
  vault.listZipMediaEntries.mockClear();
  vault.securePostDirectory.mockClear();
  await mount();
  expect(renderer.root.findByProps({ focusId: 'card_0' })).toBeTruthy();
  expect(renderer.root.findAllByProps({ focusId: 'detail_play_btn' })).toHaveLength(0);
  expect(vault.listZipMediaEntries).not.toHaveBeenCalled();
  expect(vault.securePostDirectory.mock.calls.map(([path]: [string]) => path)).toEqual(['/0:/']);
});

test('Back from internal playback and unmount during playback both release the brightness override', async () => {
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const reset = NativeModules.VideoPlayerManager.resetWindowBrightness;
  const vault = NativeModules.SecurityVault;
  vault.listZipMediaEntries.mockResolvedValue(JSON.stringify([{ name: 'feature.vob', link: 'http://127.0.0.1/zip/id/feature.vob' }]));
  vault.dvdPlaybackUrl.mockResolvedValue('http://127.0.0.1/hls/id/dvd.m3u8');
  try {
    await mount();
    await pressControl('card_0');
    const play = async () => Renderer.act(async () => renderer.root.findByProps({ focusId: 'detail_play_btn' }).props.onPress());
    await play();
    await firstFrame();
    await pressControl('player_fullscreen');
    expect(reset).not.toHaveBeenCalled();
    const handler = back.mock.calls.filter(([name]) => name === 'hardwareBackPress').pop()![1];
    await Renderer.act(async () => { expect(handler({ type: 'hardwareBackPress', timeStamp: Date.now() })).toBe(true); });
    expect(reset).toHaveBeenCalledTimes(1);
    expect(renderer.root.findAllByProps({focusId: 'detail_play_btn'})).toHaveLength(0);
    await pressControl('player_fullscreen');
    await Renderer.act(async () => renderer.unmount());
    expect(reset).toHaveBeenCalledTimes(2);
  } finally { back.mockRestore(); }
});

test('only the selected English DVD track uses the native subtitle view and Off clears it', async () => {
  const vault = NativeModules.SecurityVault;
  const url = 'http://127.0.0.1/hls/id/dvd.m3u8';
  vault.listZipMediaEntries.mockResolvedValue(JSON.stringify([{ name: 'feature.vob', link: 'http://127.0.0.1/zip/id/feature.vob' }]));
  vault.dvdPlaybackUrl.mockResolvedValue(url);
  vault.dvdSubtitleTracks.mockResolvedValueOnce(['English', 'Tamil']);
  await mount();
  await pressControl('card_0');
  await Renderer.act(async () => renderer.root.findByProps({focusId: 'detail_play_btn'}).props.onPress());

  const select = NativeModules.VideoPlayerManager.setDvdDialogue;
  await firstFrame();
  await pressControl('player_settings');
  await pressControl('studio_tab_subtitles');
  await pressLabel('English • DVD Subpicture');
  await Renderer.act(async () => { jest.advanceTimersByTime(200); });
  expect(select).toHaveBeenLastCalledWith(url, 0, 0);
  expect(renderer.root.findAllByType(DvdSubtitleOverlay)).toHaveLength(0);
  await pressControl('player_settings');
  await pressControl('studio_tab_subtitles');
  await pressLabel('Tamil • DVD Subpicture');
  await Renderer.act(async () => { jest.advanceTimersByTime(200); });
  expect(select).toHaveBeenLastCalledWith(url, -1, 0);
  expect(renderer.root.findByType(DvdSubtitleOverlay).props.track).toBe(1);
  await pressControl('player_settings');
  await pressControl('studio_tab_subtitles');
  await pressLabel('English • DVD Subpicture');
  await Renderer.act(async () => { jest.advanceTimersByTime(200); });
  await pressControl('player_settings');
  await pressControl('studio_tab_subtitles');
  await pressLabel('Off');
  await Renderer.act(async () => { jest.advanceTimersByTime(200); });
  expect(select.mock.calls.slice(-2)).toEqual([[url, 0, 0], [url, -1, 0]]);
  expect(renderer.root.findAllByType(DvdSubtitleOverlay)).toHaveLength(0);
});

test('manual tracks persist immediately, survive a cold resume and restore from Firebase alone after reinstall', async () => {
  const uid = 'track-user';
  const files = [{id: 'stable-movie', name: 'Coast.2009.mkv', mimeType: 'video/x-matroska'}];
  const list = NativeModules.SecurityVault.securePostDirectory;
  const original = list.getMockImplementation();
  list.mockResolvedValue(JSON.stringify({data: {files}}));
  const docs = new Map<string, string>();
  globalThis.fetch = jest.fn(async (url: any, opts: any) => {
    const path = String(url);
    const kind = path.split('/').pop()!;
    if (opts?.method === 'POST') {
      const write = JSON.parse(opts.body).writes[0].update;
      docs.set(write.name.split('/').pop(), write.fields.payloadJson.stringValue);
      return {ok: true, status: 200, json: async () => ({writeResults: [{updateTime: 'v2'}]})};
    }
    return {ok: docs.has(kind), status: docs.has(kind) ? 200 : 404,
      json: async () => ({updateTime: 'v1', fields: {payloadJson: {stringValue: docs.get(kind)}}})};
  }) as any;
  const boot = async (online: boolean) => {
    await Renderer.act(async () => {
      renderer = Renderer.create(<AuthenticatedApp uid={uid} idToken={online ? 'verified' : undefined} onLogout={jest.fn()} />);
    });
  };
  const player = () => renderer.root.findByType('Video' as any);
  const audio = [{index: 0, language: 'en', selected: true}, {index: 4, language: 'ta', type: 'audio/ac3', channelCount: 6}];
  const text = [{index: 8, language: 'es', title: 'Spanish'}];
  const choose = async (label: string) => {
    await firstFrame();
    await pressControl('player_settings');
    if (label === 'Spanish' || label === 'Off') await pressControl('studio_tab_subtitles');
    await pressLabel(label);
    await Renderer.act(async () => { jest.advanceTimersByTime(250); });
  };
  const cloud = () => JSON.parse(docs.get('watchHistory')!)[0];
  try {
    await boot(true);
    await pressControl('card_0');
    await pressControl('detail_play_btn');
    await Renderer.act(async () => { await player().props.onLoad({duration: 1000, audioTracks: audio, textTracks: text}); });
    await Renderer.act(async () => player().props.onProgress({currentTime: 52}));
    await choose('Tamil • DD 5.1');
    // Exo still reports English selected while the first switch is pending.
    await choose('English');
    expect(player().props.selectedAudioTrack).toEqual({type: 'index', value: '0'});
    await choose('Tamil • DD 5.1');
    await choose('Spanish');
    expect(cloud()).toMatchObject({positionMs: 52000, trackFileId: 'stable-movie',
      audioPref: {language: 'Tamil', channels: 6}, subtitlePref: {language: 'Spanish', subtitleDisabled: false}});
    const savedTime = cloud().audioPref.updatedAt;

    await Renderer.act(async () => renderer.unmount());
    await boot(false);
    await pressControl('cw_play_0');
    const src = player().props.source;
    // The initial catalog can report a forced track before load-time defaults run.
    await Renderer.act(async () => player().props.onTextTracks({textTracks: [{...text[0], index: 3, selected: true}]}));
    expect(player().props.selectedTextTrack).toBeUndefined();
    await Renderer.act(async () => player().props.onLoad({duration: 1000, textTracks: [{...text[0], index: 3, selected: false}]}));
    await Renderer.act(async () => player().props.onAudioTracks({audioTracks: [audio[0], {...audio[1], index: 9}]}));
    await Renderer.act(async () => player().props.onTextTracks({textTracks: [{...text[0], index: 3}]}));
    expect(player().props.selectedAudioTrack).toEqual({type: 'index', value: '9'});
    expect(player().props.selectedTextTrack).toEqual({type: 'index', value: '3'});
    expect(player().props.source).toBe(src);

    await Renderer.act(async () => renderer.unmount());
    await AsyncStorage.clear();
    await boot(true);
    await pressControl('cw_play_0');
    await Renderer.act(async () => player().props.onLoad({duration: 1000,
      audioTracks: [{...audio[1], selected: true}], textTracks: [{...text[0], selected: true}]}));
    expect(player().props.selectedAudioTrack).toBeUndefined();
    expect(player().props.selectedTextTrack).toBeUndefined();
    await choose('Off');
    const disabled = player().props.selectedTextTrack;
    expect(disabled).toEqual({type: 'disabled'});
    await Renderer.act(async () => player().props.onTextTracks({textTracks: text}));
    expect(player().props.selectedTextTrack).toBe(disabled);
    expect(cloud().audioPref.updatedAt).toBe(savedTime);
    expect(cloud().subtitlePref).toMatchObject({subtitleDisabled: true});
    await Renderer.act(async () => renderer.unmount());
    await AsyncStorage.clear();
    await boot(true);
    await pressControl('cw_play_0');
    await Renderer.act(async () => player().props.onLoad({duration: 1000, textTracks: [{...text[0], selected: true, forced: true}]}));
    expect(player().props.selectedTextTrack).toEqual({type: 'disabled'});
  } finally { list.mockImplementation(original); }
}, 30000);

test('a cloud-only DVD card starts the recovered title at the saved position on the first load', async () => {
  const oldFetch = globalThis.fetch;
  const vault = NativeModules.SecurityVault;
  const row = {mediaKey: 'dvd', updatedAt: 10, fileName: 'Osthe.iso', title: 'Osthe',
    filePath: '/0:/Tamil/Osthe.iso', mediaType: 'dvd_iso', sourceSize: 1000, vobGroup: '01',
    audioPref: {language: 'Tamil', updatedAt: 19}, subtitlePref: {language: 'Tamil', subtitleDisabled: false, updatedAt: 18},
    selectedTitleId: '2', positionMs: 41250, durationMs: 60000, progressPct: 68.75};
  globalThis.fetch = jest.fn(async (url: any) => ({
    ok: true, status: 200, json: async () => ({updateTime: 'v1',
      fields: {payloadJson: {stringValue: JSON.stringify(String(url).endsWith('watchHistory') ? [row] : [])}}}),
  })) as any;
  const url = 'http://127.0.0.1:77/zip/new/Osthe.vob';
  let finish!: (value: string) => void;
  vault.listSavedIsoTitle = jest.fn(() => new Promise<string>(resolve => { finish = resolve; }));
  const playlist = 'http://127.0.0.1:77/hls/new/dvd.m3u8';
  vault.dvdPlaybackUrl.mockResolvedValueOnce(playlist);
  vault.dvdSubtitleTracks.mockResolvedValueOnce(['English', 'Tamil']);
  vault.seekIsoPlayback = jest.fn();
  try {
    await Renderer.act(async () => {
      renderer = Renderer.create(<AuthenticatedApp uid="restored" idToken="verified" onLogout={jest.fn()} />);
    });
    await Renderer.act(async () => { renderer.root.findByProps({focusId: 'cw_play_0'}).props.onPress(); });
    expect(vault.listSavedIsoTitle).toHaveBeenCalledWith('https://library/0:/Tamil/Osthe.iso#name=Osthe.iso', 1000, '', '01', '2');
    const pendingPage = renderer.root.findByProps({testID: 'detail-scroll'});
    for (const id of ['cast-loading', 'related-loading']) {
      const rail = pendingPage.findByProps({testID: id});
      expect(StyleSheet.flatten(rail.props.style).minHeight).toBeGreaterThanOrEqual(210);
    }
    expect(renderedText(renderer.toJSON())).toContain('Loading stream...');
    expect(renderer.root.findAllByProps({focusId: 'detail_play_btn'})).toHaveLength(0);
    await Renderer.act(async () => finish(JSON.stringify([{name: 'Osthe [DVD Main].vob',
      isZipEntry: true, selectedTitleId: 2, vobGroup: '01', link: url}])));
    expect(renderer.root.findByProps({testID: 'detail-scroll'})).toBe(pendingPage);
    const player = renderer.root.findByType('Video' as any);
    expect(player.props.source).toMatchObject({uri: playlist, startPosition: 41250});
    await Renderer.act(async () => player.props.onLoad({duration: 0, audioTracks: [{language: 'ta', index: 4}]}));
    expect(player.props.selectedAudioTrack).toEqual({type: 'index', value: '4'});
    expect(renderer.root.findByType(DvdSubtitleOverlay).props.track).toBe(1);
    expect(vault.seekIsoPlayback).not.toHaveBeenCalled();
    await Renderer.act(async () => player.props.onProgress({currentTime: 42}));
    const local = JSON.parse((await AsyncStorage.getItem('gdstream.userData.restored.watchHistory'))!);
    expect(local[0]).toMatchObject({mediaKey: 'dvd', positionMs: 42000, durationMs: 60000});
  } finally { delete vault.listSavedIsoTitle; globalThis.fetch = oldFetch; }
});

test('Home cycles poster densities and restores the saved list with its TMDB title and rating', async () => {
  await mount();
  const byId = (focusId: string) => renderer.root.findByProps({focusId});
  const columns = () => renderer.root.findAllByType(FlatList)[0].props.numColumns;
  const cycle = () => Renderer.act(async () => byId('hdr_view').props.onPress());
  expect(byId('featured_details').props.accessibilityLabel).toBe('Details • TMDB Movie Title');
  expect(renderedText(byId('card_0').findAllByType(Text).map(node => node.props.children))).toContain('TMDB Movie Title');
  expect(columns()).toBe(2);
  await cycle();
  expect(columns()).toBe(3);
  await cycle();
  expect(columns()).toBe(1);
  await Renderer.act(async () => renderer.unmount());
  await mount();
  expect(columns()).toBe(1);
  for (const nativeID of ['card_0', 'card_0_action', 'featured_details']) {
    expect(renderer.root.findByProps({nativeID}).props).toMatchObject({focusable: false, scaleOnly: true});
  }
  expect(byId('card_0_action').props.accessibilityLabel).toBe('Play TMDB Movie Title');
  expect(renderedText(renderer.toJSON())).toContain('★ 7.8');
  await cycle();
  expect(columns()).toBe(2);
  await Renderer.act(async () => byId('dock_watchlist').props.onPress());
  expect(renderer.root.findAllByProps({focusId: 'featured_details'})).toHaveLength(0);
});

test('featured ISO opens Details and waits for an explicit Play before preparing playback', async () => {
  const vault = NativeModules.SecurityVault;
  const url = 'http://127.0.0.1:77/zip/main/Main.m2ts';
  vault.listZipMediaEntries.mockResolvedValueOnce(JSON.stringify([{name: 'Main.m2ts', isZipEntry: true,
    link: url, archiveFormat: 'ISO', durationSec: 600}]));
  await mount();
  await pressControl('featured_details');
  expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
  expect(vault.prepareArchivePlayback).not.toHaveBeenCalled();
  await pressControl('detail_play_btn');
  expect(vault.prepareArchivePlayback).toHaveBeenCalledTimes(1);
  expect(renderer.root.findByType('Video' as any).props.source.uri).toBe(url);
});


test('cached episode art falls through to the neutral series scene, then standard art and black', async () => {
  const {episodeMetadata} = require('../src/components/episodeMetadata');
  const season = jest.spyOn(episodeMetadata, 'season').mockReturnValue({episodes: {2: {stillUrl: '/scene.jpg'}}});
  const backdrops = jest.spyOn(episodeMetadata, 'backdrop').mockReturnValue({neutral: '/neutral.jpg', english: '/english.jpg'});
  const file = {name: 'Ocean.S01E02.mkv'};
  const episode = episodeIdentity(file);
  try {
    await Renderer.act(async () => {
      renderer = Renderer.create(<StreamLoadingCover file={file} episode={episode} meta={{poster: '/poster.jpg',
        backdrop: '/poster.jpg'}} loading reduced={false}/>);
    });
    const art = () => renderer.root.findByProps({testID: 'stream-artwork'});
    for (const path of ['scene.jpg', 'neutral.jpg', 'english.jpg']) {
      expect(art().props.source.uri).toBe(TMDB_IMAGES + '/w780/' + path);
      await Renderer.act(async () => art().props.onError());
    }
    expect(renderer.root.findAllByProps({testID: 'stream-artwork'})).toHaveLength(0);
    expect(renderedText(renderer.toJSON())).toContain('Loading stream...');
  } finally {
    season.mockRestore();
    backdrops.mockRestore();
  }
});

test('portrait loading exposes only collapse, then the resumed timeline and all controls fade together after a seek', async () => {
  const movie = {name: 'Echo.2026.mkv', mimeType: 'video/x-matroska', id: 'echo'};
  const row = watchRecord(movie, '/0:/', 'https://library', {}, 135, 600, 1)!;
  await AsyncStorage.setItem('gdstream.userData.test-user.watchHistory', JSON.stringify([row]));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [movie]}}));
  await mount();
  await pressControl('cw_play_0');
  const hud = () => renderer.root.findByProps({testID: 'player-hud'});
  const video = renderer.root.findByType('Video' as any);
  const advance = (time: number) => Renderer.act(async () => { jest.advanceTimersByTime(time); });
  const controls = () => hud().findAll(n => !!n.props.focusId).map(n => n.props.focusId);
  await Renderer.act(async () => video.props.onBuffer({isBuffering: false}));
  await advance(3300);
  expect(controls()).toEqual(['player_back']);
  expect(hud().findAllByProps({testID: 'player-seekbar'})).toHaveLength(0);
  expect(renderedText(hud())).not.toContain('00:00');
  for (const accessibilityLabel of ['Forward 10 seconds', 'Rewind 10 seconds'])
    expect(hud().findAllByProps({accessibilityLabel})).toHaveLength(0);
  await firstFrame();
  expect(hud().findAllByProps({testID: 'player-seekbar'})).toHaveLength(0);
  expect(video.props.source.startPosition).toBe(135000);
  await Renderer.act(async () => {
    video.props.onLoad({duration: 600, currentTime: 0});
    video.props.onProgress({currentTime: 0});
  });
  await advance(300);
  expect(renderer.root.findByProps({testID: 'stream-loading-cover'})).toBeTruthy();
  expect(hud().findAllByProps({testID: 'player-seekbar'})).toHaveLength(0);
  await Renderer.act(async () => video.props.onProgress({currentTime: 135}));
  expect(renderedText(hud())).toContain('02:15');
  expect(renderedText(hud()).replace(/\s/g, '')).toContain('-07:45');
  const visible = () => {
    expect(controls()).toEqual(['player_back', 'player_settings', 'player_fullscreen', 'player_play_btn']);
    expect(hud().findByProps({testID: 'player-seekbar'})).toBeTruthy();
    expect(hud().findByProps({accessibilityLabel: 'Rewind 10 seconds'})).toBeTruthy();
    expect(hud().findByProps({accessibilityLabel: 'Forward 10 seconds'})).toBeTruthy();
  };
  await advance(2300);
  visible();
  await Renderer.act(async () => hud().findByProps({accessibilityLabel: 'Forward 10 seconds'}).props.onPress());
  await advance(300);
  await advance(2700);
  visible();
  await advance(110);
  expect(hud().props.pointerEvents).toBe('none');
  await advance(250);
  expect(renderer.root.findAllByProps({testID: 'player-hud'})).toHaveLength(0);
  expect(renderer.root.findByType('Video' as any)).toBe(video);
}, 20000);

test('movie stream cover prefers neutral artwork, retries a landscape, and stays black if both fail', async () => {
  const {titleArtwork} = require('../src/components/tmdbArtwork');
  const cached = jest.spyOn(titleArtwork, 'snapshot').mockReturnValue({
    neutralBackdropUrl: '/clean.jpg', heroBackdropUrl: '/english.jpg', heroBackdropIsTextless: false,
    posterUrl: '/portrait.jpg', detailBackdrops: ['/portrait.jpg'], logoUrl: null,
  });
  try {
    NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
      {name: 'Orbit.2025.mkv', id: 'orbit', mimeType: 'video/x-matroska'},
    ]}}));
    await mount();
    await pressControl('card_0');
    await pressControl('detail_play_btn');
    const video = renderer.root.findByType('Video' as any);
    const get = (testID: string) => renderer.root.findByProps({testID});
    expect(get('stream-artwork').props).toMatchObject({resizeMode: 'cover', source: {uri: TMDB_IMAGES + '/w780/clean.jpg'}});
    expect(StyleSheet.flatten(get('stream-artwork-scrim').props.style).backgroundColor).toBe('rgba(0,0,0,0.48)');
    expect(renderer.root.findAllByProps({focusId: 'player_fullscreen'})).toHaveLength(0);
    await Renderer.act(async () => video.props.onLoad({duration: 600}));
    expect(get('stream-artwork').props.source.uri).toContain('/clean.jpg');
    await Renderer.act(async () => get('stream-artwork').props.onError());
    expect(get('stream-artwork').props.source.uri).toContain('/english.jpg');
    await Renderer.act(async () => get('stream-artwork').props.onError());
    expect(renderer.root.findAllByProps({testID: 'stream-artwork'})).toHaveLength(0);
    expect(StyleSheet.flatten(get('stream-loading-cover').props.style).backgroundColor).toBe('#000');
    const timing = jest.spyOn(Animated, 'timing');
    try {
      await Renderer.act(async () => video.props.onReadyForDisplay());
      expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        toValue: 0, duration: 180, useNativeDriver: true,
      }));
      await Renderer.act(async () => { jest.advanceTimersByTime(250); });
    } finally { timing.mockRestore(); }
    expect(renderer.root.findAllByProps({testID: 'stream-loading-cover'})).toHaveLength(0);
  } finally { cached.mockRestore(); }
}, 20000);

test('live captions clear the measured Watch Next footer without restarting recognition', async () => {
  const manager = NativeModules.VideoPlayerManager;
  manager.supportsLiveCaptions = true;
  manager.captionModels.mockResolvedValueOnce([{code: 'en', name: 'English', iso3: 'eng', ready: true}]);
  const file = {name: 'Example.2009.mkv', id: 'movie', mimeType: 'video/x-matroska',
    metadata: {tmdbId: 321, title: 'Example', mediaType: 'movie', cast: [{name: 'Alice', character: 'Hagrid'}]}};
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [file]}}));
  try {
    await mount();
    await pressControl('card_0');
    await pressControl('detail_play_btn');
    const video = renderer.root.findByType('Video' as any);
    await Renderer.act(async () => video.props.onLoad({duration: 600, audioTracks: [{language: 'en', selected: true}]}));
    await firstFrame();
    await enterLandscape();
    await pressControl('player_settings');
    await pressLabel('AI Live Captions (Beta)');
    expect(manager.setLiveCaptions).not.toHaveBeenCalled();
    await pressLabel('Use English');
    await Renderer.act(async () => { jest.advanceTimersByTime(300); });
    const get = (testID: string) => renderer.root.findByProps({testID});
    const bottom = () => StyleSheet.flatten(get('live-captions').props.style).bottom;
    await Renderer.act(async () => get('hud-bottom').props.onLayout({nativeEvent: {layout: {height: 146}}}));
    expect(bottom()).toBeGreaterThan(146);
    expect(get('live-captions').props.pointerEvents).toBe('none');
    const collapsedBottom = bottom();
    await pressControl('player_watch');
    const trayTop = StyleSheet.flatten(get('watch-tray').props.style).top;
    expect(390 - bottom()).toBeLessThan(trayTop);
    expect(390 - bottom()).toBeGreaterThanOrEqual(20 * 2.6);
    expect(StyleSheet.flatten(get('subtitle-overlay').props.style).zIndex).toBeGreaterThan(0);
    await pressControl('watch_close');
    await Renderer.act(async () => { jest.advanceTimersByTime(1400); });
    expect(bottom()).toBe(collapsedBottom);
    await Renderer.act(async () => {
      const surface = get('player-gesture-surface');
      surface.props.onResponderGrant(displayTouch(430, 80));
      surface.props.onResponderRelease(displayTouch(430, 80, 0));
      jest.advanceTimersByTime(320);
    });
    await Renderer.act(async () => { jest.advanceTimersByTime(250); });
    expect(bottom()).toBe(52);
    expect(manager.setLiveCaptions).toHaveBeenCalledTimes(1);
    expect(manager.setLiveCaptions).toHaveBeenCalledWith('en', false, expect.any(String), 'Hagrid', 'Alice', 'Example');
  } finally { delete manager.supportsLiveCaptions; }
}, 20000);

test('external text stays above the Up Next strip and the expanded tray', async () => {
  const files = ['The.Greatest.S01E01.1080p.mkv', 'The.Greatest.S01E02.1080p.mkv', 'The.Greatest.S02E01.2160p.mkv']
    .map((name, i) => ({name, id: String(i), modifiedTime: i ? '2026-11-01' : '2026-12-01', size: '30000000', mimeType: 'video/x-matroska'}));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  NativeModules.SubtitleFileModule.pickSubtitleFile.mockResolvedValueOnce({
    name: 'English.srt', content: '1\n00:00:00,000 --> 00:00:10,000\nA letter?\n',
  });
  await mount();
  await pressControl('card_0');
  await pressControl('detail_play_btn');
  await firstFrame();
  await enterLandscape();
  const video = renderer.root.findByType('Video' as any);
  await Renderer.act(async () => video.props.onLoad({duration: 600}));
  await pressControl('player_settings');
  await pressLabel('Load External Subtitle (.srt / .vtt)');
  await Renderer.act(async () => { jest.advanceTimersByTime(350); });
  const get = (testID: string) => renderer.root.findByProps({testID});
  const bottom = () => StyleSheet.flatten(get('external-subtitles').props.style).bottom;
  await Renderer.act(async () => get('hud-bottom').props.onLayout({nativeEvent: {layout: {height: 146}}}));
  expect(bottom()).toBeGreaterThan(146);
  await pressControl('player_watch');
  expect(get('tray-card-list').props.data[0].badge).toBe('Up Next');
  expect(390 - bottom()).toBeLessThan(StyleSheet.flatten(get('watch-tray').props.style).top);
}, 20000);

test('landscape controls and scrim fill the root while a hidden HUD keeps the buffering video mounted', async () => {
  const file = {name: 'Example.2009.mkv', id: 'movie', mimeType: 'video/x-matroska'};
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [file]}}));
  await mount();
  await pressControl('card_0');
  await pressControl('detail_play_btn');
  await firstFrame();
  await enterLandscape();
  const video = renderer.root.findByType('Video' as any);
  await Renderer.act(async () => { video.props.onReadyForDisplay(); await video.props.onLoad({duration: 600}); });
  await Renderer.act(async () => { jest.advanceTimersByTime(220); video.props.onBuffer({isBuffering: true}); });
  expect(renderer.root.findAllByProps({testID: 'stream-loading-cover'})).toHaveLength(0);
  const source = video.props.source;
  const get = (testID: string) => renderer.root.findByProps({testID});
  const spinner = get('studio-spinner');
  const bufferingLayer = get('buffering-layer');
  const hud = get('player-hud');
  expect(hud.findAllByProps({testID: 'studio-spinner'})).toHaveLength(0);
  expect(renderedText(renderer.toJSON()).match(/Buffering\.\.\./g)).toHaveLength(1);
  for (const [width, height, left, right] of [[852, 393, 40, 0], [240, 135, 0, 0], [852, 369, 0, 40]]) {
    await Renderer.act(async () => {
      get('player-root').props.onLayout({nativeEvent: {layout: {width, height}}});
      jest.advanceTimersByTime(32);
      get('player-root').findByType(SafeAreaListener).props.onChange({insets: {top: 0, bottom: 0, left, right}});
    });
    const fill = {position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, width: '100%', height: '100%'};
    for (const id of ['player-root', 'player-hud', 'hud-controls', 'hud-scrim']) {
      expect(StyleSheet.flatten(get(id).props.style)).toMatchObject(fill);
    }
    expect(get('player-hud')).toBe(hud);
    expect(StyleSheet.flatten(get('hud-scrim').props.style).backgroundImage).toContain('linear-gradient');
    const edges = {paddingLeft: Math.max(left, 16) + (width > height ? 8 : 0), paddingRight: Math.max(right, 16) + (width > height ? 8 : 0)};
    for (const id of ['hud-header', 'hud-bottom']) expect(StyleSheet.flatten(get(id).props.style)).toMatchObject(edges);
    expect(StyleSheet.flatten(get('hud-header').findByProps({focusId: 'player_back'}).props.style)).toMatchObject({width: 44, height: 44});
  }
  const toggleHud = async () => {
    await Renderer.act(async () => {
      const surface = get('player-gesture-surface');
      surface.props.onResponderGrant(displayTouch(430, 80));
      surface.props.onResponderRelease(displayTouch(430, 80, 0));
      jest.advanceTimersByTime(320);
    });
    await Renderer.act(async () => { jest.advanceTimersByTime(250); });
  };
  await toggleHud();
  expect(renderer.root.findAllByProps({testID: 'player-hud'})).toHaveLength(0);
  expect(get('buffering-layer')).toBe(bufferingLayer);
  expect(get('studio-spinner')).toBe(spinner);
  expect(StyleSheet.flatten(bufferingLayer.props.style)).toMatchObject({
    backgroundColor: 'transparent', justifyContent: 'center', alignItems: 'center', top: 0, bottom: 0, left: 0, right: 0,
  });
  await toggleHud();
  expect(get('studio-spinner')).toBe(spinner);
  expect(get('player-hud')).toBeTruthy();
  await Renderer.act(async () => video.props.onBuffer({isBuffering: false}));
  expect(renderer.root.findAllByProps({testID: 'buffering-layer'})).toHaveLength(0);
  await pressControl('player_watch');
  expect(StyleSheet.flatten(get('watch-heading').props.style)).toMatchObject({paddingLeft: 24, paddingRight: 48});
  expect(get('player-hud').props.pointerEvents).toBe('none');
  await Renderer.act(async () => get('watch-backdrop').props.onPress());
  await Renderer.act(async () => { jest.advanceTimersByTime(1600); });
  expect(renderer.root.findAllByProps({testID: 'watch-tray'})).toHaveLength(0);
  expect(get('player-hud').props.pointerEvents).toBe('box-none');
  expect(renderer.root.findByType('Video' as any)).toBe(video);
  expect(video.props.source).toBe(source);
  expect(video.props.shutterColor).toBe('transparent');
}, 20000);

test('inspecting a BD50 ISO preserves its direct MKV sibling and switching starts the chosen file', async () => {
  const disc = '2012.2009.1080p.BD50.MULTI.DTS-HDMA+DD.5.1-BCUDISQ.iso';
  const direct = '2012.2009.1080p.JIO.WEB-DL.MULTI.DDP5.1.H.264-STR.mkv';
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {id: 'web', name: direct}, {id: 'disc', name: disc, size: '50000000000'}]}}));
  NativeModules.SecurityVault.listZipMediaEntries.mockResolvedValueOnce(JSON.stringify([{name: 'feature.m2ts',
    isZipEntry: true, link: 'http://127.0.0.1:8080/zip/disc/feature.m2ts', durationSec: 9000}]));
  await mount();
  await pressControl('card_0');
  await pressControl('detail_quality_btn');
  const option = (i: number) => renderer.root.findByProps({focusId: 'detail_ver_' + i});
  expect(option(0).props.accessibilityLabel).toContain('Blu-ray');
  expect(option(0).props.accessibilityState.checked).toBe(true);
  await pressControl('detail_ver_1');
  await Renderer.act(async () => { jest.advanceTimersByTime(1200); });
  expect(renderer.root.findByProps({focusId: 'detail_quality_btn'}).props.accessibilityLabel).toContain('WEB-DL');
  await pressControl('detail_play_btn');
  expect(renderer.root.findByType('Video' as any).props.source.uri).toContain(direct);
}, 20000);
test('seven Marco versions share one quality card and choosing 1080p updates Details and MediaInfo', async () => {
  const versions = ['Extended.Cut.2160p.REMUX.Multi.HEVC', '2160p.BluRay.DV', '4K.WEB-DL.HDR', '2160p.WEBRip', '4K.WEB-DL',
    '1080p.WEB-DL.AVC', '1080p.WEBRip'].map((edition, i) => ({name: 'Marco.2024.' + edition + '.mkv',
      id: 'ver-' + i, mimeType: 'video/x-matroska', size: '14645838479'}));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [{...versions[0], _versions: versions}]}}));
  await mount();
  await pressControl('card_0');
  const trigger = () => renderer.root.findByProps({focusId: 'detail_quality_btn'});
  const sheet = () => renderer.root.findByType(ChoiceModal);
  const option = (i: number) => sheet().findByProps({focusId: 'detail_ver_' + i});
  expect(renderedText(renderer.toJSON())).toContain('QUALITY • 4K, 1080p');
  expect(trigger().findAllByType(Text).map(t => t.props.children)).toEqual([
    'REMUX', '4K', '13.64 GB • HEVC (H.265) • Multi Audio • Extended cut', '+6 more',
  ]);
  expect(trigger().findAllByType(Text)[2].props).toMatchObject({numberOfLines: 1, ellipsizeMode: 'tail'});
  expect(renderer.root.findAllByProps({accessibilityRole: 'radio'})).toHaveLength(0);
  expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBeDefined();

  await pressControl('detail_quality_btn');
  expect(sheet().props.sheet).toBe(true);
  expect(sheet().findAllByType(Text).map(n => n.props.children)).toEqual(expect.arrayContaining(['Select Quality', '7 versions']));
  const choices = versions.map((_, i) => option(i));
  expect(choices.map(row => row.props.accessibilityState.checked)).toEqual([true, false, false, false, false, false, false]);
  expect(option(0).props.accessibilityLabel).toBe('REMUX, 4K, 13.64 GB • HEVC (H.265) • Multi Audio • Extended cut');
  const hd = choices.find(row => row.props.accessibilityLabel.startsWith('WEB-DL, 1080p'))!;
  await Renderer.act(async () => hd.props.onPress());
  expect(trigger().props.accessibilityLabel).toContain('WEB-DL, 1080p');
  await Renderer.act(async () => { jest.advanceTimersByTime(1200); });
  expect(renderer.root.findAllByType(ChoiceModal)).toHaveLength(0);
  const detailScroll = renderer.root.findAllByType(Animated.ScrollView).find(view => view.findAllByProps({focusId: 'detail_play_btn'}).length)!;
  expect(detailScroll.findAllByType(MicroPill).map(badge => badge.props.label)).toContain('1080p');
  expect(renderer.root.findByProps({focusId: 'detail_specs_btn'}).findAllByType(Text)[0].props.children).toContain('1080p');
  await pressControl('detail_quality_btn');
  expect(option(choices.indexOf(hd)).props.accessibilityState.checked).toBe(true);
  expect(option(0).props.accessibilityState.checked).toBe(false);
  await pressControl('quality_close');
  await Renderer.act(async () => { jest.advanceTimersByTime(1200); });
  await pressControl('detail_specs_btn');
  expect(renderer.root.findByType(MediaSpecsCard).props.filename).toBe(versions[5].name);
}, 20000);

test('backdrop, close and Android Back dismiss the quality sheet and keep the same edition', async () => {
  const versions = ['720p', '1080p', '2160p'].map(res => ({name: 'Film.2024.' + res + '.WEB-DL.mkv', id: res,
    mimeType: 'video/x-matroska'}));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: versions}}));
  await mount();
  await pressControl('card_0');
  const trigger = () => renderer.root.findByProps({focusId: 'detail_quality_btn'});
  const original = trigger().props.accessibilityLabel;
  expect(renderedText(renderer.toJSON())).toContain('QUALITY • 4K, 1080p, 720p');
  for (const dismiss of ['backdrop', 'close', 'back']) {
    await pressControl('detail_quality_btn');
    const sheet = renderer.root.findByType(ChoiceModal);
    await Renderer.act(async () => {
      if (dismiss === 'back') sheet.findByType(Modal).props.onRequestClose!({} as any);
      else if (dismiss === 'close') sheet.findByProps({focusId: 'quality_close'}).props.onPress();
      else sheet.findByProps({testID: 'choice-backdrop'}).props.onPress();
    });
    await Renderer.act(async () => { jest.advanceTimersByTime(1200); });
    expect(renderer.root.findAllByType(ChoiceModal)).toHaveLength(0);
    expect(trigger().props.accessibilityLabel).toBe(original);
    expect(trigger().props.accessibilityState.expanded).toBe(false);
  }
}, 20000);

// Drive the actual host responder props so RN computes dy, velocity and the grant-time reset.
function sheetTouch() {
  let y = 100, time = 1;
  return (delta = 0, elapsed = 30) => {
    const previousPageY = y;
    y += delta;
    time += elapsed;
    return {nativeEvent: {touches: [{pageX: 20, pageY: y}]}, touchHistory: {
      numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: time,
      touchBank: [{touchActive: true, currentTimeStamp: time, previousPageY, currentPageY: y,
        previousPageX: 20, currentPageX: 20}],
    }};
  };
}

// Follow native host ancestry from the touched text. Once a responder owns DOWN,
// RN negotiates a transfer on MOVE only among its ancestors.
test.each([
  ['MEDIAINFO TECHNICAL SPECS', 'sheet-drag-header'],
  ['RESOLUTION & CODEC', 'sheet-drag-body'],
])('Details → Full Specs lets a slow pull starting on %s move and dismiss the sheet', async (label, zone) => {
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [{
    id: 'direct', name: 'Feature.2025.1080p.mkv', mimeType: 'video/x-matroska',
    mediaInfo: {resolution: '1080p', videoCodec: 'AVC', audioTracks: [], subtitleTracks: [], languages: []},
  }]}}));
  await mount();
  await pressControl('card_0');
  await pressLabel('Full Specs');
  const sheet = renderer.root.findByProps({testID: 'swipe-sheet'});
  await Renderer.act(async () => sheet.props.onLayout({nativeEvent: {layout: {height: 500}}}));
  await Renderer.act(async () => { jest.advanceTimersByTime(1200); });
  const list = sheet.findByType(ScrollView);
  list.props.onScroll!({nativeEvent: {contentOffset: {y: 0}}} as any);
  const target = sheet.findByProps({testID: zone}).find(n => typeof n.type === 'string' && n.children.includes(label));
  const path: Renderer.ReactTestInstance[] = [];
  for (let host: Renderer.ReactTestInstance | null = target; host && host.type !== Modal; host = host.parent) {
    if (typeof host.type === 'string') path.push(host);
  }
  const touch = sheetTouch();
  const down = touch();
  const owner = path.slice().reverse().find(n => n.props.onStartShouldSetResponderCapture?.(down))
    ?? path.find(n => n.props.onStartShouldSetResponder?.(down));
  // Without a local owner RCTModalHostView claims DOWN and the sheet never sees a MOVE.
  if (!owner) throw new Error('The modal claimed the initial touch on ' + label);
  owner.props.onResponderGrant?.(down);
  const grab = touch(14, 100);
  const ancestor = path.slice(path.indexOf(owner) + 1).reverse()
    .find(n => n.props.onMoveShouldSetResponderCapture?.(grab));
  const pan = ancestor ?? owner;
  expect(pan.props.testID).toBe(zone);
  if (ancestor) ancestor.props.onResponderGrant(grab);
  else pan.props.onResponderMove(grab);
  const translateY = StyleSheet.flatten(sheet.props.style).transform[0].translateY;
  expect(translateY.__getValue()).toBe(14);
  const drag = touch(120, 600);
  pan.props.onResponderMove(drag);
  expect(translateY.__getValue()).toBe(134);
  await Renderer.act(async () => pan.props.onResponderRelease(drag));
  expect(renderer.root.findByType(ChoiceModal).props.control.closing).toBe(true);
  await Renderer.act(async () => { jest.advanceTimersByTime(300); });
  expect(renderer.root.findAllByType(MediaSpecsCard)).toHaveLength(0);
  expect(renderer.root.findByProps({focusId: 'detail_specs_btn'})).toBeTruthy();
}, 20000);

test.each([
  ['detail_specs_btn', 'specs_close', 'MEDIAINFO'],
  ['detail_quality_btn', 'quality_close', 'Select Quality'],
])('%s tracks header and body drags directly, returns short pulls and glides off on release', async (trigger, close, title) => {
  const versions = Array.from({length: 7}, (_, i) => ({id: String(i), name: 'Marco.2024.2160p.WEB-DL.Edition' + i + '.mkv', mimeType: 'video/x-matroska'}));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [{...versions[0], _versions: versions}]}}));
  const commits = jest.fn();
  await mount(commits);
  await pressControl('card_0');
  const selection = () => renderer.root.findByProps({focusId: 'detail_quality_btn'}).props.accessibilityLabel;
  const original = selection();
  const timing = jest.spyOn(Animated, 'timing');
  const spring = jest.spyOn(Animated, 'spring');
  const get = (testID: string) => renderer.root.findByProps({testID});
  try {
    for (const [source, flick] of [['header', false], ['body', false], ['header', true], ['body', true]] as const) {
      NativeModules.OnyxHaptics.tick.mockClear();
      await pressControl(trigger);
      expect(NativeModules.OnyxHaptics.tick).toHaveBeenCalledTimes(1);
      const height = source === 'header' ? 580 : 400;
      const sheet = get('swipe-sheet');
      if (trigger === 'detail_quality_btn') expect(sheet.findByType(GlassSurface)).toBeTruthy();
      expect(StyleSheet.flatten(sheet.props.style)).toMatchObject({borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.14)'});
      const translateY = StyleSheet.flatten(sheet.props.style).transform[0].translateY as Animated.Value;
      await Renderer.act(async () => sheet.props.onLayout({nativeEvent: {layout: {height}}}));
      if (trigger === 'detail_specs_btn') {
        expect(timing).toHaveBeenCalledWith(translateY, expect.objectContaining({duration: 210, useNativeDriver: true}));
      }
      if (source === 'header' && !flick) {
        // Android returns the native entrance position asynchronously, possibly after the first MOVE.
        const header = get('sheet-drag-header').props;
        const touch = sheetTouch(), start = touch();
        const stop = translateY.stopAnimation.bind(translateY);
        let reportPosition!: (value: number) => void;
        jest.spyOn(translateY, 'stopAnimation').mockImplementationOnce(callback => { stop(); reportPosition = callback!; });
        const moved = jest.spyOn(translateY, 'setValue');
        header.onStartShouldSetResponderCapture(start);
        expect(header.onStartShouldSetResponder(start)).toBe(true);
        header.onResponderGrant(start);
        header.onResponderMove(touch(12));
        reportPosition(170);
        expect(moved).toHaveBeenLastCalledWith(182);
        header.onResponderTerminate(touch());
        expect(spring).toHaveBeenLastCalledWith(translateY, expect.objectContaining({toValue: 0, useNativeDriver: true}));
        moved.mockRestore();
      }
      await Renderer.act(async () => { jest.advanceTimersByTime(1200); });
      const header = get('sheet-drag-header'), body = get('sheet-drag-body');
      expect(header.findByProps({focusId: close})).toBeTruthy();
      expect(header.findAllByType(Text).some(t => String(t.props.children).includes(title))).toBe(true);
      expect(StyleSheet.flatten(header.props.style).minHeight).toBeGreaterThanOrEqual(56);
      const list = sheet.findByType(ScrollView);
      const nativeScroll = {setNativeProps: jest.fn()};
      list.instance.getNativeScrollRef.mockReturnValue(nativeScroll);
      expect(list.findByProps({testID: 'sheet-drag-body'})).toBe(body);
      expect(list.findAllByProps({testID: 'sheet-drag-header'})).toHaveLength(0);
      list.props.onScroll!({nativeEvent: {contentOffset: {y: 50}}} as any);
      let touch = sheetTouch();
      body.props.onStartShouldSetResponderCapture(touch());
      expect(body.props.onMoveShouldSetResponderCapture(touch(35))).toBe(false);
      expect(nativeScroll.setNativeProps).not.toHaveBeenCalled();
      list.props.onScroll!({nativeEvent: {contentOffset: {y: 0}}} as any);
      expect(body.props.onMoveShouldSetResponderCapture(touch(16))).toBe(false); // 50dp consumed by the list.
      touch = sheetTouch();
      body.props.onStartShouldSetResponderCapture(touch());
      expect(nativeScroll.setNativeProps).toHaveBeenLastCalledWith({scrollEnabled: false});
      expect(body.props.onMoveShouldSetResponderCapture(touch(-18))).toBe(false);
      expect(nativeScroll.setNativeProps).toHaveBeenLastCalledWith({scrollEnabled: true});

      const responder = (source === 'header' ? header : body).props;
      const grab = () => {
        touch = sheetTouch();
        const start = touch();
        responder.onStartShouldSetResponderCapture(start);
        const ownsTap = responder.onStartShouldSetResponder(start);
        expect(ownsTap).toBe(source === 'header');
        const capture = ownsTap ? start : touch(10);
        if (!ownsTap) expect(responder.onMoveShouldSetResponderCapture(capture)).toBe(true);
        responder.onResponderGrant(capture);
        expect(responder.onResponderTerminationRequest()).toBe(false);
        return ownsTap ? 0 : 10;
      };
      const captured = grab();
      responder.onResponderMove(touch(6));
      const baseline = commits.mock.calls.length;
      const moves = jest.spyOn(translateY, 'setValue');
      const startSprings = spring.mock.calls.length, startTimings = timing.mock.calls.length;
      await Renderer.act(async () => {
        for (let i = 1; i <= 8; i++) {
          responder.onResponderMove(touch(2));
          expect(moves).toHaveBeenLastCalledWith(captured + 6 + i * 2);
        }
      });
      expect(baseline).toBeGreaterThan(0);
      expect(commits).toHaveBeenCalledTimes(baseline);
      expect(spring).toHaveBeenCalledTimes(startSprings);
      expect(timing).toHaveBeenCalledTimes(startTimings);
      responder.onResponderRelease(touch());
      expect(spring).toHaveBeenLastCalledWith(translateY, expect.objectContaining({toValue: 0, overshootClamping: true, useNativeDriver: true}));
      await Renderer.act(async () => { jest.advanceTimersByTime(1000); });
      expect(renderer.root.findByType(ChoiceModal).props.control.closing).toBe(false);

      const startY = grab();
      const threshold = flick ? 25 : Math.min(110, height * 0.24);
      responder.onResponderMove(touch(6, flick ? 6 : 40));
      const lastMove = touch(threshold - startY - 6, flick ? 9 : 500);
      await Renderer.act(async () => {
        responder.onResponderMove(lastMove);
        expect(moves).toHaveBeenLastCalledWith(threshold);
        responder.onResponderRelease(lastMove);
      });
      expect(NativeModules.OnyxHaptics.tick).toHaveBeenCalledTimes(2);
      expect(timing).toHaveBeenCalledWith(translateY, expect.objectContaining({toValue: height + 40, duration: 200, useNativeDriver: true}));
      expect(renderer.root.findByType(ChoiceModal).props.control.closing).toBe(true);
      await Renderer.act(async () => { jest.advanceTimersByTime(300); });
      expect(renderer.root.findAllByType(ChoiceModal)).toHaveLength(0);
      expect(selection()).toBe(original);
      moves.mockRestore();
    }
  } finally { timing.mockRestore(); spring.mockRestore(); }
}, 40000);

test('single-version Details goes straight to the action row', async () => {
  const file = {id: 'solo', name: 'Solo.2024.1080p.WEB-DL.mkv', mimeType: 'video/x-matroska'};
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [file]}}));
  await mount();
  await pressControl('card_0');
  expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBeDefined();
  expect(renderer.root.findAllByProps({focusId: 'detail_quality_btn'})).toHaveLength(0);
  expect(renderedText(renderer.toJSON())).not.toContain('+0 more');
});

test.each([false, true])('studio player routes movie and series actions (series=%s)', async series => {
  const files = (series ? ['The.Greatest.S01E01.1080p.mkv', 'The.Greatest.S01E02.1080p.mkv', 'The.Greatest.S02E01.The.Way.Things.Are.Now.2160p.mkv'] : ['Osthe.2011.480i.mkv', 'Another.Movie.2020.1080p.mkv'])
    .map((name, i) => ({name, id: String(i), modifiedTime: i ? '2026-11-01' : '2026-12-01', size: '30000000', mimeType: 'video/x-matroska'}));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  await mount();
  const press = (id: string) => Renderer.act(async () => renderer.root.findByProps({focusId: id}).props.onPress());
  const has = (id: string) => renderer.root.findAllByProps({focusId: id}).length > 0;
  await press('card_0');
  await press('detail_play_btn');
  await firstFrame();
  await enterLandscape();
  const video = renderer.root.findByType('Video' as any);
  expect(renderer.root.findAllByType('OnyxStudioArc' as any)).toHaveLength(1);
  await Renderer.act(async () => { video.props.onReadyForDisplay(); await video.props.onLoad({duration: 600, audioTracks: [{language: 'ta', type: 'audio/eac3', channelCount: 6, bitrate: 192000}],
    textTracks: [{language: 'en', type: 'application/x-subrip'}]}); video.props.onBuffer({isBuffering: false}); });
  expect(renderer.root.findAllByType('OnyxStudioArc' as any)).toHaveLength(0);
  await Renderer.act(async () => video.props.onBuffer({isBuffering: true}));
  expect(renderer.root.findAllByType('OnyxStudioArc' as any)).toHaveLength(1);
  expect(renderedText(renderer.toJSON())).toContain('Buffering...');
  await Renderer.act(async () => video.props.onBuffer({isBuffering: false}));
  expect(has('player_menu_episodes')).toBe(series);
  expect(has('player_next')).toBe(series);
  expect(renderer.root.findByProps({testID: 'tray-peek'})).toBeTruthy();
  const rail = renderer.root.findByProps({testID: 'tray-card-list'});
  await press('player_watch');
  expect(renderer.root.findByProps({testID: 'tray-card-list'})).toBe(rail);
  expect(renderer.root.findByProps({focusId: 'tray_tab_watch'}).props.accessibilityState.selected).toBe(true);
  expect(has('tray_tab_episodes')).toBe(series);
  if (series) {
    expect(renderedText(renderer.toJSON())).toContain('Up Next');
    expect(rail.props.data[0]).toMatchObject({key: 'up-next', quality: '1080p'});
  } else {
    expect(rail.props.data).toHaveLength(1);
    expect(renderer.root.findByProps({focusId: 'watch_card_0'}).findByProps({testID: 'tray-thumbnail'})).toBeTruthy();
  }
  await press('watch_close');
  await Renderer.act(async () => { jest.advanceTimersByTime(1400); });
  await press('player_settings');
  expect(require('react-native').StyleSheet.flatten(renderer.root.findByProps({testID: 'settings-tab-indicator'}).props.style)).toMatchObject({height: 2, backgroundColor: '#FFFFFF'});
  const columns = renderer.root.findByProps({testID: 'studio-settings'}).findAllByType(ScrollView);
  expect(columns).toHaveLength(2);
  expect(renderedText(columns[0])).toContain('Tamil • DD+ 5.1 • 192k');
  expect(renderedText(columns[1])).toContain('English • SRT');
  await press('studio_tab_sound');
  const boost = renderer.root.findByProps({accessibilityLabel: 'Increase Sound Boost'});
  await Renderer.act(async () => boost.props.onPress());
  expect(NativeModules.VideoPlayerManager.setSystemVolume).toHaveBeenCalledWith(1.2);
  await press('player_panel_close');
  await Renderer.act(async () => { jest.advanceTimersByTime(220); });
  expect(has('player_menu_speed')).toBe(false);
  expect(has('player_menu_tracks')).toBe(false);
  expect(has('player_watch')).toBe(true);
  await press('player_settings');
  await press('studio_tab_speed');
  await pressLabel('1.25x');
  await Renderer.act(async () => { jest.advanceTimersByTime(220); });
  expect(video.props.rate).toBe(1.25);
  if (series) {
    await press('player_menu_episodes');
    expect(renderer.root.findByProps({testID: 'watch-tray'})).toBeTruthy();
    expect(renderer.root.findByProps({focusId: 'tray_tab_episodes'}).props.accessibilityState.selected).toBe(true);
    expect(renderedText(renderer.toJSON())).toContain('Now Playing');
    await press('episode_card_0');
    await Renderer.act(async () => { jest.advanceTimersByTime(1400); });
    expect(renderer.root.findByType('Video' as any)).toBe(video);
    await Renderer.act(async () => renderer.root.findByProps({testID: 'tray-peek-button'}).props.onPress());
    expect(renderer.root.findByProps({focusId: 'tray_tab_episodes'}).props.accessibilityState.selected).toBe(true);
    await press('tray_season_2');
    const premiere = renderer.root.findByProps({focusId: 'episode_card_0'});
    expect(premiere.props.accessibilityLabel).toContain('The Way Things Are Now, S2 E01, 4K');
    expect(premiere.props.accessibilityLabel).not.toContain('Now Playing');
    await press('episode_card_0');
    expect(renderer.root.findByType('Video' as any).props.source.uri).toContain('S02E01');
  }
}, 20000);

test('a single-episode library can browse its season from the Watch Next peek', async () => {
  const file = {id: 'finale', name: 'Horizon.S02E10.Finale.mkv', mimeType: 'video/x-matroska'};
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [file]}}));
  await mount();
  await pressControl('card_0');
  await pressControl('detail_play_btn');
  await firstFrame();
  await enterLandscape();
  await pressControl('player_watch');
  expect(renderer.root.findByProps({focusId: 'watch_card_0'}).props.accessibilityLabel).toBe('Browse episodes');
  await pressControl('watch_card_0');
  expect(renderer.root.findByProps({focusId: 'tray_season_2'}).props.accessibilityState.selected).toBe(true);
  expect(renderer.root.findByProps({focusId: 'episode_card_0'}).props.accessibilityLabel).toContain('Now Playing');
}, 20000);

function episodeTmdb(showTitle: string, id: number, beforeSeason?: (season: number) => Promise<void>) {
  const api = jest.spyOn(require('../catalogRequests'), 'catalogJson').mockImplementation(async (...args: unknown[]) => {
    const url = String(args[0]);
    if (url.includes('/images?include_image_language=en,null')) return {id, backdrops: [
      {iso_639_1: 'en', aspect_ratio: 1.78, file_path: '/series-title.jpg', vote_average: 7.3},
      {iso_639_1: null, aspect_ratio: 1.78, file_path: '/neutral.jpg', vote_average: 8.1},
    ]};
    if (url.includes('/search/tv')) return {results: [{id, name: showTitle, poster_path: '/generic.jpg', backdrop_path: '/back.jpg',
      vote_average: 7.9, first_air_date: '2026-01-01', overview: 'An expedition returns to the summit.'}]};
    const season = url.match(/\/season\/(\d+)(?:\?|$)/);
    if (!season) return {id, name: showTitle, poster_path: '/generic.jpg'};
    const n = Number(season[1]);
    await beforeSeason?.(n);
    return {season_number: n, episodes: [{episode_number: 1, name: 'Chapter ' + n, still_path: '/season-' + n + '.jpg',
      runtime: 43 + n, vote_average: 8.5, overview: 'The story of season ' + n, air_date: '2025-03-04'}]};
  });
  return api;
}

test.each(['direct', 'zip'])('Continue Watching hydrates the playing season first and all episode cards on a cold %s launch', async kind => {
  const vault = NativeModules.SecurityVault;
  const original = vault.securePostDirectory.getMockImplementation();
  const show = kind === 'zip' ? 'Harbor' : 'Coast';
  const seasons = [1, 2, 3, 4];
  const filename = 'E01.mkv';
  const archive = 'Downloads.zip';
  const filePath = kind === 'zip' ? '/0:/' + archive : '/0:/TV/Season%203/' + filename;
  const entryPath = (n: number) => 'Season ' + n + '/' + filename;
  const row = {mediaKey: JSON.stringify([filePath, kind === 'zip' ? entryPath(3) : '']), title: show, isSeries: true,
    fileName: filename, filePath, mediaType: kind, archiveEntryPath: kind === 'zip' ? entryPath(3) : '',
    audioPref: {language: 'Tamil', updatedAt: 8}, subtitlePref: {subtitleDisabled: true, updatedAt: 9},
    sourceSize: 10000, positionMs: 12000, durationMs: 110000, progressPct: 11, updatedAt: 10};
  await AsyncStorage.setItem('gdstream.userData.test-user.watchHistory', JSON.stringify([row]));
  vault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  const folder = (name: string) => ({name, mimeType: 'application/vnd.google-apps.folder'});
  vault.securePostDirectory.mockImplementation(async (path: string) => JSON.stringify({data: {files:
    path === '/0:/' ? [{name: 'Movie.2023.mkv'}] : path === '/0:/TV/' ? seasons.map(n => folder('Season ' + n)) :
      [{name: filename, mimeType: 'video/x-matroska'}, {name: 'E01.en.srt'}]}}));
  const previousArchive = vault.listZipMediaEntries.getMockImplementation();
  if (kind === 'zip') vault.listZipMediaEntries.mockResolvedValue(JSON.stringify(seasons.map(n => ({
    name: filename, archiveEntryPath: entryPath(n), isZipEntry: true, link: 'http://127.0.0.1/zip/new/' + n,
  }))));
  const api = episodeTmdb(show, kind === 'zip' ? 411 : 412);
  try {
    await mount();
    await pressControl('cw_play_0');
    await Renderer.act(async () => renderer.root.findByType('Video' as any).props.onLoad({duration: 2700}));
    await firstFrame();
    await enterLandscape();
    const player = () => renderer.root.findByType('Video' as any);
    const oldDiscovery = player().props.onAudioTracks;
    await Renderer.act(async () => oldDiscovery([{index: 5, language: 'ta'}]));
    expect(player().props.selectedAudioTrack).toEqual({type: 'index', value: '5'});
    await pressControl('player_menu_episodes');
    expect(renderer.root.findByProps({focusId: 'tray_season_3'}).props.accessibilityState.selected).toBe(true);
    for (const n of seasons) {
      await pressControl('tray_season_' + n);
      const list = renderer.root.findByProps({testID: 'tray-card-list'});
      expect(list.props.data).toHaveLength(1);
      expect(list.props.data[0]).toMatchObject({title: 'Chapter ' + n, image: TMDB_IMAGES + '/w500/season-' + n + '.jpg',
        synopsis: 'The story of season ' + n, tags: ['S' + n + ' E01', '4 Mar 2025', (43 + n) + 'm']});
    }
    const calls = api.mock.calls.map(([url]) => String(url).match(/\/season\/(\d+)(?:\?|$)/)?.[1]).filter(Boolean);
    expect(calls).toEqual(['3', '1', '2', '4']);
    expect(api.mock.calls.some(([url]) => String(url).includes('/episode/'))).toBe(false);
    await pressControl('episode_card_0');
    await Renderer.act(async () => oldDiscovery([{index: 15, language: 'ta'}]));
    expect(player().props.selectedAudioTrack).toBeUndefined();
    await Renderer.act(async () => player().props.onAudioTracks([{index: 3, language: 'ta'}]));
    expect(player().props.selectedAudioTrack).toEqual({type: 'index', value: '3'});
    expect(player().props.selectedTextTrack).toEqual({type: 'disabled'});
    await firstFrame();
    await pressControl('player_menu_episodes');
    expect(renderer.root.findByProps({focusId: 'tray_season_4'}).props.accessibilityState.selected).toBe(true);
    expect(renderer.root.findByProps({testID: 'tray-card-list'}).props.data[0].title).toBe('Chapter 4');
  } finally { api.mockRestore(); vault.securePostDirectory.mockImplementation(original); vault.listZipMediaEntries.mockImplementation(previousArchive); }
}, 20000);

test.each(['movie', 'episode'])('uncached series hydrates on first visit during floating %s progress', async kind => {
  const vault = NativeModules.SecurityVault;
  const original = vault.securePostDirectory.getMockImplementation();
  const show = kind === 'movie' ? 'Brookside' : 'Overland';
  const files = [
    {id: 'playing', name: kind === 'movie' ? 'Journey.2025.mkv' : 'Journey.S02E04.mkv', mimeType: 'video/x-matroska'},
    {id: 'browse', name: show, mimeType: 'application/vnd.google-apps.folder'},
  ];
  vault.securePostDirectory.mockImplementation(async (path: string) => JSON.stringify({data: {files: path === '/0:/' ?
    files : [{name: show + '.S01E01.Pilot.mkv', mimeType: 'video/x-matroska'}]}}));
  const card = (id: string) => 'card_' + renderer.root.findAllByType(FlatList)[0].props.data.findIndex((f: any) => f.id === id);
  let api: ReturnType<typeof episodeTmdb> | undefined;
  try {
    const commits = jest.fn();
    await mount(commits);
    await pressControl(card('playing'));
    await pressControl('detail_play_btn');
    const video = renderer.root.findByType('Video' as any);
    await Renderer.act(async () => video.props.onLoad({duration: 900, audioTracks: []}));
    await firstFrame();
    await pressControl('player_back');
    await settleDock();
    const mini = renderer.root.findByProps({testID: 'miniplayer'});
    const surface = video.props;
    const source = video.props.source;
    let finish!: () => void;
    const response = new Promise<void>(done => { finish = done; });
    api = episodeTmdb(show, kind === 'movie' ? 85401 : 85402, () => response);
    const timing = require('react-native-reanimated').withTiming;
    timing.mockClear();
    await pressControl(card('browse'));
    expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 140}));
    expect(StyleSheet.flatten(renderer.root.findByProps({testID: 'catalog-depth'}).props.style))
      .toMatchObject({opacity: .72, transform: [{scale: .97}]});
    await navigationFrame();
    const page = renderer.root.findByProps({testID: 'series-detail'});
    const requests = () => api!.mock.calls.filter(([url]) => String(url).includes('/season/1'));
    expect(page.findByProps({testID: 'episode-skeleton'})).toBeTruthy();
    expect(requests()).toHaveLength(1);
    const list = page.findByType(FlatList);
    const pending = list.props.extraData;
    commits.mockClear();
    for (const currentTime of [2, 3, 4, 5, 6]) {
      await Renderer.act(async () => video.props.onProgress({currentTime, seekableDuration: 900}));
    }
    expect(commits).not.toHaveBeenCalled();
    expect(list.props.extraData).toBe(pending);
    if (kind === 'episode') {
      await Renderer.act(async () => { jest.advanceTimersByTime(5100); });
      expect(page.findAllByProps({testID: 'episode-skeleton'})).toHaveLength(0);
      expect(renderedText(page.findByProps({focusId: 'fcard_0'}))).toContain('Pilot');
    }
    await Renderer.act(async () => finish());
    expect(list.props.extraData).not.toBe(pending);
    expect(page.findAllByProps({testID: 'episode-skeleton'})).toHaveLength(0);
    const row = page.findByProps({testID: 'series-episode-card'});
    expect(renderedText(row)).toContain('Chapter 1');
    const still = row.find(n => n.props.testID === 'episode-still' && !!n.props.source?.uri);
    expect(still.props.source.uri).toContain('/season-1.jpg');
    await Renderer.act(async () => still.props.onError());
    expect(renderedText(row)).toContain('Chapter 1');
    expect(row.findAllByProps({testID: 'episode-still'})).toHaveLength(0);
    expect(page.findAllByProps({testID: 'episode-skeleton'})).toHaveLength(0);
    expect(requests()).toHaveLength(1);
    expect(StyleSheet.flatten(list.props.contentContainerStyle).paddingBottom).toBeGreaterThanOrEqual(
      dockClearance + Dimensions.get('window').width * 0.48 * 9 / 16 + 8);
    expect(renderer.root.findByProps({testID: 'miniplayer'})).toBe(mini);
    expect(video.props.source).toBe(source);
    expect(video.props === surface).toBe(true);
    await tapPoster('fcard_0');
    expect(renderer.root.findByProps({testID: 'detail-content'})).toBeTruthy();
    commits.mockClear();
    jest.setSystemTime(Date.now() + 13000);
    await Renderer.act(async () => video.props.onProgress({currentTime: 19, seekableDuration: 900}));
    expect(commits).not.toHaveBeenCalled();
    expect(video.props === surface).toBe(true);
  } finally {
    api?.mockRestore();
    vault.securePostDirectory.mockImplementation(original);
  }
}, 30000);

function measureMovieCard(card: Renderer.ReactTestInstance, x = 50, y = 80) {
  const slot = card.findAllByType(View).find(view => view.props.testID === 'catalog-artwork')!;
  const measured = jest.fn((cb: Function) => cb(x, y, 100, 150));
  slot.instance.measureInWindow.mockImplementationOnce(measured);
  return measured;
}

test('right-column movie stays locked through disc inspection and hands off on the landing frame', async () => {
  const files = ['John.Doe.2024.mkv', 'Maharaja.2024.iso'].map((name, i) => ({
    id: 'outer-' + i, name, size: '50000000000', mimeType: 'application/octet-stream',
    modifiedTime: '2025-01-0' + (5 - i) + 'T00:00:00Z',
    metadata: {title: name.split('.')[0], mediaType: 'movie', poster: '/right-' + i + '.jpg', ...cachedCredits},
  }));
  const vault = NativeModules.SecurityVault;
  vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  let inspect!: (rows: string) => void;
  vault.listZipMediaEntries.mockImplementationOnce(() => new Promise<string>(resolve => { inspect = resolve; }));
  const timing = require('react-native-reanimated').withTiming;
  const previous = timing.getMockImplementation();
  let land!: (finished: boolean) => void;
  try {
    await mount();
    const card = renderer.root.findByProps({focusId: 'card_1'});
    const measured = measureMovieCard(card, 220, 370);
    const get = (testID: string) => renderer.root.findByProps({testID});
    const style = (id: string) => StyleSheet.flatten(get(id).props.style);
    timing.mockImplementation((to: number, config: any, done?: Function) => {
      if (to !== 1 || config?.duration !== 240 || !done) return previous(to, config, done);
      land = done as typeof land;
      return .5;
    });
    // No image callback, layout event or tap coordinates are required for a recycled view.
    await Renderer.act(async () => card.props.onPress({nativeEvent: {pageX: 5, pageY: 10}}));
    expect(measured).toHaveBeenCalledTimes(1);
    const slot = get('poster-destination');
    const plane = get('poster-plane');
    expect(get('poster-flight').props.source.uri).toContain('/right-1.jpg');
    expect(plane.props.renderToHardwareTextureAndroid).toBe(true);
    expect(style('poster-plane')).toMatchObject({left: 0, top: 0, width: 100, height: 150});
    const animated = plane.props.style[1];
    expect(Object.keys(animated).sort()).toEqual(['borderRadius', 'opacity', 'transform']);
    expect(animated.transform).toEqual([{translateX: 116}, {translateY: expect.any(Number)}, {scaleX: .94}, {scaleY: .94}]);
    expect([style('poster-destination').opacity, animated.opacity]).toEqual([0, 1]);
    const play = renderer.root.findByProps({focusId: 'detail_play_btn'});
    expect(play.props.disabled).toBe(true);
    expect(inspect).toBeUndefined();
    await navigationFrame();
    await Renderer.act(async () => inspect(JSON.stringify([{id: 'different-inner-id', name: 'feature.m2ts',
      link: 'http://127.0.0.1/zip/id/feature.m2ts', durationSec: 7200}])));
    expect(play.props.disabled).toBeFalsy();
    expect(get('poster-destination') === slot).toBe(true);
    expect(get('poster-plane') === plane).toBe(true);
    await Renderer.act(async () => { jest.advanceTimersByTime(350); });
    expect([style('poster-destination').opacity, animated.opacity]).toEqual([0, 1]);
    await Renderer.act(async () => land(true));
    expect([style('poster-destination').opacity, animated.opacity]).toEqual([1, 0]);
    await navigationFrame();
    expect(renderer.root.findAllByProps({testID: 'poster-plane'})).toHaveLength(0);
  } finally { timing.mockImplementation(previous); }
}, 30000);

test('a recycled movie cell flies on 24 cold and scrolled taps even when native measurement fails', async () => {
  const files = Array.from('ABCDEFGHIJKLMNOPQRSTUVWX').map((id, i) => ({id, name: 'Film' + id + '.2025.mkv', mimeType: 'video/x-matroska',
    modifiedTime: '2025-01-' + String(28 - i).padStart(2, '0') + 'T00:00:00Z', metadata: {title: 'Film' + id, poster: '/film-' + id + '.jpg', mediaType: 'movie'}}));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  const timing = require('react-native-reanimated').withTiming;
  const previous = timing.getMockImplementation();
  let cell!: Renderer.ReactTestRenderer;
  try {
    await mount();
    const grid = renderer.root.findAllByType(FlashList).find(node => !node.props.horizontal)!;
    const row = (index: number) => grid.props.renderItem({item: grid.props.data[index], index: 0, target: 'Cell'});
    await Renderer.act(async () => { cell = Renderer.create(row(0)); });
    const card = () => cell.root.findByProps({focusId: 'card_0'});
    const slot = card().findByProps({testID: 'catalog-artwork'});
    expect(slot.props.collapsable).toBe(false);
    const window = Dimensions.get('window');
    const coldWidth = catalogRowMetrics(window.width, grid.props.numColumns, 1).artWidth;
    let late: Function | undefined;
    const flights: Function[] = [];
    timing.mockImplementation((to: number, config: any, done?: Function) => {
      if (config?.duration !== 240 || !done) return previous(to, config, done);
      flights.push(done);
      return to ? 0 : .5;
    });
    for (let i = 0; i < files.length; i++) {
      if (i) await Renderer.act(async () => { grid.props.onScrollBeginDrag(); cell.update(row(i)); });
      expect(card().findByProps({testID: 'catalog-artwork'}) === slot).toBe(true);
      // No initial layout or load event. FlashList then keeps reusing one measured host.
      if (i === 1) slot.props.onLayout({nativeEvent: {layout: {x: 0, y: 0, width: 100, height: 150}}});
      const y = 80 + i * 5;
      const mode = i % 6;
      const prior = late;
      late = undefined;
      const measure = jest.fn((cb: Function) => {
        if (mode === 0) late = cb;
        if (mode === 1) cb(0, 0, 0, 0);
        if (mode === 2) throw new Error('detached host');
        if (mode === 3) cb(12, window.height + 1, 100, 150);
        if (mode === 4) cb(NaN, 54, 100, 150);
        if (mode === 5) cb(14, y + 1, 100, 150);
      });
      card().findAllByType(View).find(view => view.props.testID === 'catalog-artwork')!.instance.measureInWindow
        .mockImplementationOnce(measure);
      const locationY = i % 2 ? 165 : 42; // Alternate footer and artwork taps.
      await Renderer.act(async () => {
        card().props.onPress({nativeEvent: {pageX: 81, pageY: y + locationY, locationX: 69, locationY}});
        prior?.(33, 44, 100, 150);
      });
      expect(measure).toHaveBeenCalledTimes(1);
      // No animation frame or measurement callback is needed to start the flight.
      expect(flights).toHaveLength(1);
      const plane = renderer.root.findByProps({testID: 'poster-plane'});
      expect(plane.props.renderToHardwareTextureAndroid).toBe(true);
      expect(renderer.root.findByProps({testID: 'poster-flight'}).props.source.uri).toContain(grid.props.data[i].metadata.poster);
      const style = StyleSheet.flatten(plane.props.style);
      expect(style.width).toBeCloseTo(i ? 100 : coldWidth);
      expect(style.height).toBeCloseTo(i ? 150 : coldWidth * 1.5);
      expect(style.transform.slice(0, 2)).toEqual([{translateX: mode === 5 ? 14 : 12}, {translateY: mode === 5 ? y + 1 : y}]);
      expect(StyleSheet.flatten(slot.props.style).opacity).toBe(0);
      await Renderer.act(async () => flights.shift()!(true));
      await navigationFrame();
      measureMovieCard(card(), 12, y);
      renderer.root.findAllByType(View).find(view => view.props.testID === 'poster-anchor')!.instance.measureInWindow
        .mockImplementationOnce((cb: Function) => cb(18, 176, 88, 132));
      await pressControl('detail_back_btn');
      const finish = flights.shift()!;
      if (i % 3 === 1) await Renderer.act(async () => grid.props.onScrollBeginDrag());
      await Renderer.act(async () => finish(true));
      expect(StyleSheet.flatten(slot.props.style).opacity).toBe(1);
      expect(renderer.root.findAllByProps({testID: 'poster-plane'})).toHaveLength(0);
      expect(flights).toHaveLength(0);
    }
  } finally {
    timing.mockImplementation(previous);
    await Renderer.act(async () => cell?.unmount());
  }
}, 120000);

test.each(['landing', 'docked landing', 'onScrollBeginDrag'])('Home and the movie plane exchange visibility on %s', async end => {
  const files = ['Cosmic Samson', 'Neighbour'].map((title, i) => ({
    name: title + '.2025.mkv', mimeType: 'video/x-matroska', modifiedTime: '2025-01-0' + (5 - i) + 'T00:00:00Z',
    metadata: {title, mediaType: 'movie', poster: '/return-' + i + '.jpg'},
  }));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  const timing = require('react-native-reanimated').withTiming;
  const previous = timing.getMockImplementation();
  const finish: ((finished: boolean) => void)[] = [];
  try {
    await mount();
    if (end === 'docked landing') {
      await pressControl('card_1');
      await pressControl('detail_play_btn');
      await firstFrame();
      await pressControl('player_back');
      await settleDock();
    }
    const video = renderer.root.findAllByType('Video' as any)[0];
    const stream = video?.props.source;
    const grid = renderer.root.findAllByType(FlashList).find(node => !node.props.horizontal)!;
    const card = renderer.root.findByProps({focusId: 'card_0'});
    const art = card.findByProps({testID: 'catalog-artwork'});
    const neighbour = renderer.root.findByProps({focusId: 'card_1'}).findByProps({testID: 'catalog-artwork'});
    art.props.onLayout({nativeEvent: {layout: {x: 0, y: 0, width: 100, height: 150}}});
    await Renderer.act(async () => art.findByType(Image).props.onLoad!({} as any));
    expect(grid.props.onTouchStart).toBeUndefined();
    // Keep the original styles to exercise the UI-thread getters independently of cell renders.
    const source = art.props.style;
    const other = neighbour.props.style;
    const opacity = (style: any) => StyleSheet.flatten(style).opacity;
    const plane = () => renderer.root.findByProps({testID: 'poster-plane'}).props.style;
    timing.mockImplementation((to: number, options: any, done: (finished: boolean) => void) => {
      if (options?.duration !== 240) return previous(to, options, done);
      finish.push(done);
      return .5;
    });
    expect(opacity(source)).toBe(1);
    measureMovieCard(card);
    await Renderer.act(async () => card.props.onPress({nativeEvent: {pageX: 90, pageY: 120, locationX: 40, locationY: 40}}));
    expect([opacity(source), opacity(other), opacity(plane())]).toEqual([0, 1, 1]);
    expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 240}), expect.any(Function));
    const style = (testID: string) => StyleSheet.flatten(renderer.root.findByProps({testID}).props.style);
    expect(style('poster-destination').opacity).toBe(0);
    if (end === 'docked landing') {
      expect(renderer.root.findByProps({testID: 'poster-plane'}).props)
        .toMatchObject({renderToHardwareTextureAndroid: true, pointerEvents: 'none'});
      expect(style('watch-details').zIndex).toBeLessThan(style('poster-plane').zIndex);
      for (const layer of ['player-root', 'miniplayer']) {
        expect(style('poster-plane').zIndex).toBeLessThan(style(layer).zIndex);
        expect(style('poster-plane').elevation).toBeLessThan(style(layer).elevation);
      }
      expect(renderer.root.findByType('Video' as any)).toBe(video);
      expect(video.props.source).toBe(stream);
    }
    await Renderer.act(async () => finish[0](true));
    expect(style('poster-destination').opacity).toBe(1);
    expect(opacity(source)).toBe(0);
    const measure = (id: string) => renderer.root.findAllByType(View).find(view => view.props.testID === id)!.instance.measureInWindow;
    const live = card.findAllByType(View).find(view => view.props.testID === 'catalog-artwork')!.instance.measureInWindow;
    live.mockImplementationOnce((cb: Function) => cb(50, 180, 100, 150));
    measure('poster-anchor').mockImplementationOnce((cb: Function) => cb(18, 200, 88, 132));
    await pressControl('detail_back_btn');
    expect(renderer.root.findAllByProps({testID: 'watch-details'})).toHaveLength(0);
    const reverse = plane();
    expect([opacity(source), opacity(other), opacity(reverse)]).toEqual([0, 1, 1]);
    // Mid-flight position uses the live grid y=180, not the tap-time y=80.
    expect(StyleSheet.flatten(reverse).transform[1].translateY).toBe(185.5);
    await Renderer.act(async () => {
      if (end !== 'onScrollBeginDrag') finish[1](true);
      else {
        grid.props.onScrollBeginDrag();
        grid.props.onScrollBeginDrag();
      }
      expect([opacity(source), opacity(reverse)]).toEqual([1, 0]);
    });
    expect(renderer.root.findAllByProps({testID: 'poster-flight'})).toHaveLength(0);
    expect(opacity(art.props.style)).toBe(1);
    if (end === 'onScrollBeginDrag') await Renderer.act(async () => finish[1](false));
    if (end === 'docked landing') {
      expect(renderer.root.findByType('Video' as any)).toBe(video);
      expect(video.props.source).toBe(stream);
    }
  } finally { timing.mockImplementation(previous); }
}, 20000);

test.each(['next movie', 'same movie', 'pending measurement', 'cold image'])(
  'rapid movie open, immediate Back and %s ignores all superseded callbacks', async scenario => {
    const files = ['Samson', 'Neighbour'].map((title, i) => ({
      name: title + '.2025.mkv', mimeType: 'video/x-matroska', modifiedTime: '2025-01-0' + (5 - i) + 'T00:00:00Z',
      metadata: {title, mediaType: 'movie', poster: '/rapid-' + i + '.jpg'},
    }));
    NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
    const timing = require('react-native-reanimated').withTiming;
    const previous = timing.getMockImplementation();
    const ends: ((finished: boolean) => void)[] = [];
    const press = {nativeEvent: {pageX: 90, pageY: 120, locationX: 40, locationY: 40}};
    try {
      await mount();
      const grid = renderer.root.findAllByType(FlashList).find(node => !node.props.horizontal)!;
      expect(grid.props.onTouchStart).toBeUndefined();
      const cards = [0, 1].map(i => renderer.root.findByProps({focusId: 'card_' + i}));
      const slots = cards.map(card => card.findByProps({testID: 'catalog-artwork'}));
      const masks = () => slots.map(slot => StyleSheet.flatten(slot.props.style).opacity);
      for (const slot of slots) {
        slot.props.onLayout({nativeEvent: {layout: {x: 0, y: 0, width: 100, height: 150}}});
        if (slot !== slots[1] || scenario !== 'cold image') {
          await Renderer.act(async () => slot.findByType(Image).props.onLoad!({} as any));
        }
      }
      timing.mockClear();
      timing.mockImplementation((to: number, options: any, done?: (finished: boolean) => void) => {
        if (options?.duration !== 240) return previous(to, options, done);
        ends.push(done!);
        return .5;
      });
      const source = (i: number) => cards[i].findAllByType(View).find(view => view.props.testID === 'catalog-artwork')!.instance.measureInWindow;
      const destination = () => renderer.root.findAllByType(View).find(view => view.props.testID === 'poster-anchor')!.instance.measureInWindow;
      measureMovieCard(cards[0]);
      await Renderer.act(async () => cards[0].props.onPress(press));
      expect(masks()).toEqual([0, 1]);
      const delayed = scenario === 'pending measurement';
      let measureCard!: Function, measureTarget!: Function;
      // RN's Jest preset can share the native method mock between both views.
      const original = source(0).mockClear();
      const target = destination().mockClear();
      original.mockImplementationOnce((cb: Function) => {
        measureCard = cb;
        if (!delayed) cb(50, 180, 100, 150);
      });
      target.mockImplementationOnce((cb: Function) => {
        measureTarget = cb;
        if (!delayed) cb(18, 200, 88, 132);
      });
      // Leave the forward clock running when Back is pressed.
      await pressControl('detail_back_btn');
      if (delayed) await pressControl('detail_back_btn');
      expect(original).toHaveBeenCalledTimes(original === target ? 2 : 1);
      expect(ends).toHaveLength(delayed ? 1 : 2);
      const next = scenario === 'same movie' ? 0 : 1;
      await Renderer.act(async () => cards[next].props.onPress(press));
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 125}));
      expect(renderer.root.findAllByProps({testID: 'poster-plane'})).toHaveLength(0);
      expect(masks()).toEqual([1, 1]);
      const details = renderer.root.findByProps({testID: 'watch-details'});
      expect(details.findByProps({testID: 'detail-poster'}).findByType(Image).props.source.uri)
        .toContain(grid.props.data[next].metadata.poster);
      const old = ends.slice();
      const replay = () => {
        measureCard(12, 80, 100, 150);
        measureTarget(18, 200, 88, 132);
        old.forEach(done => { done(false); done(true); });
      };
      await Renderer.act(async () => { replay(); jest.advanceTimersByTime(80); });
      expect(renderer.root.findByProps({testID: 'watch-details'})).toBe(details);
      expect(masks()).toEqual([1, 1]);
      expect(ends).toHaveLength(old.length);
      if (scenario === 'cold image') return;
      // A stale completion cannot unmask even a new return to the very same slot.
      source(next).mockImplementationOnce((cb: Function) => cb(50, 180, 100, 150));
      destination().mockImplementationOnce((cb: Function) => cb(18, 200, 88, 132));
      await pressControl('detail_back_btn');
      expect(ends).toHaveLength(old.length + 1);
      await Renderer.act(async () => replay());
      expect(masks()[next]).toBe(0);
      expect(renderer.root.findByProps({testID: 'poster-flight'}).props.source.uri).toContain(grid.props.data[next].metadata.poster);
      await Renderer.act(async () => ends[old.length](true));
      expect(masks()).toEqual([1, 1]);
      expect(renderer.root.findAllByProps({testID: 'poster-plane'})).toHaveLength(0);
    } finally { timing.mockImplementation(previous); }
  }, 20000,
);

test.each([true, false])('a movie flight opens on the visible landscape or gradient, never the grid poster (prefetched %s)', async success => {
  const id = success ? 'Ready' : 'Cold';
  const files = ['Cosmic Samson', 'Offscreen'].map((title, i) => ({
    name: title + id + '.2025.mkv', mimeType: 'video/x-matroska', modifiedTime: '2025-01-0' + (5 - i) + 'T00:00:00Z',
    backdropUrl: '/movie-' + id + i + '-wide.jpg',
    metadata: {title, mediaType: 'movie', poster: '/movie-' + id + i + '-portrait.jpg',
      backdrop: TMDB_IMAGES + '/original/movie-' + id + i + '-portrait.jpg'},
  }));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  const warm = jest.spyOn(Image, 'prefetch').mockResolvedValue(success);
  const timing = require('react-native-reanimated').withTiming;
  const previous = timing.getMockImplementation();
  try {
    await mount();
    const grid = renderer.root.findAllByType(FlashList).find(node => !node.props.horizontal)!;
    const visible = grid.props.data[0];
    const warmed = () => warm.mock.calls.map(([url]) => url).filter(uri => uri.endsWith('-wide.jpg'));
    warm.mockClear();
    await Renderer.act(async () => grid.props.onViewableItemsChanged({viewableItems: [{index: 1}]}));
    await Renderer.act(async () => grid.props.onViewableItemsChanged({viewableItems: [{index: 0}]}));
    expect(warmed()).toEqual([]);
    await Renderer.act(async () => { jest.advanceTimersByTime(80); });
    expect(warmed()).toEqual([expect.stringContaining(visible.backdropUrl)]);
    const card = renderer.root.findByProps({focusId: 'card_0'});
    const art = card.findByProps({testID: 'catalog-artwork'});
    art.props.onLayout({nativeEvent: {layout: {x: 0, y: 0, width: 100, height: 150}}});
    await Renderer.act(async () => art.findByType(Image).props.onLoad!({} as any));
    timing.mockImplementation((to: number, options: any, done?: Function) =>
      options?.duration === 240 ? .5 : previous(to, options, done));
    measureMovieCard(card);
    await Renderer.act(async () => card.props.onPress({nativeEvent: {pageX: 90, pageY: 120, locationX: 40, locationY: 40}}));
    expect(renderer.root.findByProps({testID: 'poster-flight'}).props.source.uri).toContain(visible.metadata.poster);
    expect(StyleSheet.flatten(renderer.root.findByProps({testID: 'poster-destination'}).props.style).opacity).toBe(0);
    const hero = renderer.root.findByType(DetailBackdrops);
    expect(hero.findByProps({testID: 'movie-hero-gradient'})).toBeTruthy();
    expect(hero.findAllByProps({testID: 'backdrop-poster'})).toHaveLength(0);
    const images = hero.findAllByType(Image);
    expect(images.map(node => node.props.source.uri)).toEqual(warmed());
    expect(images[0].props.testID).toBe(success ? 'backdrop-base' : 'backdrop-incoming');
    expect(StyleSheet.flatten(images[0].props.style).opacity).toBe(success ? 1 : 0);
  } finally { timing.mockImplementation(previous); warm.mockRestore(); }
}, 20000);

test.each([true, false])('visible Series warm only the landscape Hero and use a successful prefetch on frame zero (%s)', async success => {
  const id = success ? 'Warm' : 'Cold';
  const files = ['Ironheart', 'Unseen'].map((title, i) => ({
    name: title + id + '.S01', mimeType: 'folder', modifiedTime: '2025-01-0' + (5 - i) + 'T00:00:00Z',
    backdropUrl: '/' + title + id + '-wide.jpg',
    metadata: {title: title + id, mediaType: 'tv', poster: '/' + title + id + '-poster.jpg', backdrop: '/' + title + id + '-poster.jpg'},
  }));
  const listing = NativeModules.SecurityVault.securePostDirectory;
  listing.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  const warm = jest.spyOn(Image, 'prefetch').mockResolvedValue(success);
  try {
    await mount();
    const grid = renderer.root.findAllByType(FlashList).find(node => !node.props.horizontal)!;
    const visible = grid.props.data[0];
    const hidden = grid.props.data[1];
    warm.mockClear();
    await Renderer.act(async () => grid.props.onViewableItemsChanged({viewableItems: [{index: 0}]}));
    await Renderer.act(async () => { jest.advanceTimersByTime(80); });
    const warmed = warm.mock.calls.map(([url]) => url).filter(uri => uri.endsWith('-wide.jpg'));
    expect(warmed).toHaveLength(1);
    expect(warmed[0]).toContain(visible.backdropUrl);
    expect(warmed[0]).not.toContain(hidden.backdropUrl);
    listing.mockClear();
    await Renderer.act(async () => renderer.root.findByProps({focusId: 'card_0'}).props.onPress());
    const hero = renderer.root.findByProps({testID: 'series-hero'});
    expect(hero.findByProps({testID: 'series-hero-image'}).props.source.uri).toBe(warmed[0]);
    expect(StyleSheet.flatten(hero.findByProps({testID: 'series-landscape'}).props.style).opacity.__getValue()).toBe(success ? 1 : 0);
    expect(hero.findAllByProps({testID: 'backdrop-poster'})).toHaveLength(0);
    expect(hero.findByProps({testID: 'series-hero-gradient'})).toBeTruthy();
    expect(renderedText(renderer.root.findByProps({focusId: 'series_start'}))).toContain('Play');
    expect(listing).not.toHaveBeenCalled();
    await navigationFrame();
    expect(listing).toHaveBeenCalled();
  } finally { warm.mockRestore(); }
}, 20000);

test('opening a renamed Series refreshes placeholder rows using the parent TV ID, including bare E01', async () => {
  const vault = NativeModules.SecurityVault;
  const original = vault.securePostDirectory.getMockImplementation();
  const {episodeMetadata} = require('../src/components/episodeMetadata');
  const id = 976512;
  const title = "Harry Potter and the Philosopher's Stone";
  const parent = {name: title + ' (2026)', id: 'hp', mimeType: 'application/vnd.google-apps.folder',
    metadata: {mediaType: 'tv', tmdbId: id, title: 'Harry Potter', year: '2026', backdrop: '/magic.jpg'}};
  const children = ['E01.mkv', 'Old.Name.S01E02.mkv'].map(name => ({name, mimeType: 'video/x-matroska',
    metadata: {mediaType: 'tv', tmdbId: 976511, title: 'Old Name', backdrop: '/wrong.jpg'}}));
  vault.securePostDirectory.mockImplementation(async (path: string) =>
    JSON.stringify({data: {files: path === '/0:/' ? [parent] : children}}));
  let refresh!: (response: unknown) => void;
  const pending = new Promise(resolve => { refresh = resolve; });
  const api = jest.spyOn(require('../catalogRequests'), 'catalogJson').mockImplementation(async (...args: unknown[]) => {
    const url = String(args[0]);
    if (url.endsWith('/tv/' + id + '/season/1')) return args[1] === 'reload' ? pending :
      {season_number: 1, episodes: [1, 2].map(episode_number => ({episode_number, name: 'Episode ' + episode_number, still_path: null}))};
    if (url.includes('/search/')) return {results: []};
    return {id, name: 'Harry Potter', first_air_date: '2026-01-01', backdrop_path: '/magic.jpg'};
  });
  try {
    await episodeMetadata.load({tmdbId: id, title, year: '2026'}, [1], true, () => false);
    api.mockClear();
    await mount();
    await pressControl('card_0');
    await navigationFrame();
    const row = (i: number) => renderer.root.findByProps({focusId: 'fcard_' + i});
    const titles = (i: number) => row(i).findAllByType(Text).map(text => [text.props.children].flat().join(''));
    expect(titles(0)).toContain('1. Episode 1');
    expect(row(0).findAllByProps({testID: 'episode-skeleton'})).toHaveLength(0);
    expect(api).toHaveBeenCalledWith(expect.stringContaining('/tv/' + id + '/season/1'), 'reload');
    await Renderer.act(async () => refresh({season_number: 1, episodes: [
      {episode_number: 1, name: 'The Boy Who Lived', still_path: '/letter.jpg', overview: 'A letter arrives.'},
      {episode_number: 2, name: 'The Sorting Hat', still_path: '/hat.jpg'},
    ]}));
    expect(titles(0)).toContain('1. The Boy Who Lived');
    expect(titles(1)).toContain('2. The Sorting Hat');
    expect(row(0).findByProps({testID: 'episode-still'}).props.source.uri).toBe(TMDB_IMAGES + '/w342/letter.jpg');
    expect(row(1).findByProps({testID: 'episode-still'}).props.source.uri).toBe(TMDB_IMAGES + '/w342/hat.jpg');
    expect(api.mock.calls.some(([url]) => String(url).includes('/search/movie'))).toBe(false);
  } finally { api.mockRestore(); vault.securePostDirectory.mockImplementation(original); }
}, 30000);

test('Series Detail resolves a full-bleed titled hero and reveals thumbnail and title rows from the episode cache', async () => {
  const vault = NativeModules.SecurityVault;
  const original = vault.securePostDirectory.getMockImplementation();
  vault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  vault.securePostDirectory.mockImplementation(async (path: string) => JSON.stringify({data: {files: path === '/0:/' ?
    [{name: 'Summit', mimeType: 'application/vnd.google-apps.folder', metadata: {title: 'Summit', mediaType: 'tv', poster: '/summit-grid.jpg'}}] : [{name: 'Summit.S01E01.mkv', mimeType: 'video/x-matroska'}]}}));
  let release!: () => void;
  const statusBar = jest.replaceProperty(StatusBar, 'currentHeight', 0);
  const api = episodeTmdb('Summit', 413, () => new Promise<void>(resolve => { release = resolve; }));
  const sources = () => renderer.root.findByProps({testID: 'series-episode-card'}).findAll(n => n.props.source?.uri).map(n => n.props.source.uri);
  try {
    await mount();
    const slot = renderer.root.findByProps({focusId: 'card_0'}).findByProps({testID: 'catalog-artwork'});
    const gridPoster = slot.find(node => !!node.props.source?.uri && !!node.props.onLoad).props.source.uri;
    expect(gridPoster).toContain('/w342/');
    await pressControl('card_0');
    const initialHero = renderer.root.findByProps({testID: 'series-hero'});
    const preview = initialHero.findByProps({testID: 'series-hero-gradient'});
    expect(StyleSheet.flatten(preview.props.style).backgroundImage).toBe('linear-gradient(180deg, #08090D 0%, #12151E 100%)');
    expect(initialHero.findAll(node => node.props.source?.uri === gridPoster)).toHaveLength(0);
    await navigationFrame();
    expect(renderer.root.findByProps({testID: 'episode-skeleton'})).toBeTruthy();
    expect(sources()).toEqual([]);
    await Renderer.act(async () => release());
    // No image callback or focus change is needed to reveal a resolved row.
    expect(renderer.root.findAllByProps({testID: 'episode-skeleton'})).toHaveLength(0);
    expect(sources()).toContain(TMDB_IMAGES + '/w342/season-1.jpg');
    const row = renderer.root.findByProps({focusId: 'fcard_0'});
    expect(row.findAllByType(Text).map(text => [text.props.children].flat().join(''))).toEqual(['44m', '1. Chapter 1']);
    expect(row.findAllByProps({name: 'more-vert'})).toHaveLength(0);
    const hero = renderer.root.findByProps({testID: 'series-hero'});
    const imageNode = () => hero.findByProps({testID: 'series-hero-image'});
    const heroStyle = StyleSheet.flatten(hero.props.style);
    expect(heroStyle).toMatchObject({width: '100%', aspectRatio: 16 / 9});
    expect(heroStyle.minHeight).toBeUndefined();
    const screen = renderer.root.findByProps({testID: 'series-detail'});
    await Renderer.act(async () => screen.props.onChange({insets: {top: 36, left: 0, right: 0, bottom: 0}}));
    expect(StyleSheet.flatten(screen.findByProps({testID: 'series-status-ambient'}).props.style).height).toBe(36);
    expect(hero.findAllByProps({testID: 'series-status-ambient'})).toHaveLength(0);
    expect(hero.findAllByProps({testID: 'series-metadata'})).toHaveLength(0);
    expect(screen.findByProps({testID: 'series-metadata'}).findAllByType(Text).map(text => text.props.children))
      .toEqual(expect.arrayContaining(['2026', '★ 7.9', '1 Season']));
    const synopsis = screen.findAllByType(Text).find(text => text.props.children === 'An expedition returns to the summit.' &&
      typeof text.props.onTextLayout === 'function')!;
    await Renderer.act(async () => synopsis.props.onTextLayout({nativeEvent: {lines: [{}, {}, {}]}}));
    expect(renderedText(screen.findByProps({focusId: 'series_overview'}))).toContain('Read more');
    await pressControl('series_overview');
    expect(renderedText(screen.findByProps({focusId: 'series_overview'}))).toContain('Show less');
    await pressControl('series_overview');
    for (const padding of ['padding', 'paddingHorizontal', 'paddingLeft', 'paddingRight', 'marginHorizontal']) {
      expect(heroStyle[padding] || 0).toBe(0);
    }
    expect(screen.findByType(DetailHeaderGlass).findByType(GlassSurface)).toBeTruthy();
    expect(hero.findByProps({testID: 'series-hero-gradient'})).toBe(preview);
    expect(hero.findAllByProps({testID: 'backdrop-poster'})).toHaveLength(0);
    expect(StyleSheet.flatten(imageNode().props.style)).toMatchObject({width: '100%', height: '100%', left: 0, right: 0});
    expect(imageNode().props.resizeMode).toBe('contain');
    expect(imageNode().props.source.uri).toMatch(/\/w(?:780|1280)\/series-title\.jpg$/);
    expect(hero.findAllByProps({testID: 'series-hero-title'})).toHaveLength(0);
    await Renderer.act(async () => imageNode().props.onError());
    expect(imageNode().props.source.uri).toContain('/neutral.jpg');
    expect(renderedText(hero.findByProps({testID: 'series-hero-title'}))).toContain('Summit');
    expect(hero.findByProps({testID: 'series-hero-gradient'})).toBe(preview);
    const timing = jest.spyOn(Animated, 'timing').mockImplementationOnce((_value, config) => ({
      start: done => { setTimeout(() => done?.({finished: true}), config.duration); },
      stop: jest.fn(), reset: jest.fn(),
    }));
    try {
      await Renderer.act(async () => imageNode().props.onLoad());
      expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({duration: 160, toValue: 1, useNativeDriver: true}));
      await Renderer.act(async () => { jest.advanceTimersByTime(80); });
      expect(hero.findByProps({testID: 'series-hero-gradient'})).toBe(preview);
      await Renderer.act(async () => { jest.advanceTimersByTime(160); });
      expect(hero.findAllByProps({testID: 'backdrop-poster'})).toHaveLength(0);
    } finally { timing.mockRestore(); }
    await pressControl('f_back');
    await tapPosterNow('card_0');
    expect(renderer.root.findAllByProps({testID: 'episode-skeleton'})).toHaveLength(0);
    const reopened = renderer.root.findByProps({testID: 'series-hero'});
    expect(reopened.findAllByProps({testID: 'backdrop-poster'})).toHaveLength(0);
    expect(reopened.findByProps({testID: 'series-hero-image'}).props.source.uri).toContain('/neutral.jpg');
    const decoded = StyleSheet.flatten(reopened.findByProps({testID: 'series-landscape'}).props.style);
    expect(decoded.opacity.__getValue()).toBe(1);
    expect(sources()).toContain(TMDB_IMAGES + '/w342/season-1.jpg');
    expect(api.mock.calls.filter(([url]) => String(url).includes('/season/'))).toHaveLength(1);
  } finally { statusBar.restore(); api.mockRestore(); vault.securePostDirectory.mockImplementation(original); }
}, 20000);

test('a long single-season series windows vertical rows and resumes its partially watched episode', async () => {
  const vault = NativeModules.SecurityVault;
  const previous = vault.securePostDirectory.getMockImplementation();
  const files = Array.from({length: 100}, (_, i) => ({id: 'ep-' + i, mimeType: 'video/x-matroska',
    name: 'Crest.S01E' + String(i + 1).padStart(2, '0') + '.1080p.mkv'}));
  const selected = files[1];
  await AsyncStorage.setItem('gdstream_cw_history_v2', JSON.stringify({times: {[selected.name]: 120}, durations: {[selected.name]: 600}}));
  vault.securePostDirectory.mockImplementation(async (path: string) => JSON.stringify({data: {files: path === '/0:/' ?
    [{name: 'Crest', mimeType: 'application/vnd.google-apps.folder'}] : files}}));
  try {
    await mount();
    const home = renderer.root.findAllByType(FlatList)[0];
    await Renderer.act(async () => home.props.onLayout({nativeEvent: {layout: {width: 390}}}));
    await pressControl('card_0');
    const folder = renderer.root.findAllByType(FlatList).find(list => list.props.data?.length === 100)!;
    expect(folder.props).toMatchObject({numColumns: 1, windowSize: 5, maxToRenderPerBatch: 6});
    expect(folder.findAllByProps({focusId: 'fcard_99'})).toHaveLength(0);
    expect(renderer.root.findAllByProps({focusId: 'f_season'})).toHaveLength(0);
    expect(renderedText(renderer.root.findByProps({focusId: 'series_start'}))).toContain('Continue S1 E2 • 8m left');
    const card = folder.findByProps({focusId: 'fcard_1'});
    expect(renderedText(card)).toContain('1080p');
    expect(card.findAll(node => StyleSheet.flatten(node.props.style)?.width === '20%').length).toBeGreaterThan(0);
    await pressControl('fcard_1');
    expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
    expect(renderedText(renderer.root.findByProps({focusId: 'detail_play_btn'}))).toContain('Resume');
    expect(renderedText(renderer.toJSON())).toContain('S01E02');
    const order = () => renderer.root.findByProps({testID: 'detail-content'}).findAll(n =>
      n.props.focusId === 'detail_next_ep_btn' || n.type === Text && n.props.children === 'MEDIAINFO')
      .map(n => n.props.focusId || 'MEDIAINFO');
    expect(order()).toEqual(['detail_next_ep_btn', 'MEDIAINFO']);
    await pressControl('detail_back_btn');
    let finish!: () => void;
    NativeModules.SecurityVault.prepareArchivePlayback.mockImplementationOnce(() => new Promise<void>(done => { finish = done; }));
    await pressControl('series_start');
    const series = renderer.root.findByProps({testID: 'series-viewport'});
    const header = series.findByProps({testID: 'detail-content'});
    expect(StyleSheet.flatten(series.props.style).top).toBe(
      StyleSheet.flatten(renderer.root.findByProps({testID: 'stream-start'}).props.style).height);
    await Renderer.act(async () => finish());
    expect(series.findByProps({testID: 'detail-content'})).toBe(header);
    expect(renderer.root.findByType('Video' as any).props.source.uri).toContain('Crest.S01E02');
    const inline = renderer.root.findByProps({testID: 'series-detail'});
    expect(inline.props.pointerEvents).toBe('auto');
    expect(inline.findAllByProps({testID: 'series-hero'})).toHaveLength(0);
    expect(inline.findAllByProps({testID: 'series-status-ambient'})).toHaveLength(0);
    expect(inline.findAllByProps({focusId: 'f_back'})).toHaveLength(0);
    expect(inline.findAllByProps({testID: 'series-metadata'})).toHaveLength(0);
    expect(inline.findAllByProps({focusId: 'series_start'})).toHaveLength(0);
    expect(inline.findByProps({focusId: 'detail_specs_btn'})).toBeTruthy();
    expect(inline.findByProps({focusId: 'detail_dl_btn'})).toBeTruthy();
    expect(order()).toEqual(['detail_next_ep_btn', 'MEDIAINFO']);
    await tapPoster('series_fav_btn');
    expect(renderer.root.findByProps({focusId: 'series_fav_btn'}).props.accessibilityState.selected).toBe(true);
    await tapPoster('fcard_2');
    expect(renderer.root.findByProps({testID: 'miniplayer'})).toBeTruthy();
    expect(renderer.root.findByType('Video' as any).props.source.uri).toContain('Crest.S01E02');
    await tapPoster('detail_play_btn');
    expect(renderer.root.findByType('Video' as any).props.source.uri).toContain('Crest.S01E03');
    await pressControl('player_back');
    await settleDock();
    expect(renderer.root.findByProps({testID: 'series-detail'})).toBe(inline);
    expect(renderer.root.findByProps({focusId: 'series_start'})).toBeTruthy();
    expect(renderer.root.findAllByType(FlatList)[0]).toBe(home);
  } finally { vault.securePostDirectory.mockImplementation(previous); }
}, 20000);

test.each(['error', 'timeout'])('Continue Watching recovers the Loki S02E02 thumbnail after an episode still %s', async failure => {
  const fileName = 'Loki.S02E02.1080p.mkv', filePath = '/0:/Series/Loki/' + fileName;
  const row = {mediaKey: JSON.stringify([filePath, '']), title: 'Loki', fileName, filePath, mediaType: 'direct',
    isSeries: true, episodeLabel: 'S02E02', positionMs: 420000, durationMs: 2700000, progressPct: 16,
    updatedAt: Date.now(), backdropUrl: 'https://image.tmdb.org/t/p/original/asgard.jpg', posterUrl: 'https://image.tmdb.org/t/p/w500/loki.jpg'};
  await AsyncStorage.setItem('gdstream.userData.test-user.watchHistory', JSON.stringify([row]));
  const cdn = TMDB_IMAGES + '/';
  const {episodeMetadata} = require('../src/components/episodeMetadata');
  const cached = jest.spyOn(episodeMetadata, 'season').mockImplementation((...args: unknown[]) =>
    (args[0] as {title: string}).title.toLowerCase() === 'loki' && args[1] === 2
      ? {episodes: {2: {stillUrl: cdn + 'w780/episode.jpg'}}} : undefined);
  try {
    await mount();
    expect(renderer.root.findAllByType(FlashList).some(node => node.props.horizontal)).toBe(true);
    expect(renderer.root.findByProps({nativeID: 'cw_play_0'}).props).toMatchObject({focusable: false, scaleOnly: true});
    const image = () => renderer.root.findByProps({focusId: 'cw_play_0'}).findByProps({testID: 'cw-thumbnail'});
    expect(image().props.source.uri).toBe(cdn + 'w500/episode.jpg');
    await Renderer.act(async () => {
      if (failure === 'timeout') jest.advanceTimersByTime(7001);
      else image().props.onError();
    });
    expect(image().props.source.uri).toBe(cdn + 'w500/asgard.jpg');
    await Renderer.act(async () => image().props.onError());
    expect(image().props).toMatchObject({source: {uri: cdn + 'w500/loki.jpg'}, resizeMode: 'cover'});
    await Renderer.act(async () => { image().props.onLoad(); jest.advanceTimersByTime(8000); });
    expect(image().props.source.uri).toBe(cdn + 'w500/loki.jpg');
  } finally { cached.mockRestore(); }
}, 20000);

test('Home repairs a cached portrait and shares the chosen images across Hero, grid, Continue Watching and Details', async () => {
  const title = 'Mookuthi Amman 2';
  const file = {name: 'Mookuthi.Amman.2.2026.mkv', id: 'art-film', mimeType: 'video/x-matroska'};
  const id = 812345;
  await AsyncStorage.setItem(metadataCacheKey(parseMediaFilename(file.name)), JSON.stringify({
    title, tmdbId: id, mediaType: 'movie', originalLanguage: 'ta', year: '2026', poster: '/old.jpg', backdrop: '/old.jpg',
  }));
  await AsyncStorage.setItem('gdstream_cw_history_v2', JSON.stringify({times: {[file.name]: 80}, durations: {[file.name]: 800}}));
  NativeModules.SecurityVault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [file]}}));
  const foreground = jest.spyOn(require('../LoadingAnimations'), 'useIsAppActive').mockReturnValue(true);
  const asset = (file_path: string, iso_639_1: string | null, aspect_ratio: number) => ({file_path, iso_639_1, aspect_ratio});
  const images = {id, backdrops: [asset('/scene.jpg', 'ta', 1.78), asset('/hero.jpg', null, 1.78)],
    posters: [asset('/portrait.jpg', 'ta', 0.67)], logos: [asset('/logo.png', 'ta', 3)]};
  const api = jest.spyOn(require('../catalogRequests'), 'catalogJson').mockImplementation(async (...args: unknown[]) => {
    const url = String(args[0]);
    if (url.includes('/search/movie?')) return {results: [{id, title, release_date: '2026-10-02', original_language: 'ta', poster_path: '/old.jpg'}]};
    return url.includes('/images') ? images : {id, release_date: '2026-10-02'};
  });
  const uris = (node: Renderer.ReactTestInstance) => node.findAll(n => n.props.source?.uri).map(n => n.props.source.uri);
  try {
    await mount();
    const hero = renderer.root.findAllByProps({accessibilityLabel: 'Details • ' + title})[0];
    expect(uris(hero)).toContain(TMDB_IMAGES + '/w1280/hero.jpg');
    expect(uris(renderer.root.findByProps({focusId: 'card_0'}))).toContain(TMDB_IMAGES + '/w342/portrait.jpg');
    expect(uris(renderer.root.findByProps({focusId: 'cw_play_0'}))).toContain(TMDB_IMAGES + '/w500/hero.jpg');
    await Renderer.act(async () => hero.props.onPress());
    const header = renderer.root.findByType(DetailBackdrops);
    expect(uris(header)).toContain(TMDB_IMAGES + '/w1280/scene.jpg');
    expect(uris(header)).not.toContain(TMDB_IMAGES + '/w1280/hero.jpg');
    expect(api.mock.calls.filter(([url]) => String(url).includes('/' + id + '/images'))).toHaveLength(2);
  } finally { foreground.mockRestore(); api.mockRestore(); }
}, 20000);

test('Home Refresh replaces a cached Singgaramm poster in Hero and Movie Details after a Tamil backdrop is uploaded', async () => {
  const {artworkTarget, titleArtwork, TitleArtworkCache} = require('../src/components/tmdbArtwork');
  const id = 1945401, title = 'Singgaramm', name = 'Singgaramm.2026.Tamil.2160p.WEB-DL.mkv';
  const poster = '/same.jpg', landscape = '/singgaramm-tamil-wide.jpg';
  const meta = {tmdbId: id, title, year: '2026', mediaType: 'movie', originalLanguage: undefined,
    poster: '/w500' + poster, backdrop: '/w780' + poster, detailBackdrops: ['/original' + poster], rating: '7.1', overview: 'A family reunion.',
    director: 'Director', cast: [{name: 'Actor', profileUrl: '/actor.jpg'}],
    detailsFetchedAt: Date.now(), detailsRefreshAfter: Date.now() + 86400000};
  const target = artworkTarget(meta, false), cacheKey = metadataCacheKey(parseMediaFilename(name));
  await AsyncStorage.setItem(cacheKey, JSON.stringify(meta));
  const detailKey = 'onyx_title_detail_v1_movie_' + id;
  const aliasKey = 'meta_v8_singgaramm_alternate_2026_ta';
  await AsyncStorage.setItem(aliasKey, JSON.stringify(meta));
  await AsyncStorage.setItem(detailKey, JSON.stringify({at: Date.now(), data: {summary: meta, cast: meta.cast,
    directors: ['Director'], creators: [], genres: [], videos: [], recommendations: []}}));
  const listing = JSON.stringify({data: {files: [{id: 'singgaramm', name, mimeType: 'video/x-matroska'}]}});
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(listing).mockResolvedValueOnce(listing).mockResolvedValueOnce(listing);
  NativeModules.SecurityVault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  let uploaded = false;
  const foreground = jest.spyOn(require('../LoadingAnimations'), 'useIsAppActive').mockReturnValue(true);
  const api = jest.spyOn(require('../catalogRequests'), 'catalogJson').mockImplementation(async (...args: unknown[]) => {
    const url = String(args[0]);
    if (!url.includes('/movie/' + id)) return {};
    // Ordinary HTTP cache and language-filtered images still contain the old poster.
    const fresh = uploaded && args[1] === 'reload' && url.includes('/images') && !url.includes('include_image_language');
    const images = {backdrops: fresh ? [{file_path: landscape, iso_639_1: 'ta-IN', width: 1920, height: 1080}] : [],
      posters: [{file_path: poster, iso_639_1: 'ta', aspect_ratio: 0.67}], logos: []};
    return url.includes('/images') ? {id, ...images} : {id, title, original_language: 'ta', poster_path: poster,
      release_date: '2026-10-02', backdrop_path: uploaded ? '/details-backdrop.jpg' : null, images};
  });
  try {
    await titleArtwork.load(target, true);
    await mount();
    const hero = () => renderer.root.findAllByProps({accessibilityLabel: 'Details • ' + title})[0];
    const paths = (n: Renderer.ReactTestInstance) => n.findAll(image => image.props.source?.uri)
      .map(image => String(image.props.source.uri).split('/').pop());
    expect(paths(hero())).toContain(poster.slice(1));
    await enableDebugMode();
    uploaded = true;
    api.mockClear();
    await refreshFromHub();
    await Renderer.act(async () => { await jest.advanceTimersByTimeAsync(600); });
    expect(api).toHaveBeenCalledWith(expect.stringContaining('/movie/' + id + '/images'), 'reload');
    expect(NativeModules.SecurityVault.writeDebugLog).toHaveBeenCalledWith('TMDB_BACKDROP_REPAIR',
      'title=Singgaramm reason=poster-only original_language=ta backdrops=1 chosen=singgaramm-tamil-wide.jpg source=worldwide detailsBackdrop=/details-backdrop.jpg');
    expect(paths(hero())).toContain(landscape.slice(1));
    expect(JSON.parse((await AsyncStorage.getItem(cacheKey))!).detailBackdrops).toEqual([TMDB_IMAGES + '/w1280' + landscape]);
    const boot = new TitleArtworkCache();
    await boot.hydrate();
    expect(boot.snapshot(target).heroBackdropUrl).toBe(TMDB_IMAGES + '/w1280' + landscape);
    api.mockClear();
    await refreshFromHub();
    await Renderer.act(async () => { await jest.advanceTimersByTimeAsync(600); });
    expect(api.mock.calls.some(([, mode]) => mode === 'reload')).toBe(false);
    await Renderer.act(async () => hero().props.onPress());
    expect(paths(renderer.root.findByType(DetailBackdrops))).toContain(landscape.slice(1));
    await Renderer.act(async () => { await jest.advanceTimersByTimeAsync(200); });
    const releases = JSON.parse((await AsyncStorage.getItem('onyx_hero_releases_v1'))!);
    expect(releases['movie/' + id].backdropPath).toBe(landscape);
    for (const key of [cacheKey, aliasKey, detailKey]) {
      const entry = JSON.parse((await AsyncStorage.getItem(key))!);
      expect(entry.data?.summary || entry).toMatchObject({backdrop: TMDB_IMAGES + '/w1280' + landscape,
        detailBackdrops: [TMDB_IMAGES + '/w1280' + landscape]});
    }
  } finally { api.mockRestore(); foreground.mockRestore(); }
}, 20000);

test.each(['mkv', 'zip'])('the series Hero opens Series Detail for a %s library', async format => {
  const vault = NativeModules.SecurityVault;
  const savedListing = vault.securePostDirectory.getMockImplementation();
  const savedArchive = vault.listZipMediaEntries.getMockImplementation();
  const folder = {name: 'Featured.Series.S01', id: 'featured-series', mimeType: 'application/vnd.google-apps.folder'};
  const episodes = [2, 1].map(n => ({name: 'Featured.Series.S01E0' + n + '.mkv', mimeType: 'video/x-matroska'}));
  const archive = {name: 'Featured.Series.S01.zip', id: 'featured-archive', size: 100, mimeType: 'application/zip'};
  vault.securePostDirectory.mockImplementation(async (path: string) => JSON.stringify({data: {
    files: path === '/0:/' ? [folder] : format === 'zip' ? [archive] : episodes,
  }}));
  vault.listZipMediaEntries.mockResolvedValue(JSON.stringify(episodes.map(f => ({...f, isZipEntry: true, link: 'local/' + f.name}))));
  try {
    await mount();
    await pressControl('featured_details');
    const screen = renderer.root.findByProps({testID: 'series-detail'});
    expect(renderedText(screen)).toContain('Start S1 E1');
    expect(screen.findByProps({focusId: 'fcard_1'})).toBeDefined();
    expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
    expect(vault.prepareArchivePlayback).not.toHaveBeenCalled();
    await pressControl('f_back');
    const page = jest.spyOn(require('../src/components/SeriesDetail'), 'SeriesDetail');
    try {
      await pressControl('featured_details');
      // Inspect the first render, before any listing promise or effect can run.
      const first = page.mock.calls[0][0] as any;
      expect(first.action.label).toContain('Start S1 E1');
      expect(first.episodes).toHaveLength(2);
      expect(first.busy).toBe(false);
      expect(page.mock.calls.some(([props]: any[]) => props.busy && !props.episodes.length)).toBe(false);
    } finally { page.mockRestore(); }
  } finally {
    vault.securePostDirectory.mockImplementation(savedListing);
    vault.listZipMediaEntries.mockImplementation(savedArchive);
  }
}, 20000);

test('Series Detail groups archive entry paths by season and plays the selected episode without reopening Search', async () => {
  const vault = NativeModules.SecurityVault;
  const previous = vault.securePostDirectory.getMockImplementation();
  const previousArchive = vault.listZipMediaEntries.getMockImplementation();
  const pack = {name: 'Harbor.S01-S02.zip', mimeType: 'application/zip', id: 'harbor-pack', size: 20480};
  const entry = (n: number) => ({name: 'E01.1080p.mkv', isZipEntry: true, archiveEntryPath: 'Season ' + n + '/E01.1080p.mkv',
    link: 'http://127.0.0.1/zip/harbor/s' + n + '/episode.mkv'});
  const filePath = '/0:/' + pack.name;
  const second = entry(2);
  await AsyncStorage.setItem('gdstream.userData.test-user.watchHistory', JSON.stringify([{
    fileName: second.name, filePath, mediaKey: JSON.stringify([filePath, second.archiveEntryPath]), isSeries: true,
    title: 'Harbor', mediaType: 'zip', archiveEntryPath: second.archiveEntryPath, durationMs: 600000, positionMs: 120000,
    progressPct: 20, updatedAt: 10,
  }]));
  vault.securePostDirectory.mockResolvedValue(JSON.stringify({data: {files: [pack]}}));
  vault.listZipMediaEntries.mockResolvedValue(JSON.stringify([second, entry(1)]));
  try {
    await mount();
    await pressControl('hdr_search');
    await Renderer.act(async () => renderer.root.findByType(TextInput).props.onChangeText('Harbor'));
    await Renderer.act(async () => { jest.advanceTimersByTime(250); });
    await pressControl('card_0');
    expect(renderedText(renderer.root.findByProps({focusId: 'series_start'}))).toContain('Continue S2 E1 • 8m left');
    expect(renderer.root.findByProps({focusId: 'fcard_0'}).props.accessibilityLabel).toContain('Episode details, S1 E1');
    await pressControl('f_season');
    await pressControl('season_opt_1');
    const row = renderer.root.findByProps({focusId: 'fcard_0'});
    expect(row.props.accessibilityLabel).toContain('Episode details, S2 E1');
    expect(row.findAll(node => StyleSheet.flatten(node.props.style)?.width === '20%').length).toBeGreaterThan(0);
    await pressControl('fcard_0');
    expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
    await pressControl('detail_play_btn');
    const playing = renderer.root.findByType('Video' as any);
    expect(playing.props.source.uri).toBe(second.link);
    const source = playing.props.source;
    const prepares = vault.prepareArchivePlayback.mock.calls.length;
    await pressControl('player_back');
    await settleDock();
    expect(renderer.root.findByProps({focusId: 'fcard_0'})).toBe(row);
    expect(renderer.root.findByProps({focusId: 'fcard_0'}).props.accessibilityLabel).toContain('S2 E1');
    await pressControl('fcard_0');
    await settleDock();
    expect(renderer.root.findAllByProps({focusId: 'detail_play_btn'})).toHaveLength(0);
    expect(renderer.root.findByType('Video' as any)).toBe(playing);
    expect(playing.props.source).toBe(source);
    expect(vault.prepareArchivePlayback).toHaveBeenCalledTimes(prepares);
  } finally {
    vault.securePostDirectory.mockImplementation(previous);
    vault.listZipMediaEntries.mockImplementation(previousArchive);
  }
}, 20000);

test('an open Details screen repairs an IMDb-only sequel and persists full TMDB credits across visits', async () => {
  const title = 'Mookuthi Amman 2', id = 987123;
  const file = {name: 'Mookuthi.Amman.2.2026.WEB-DL.mkv', id: 'regional-sequel', mimeType: 'video/x-matroska'};
  const key = metadataCacheKey(parseMediaFilename(file.name));
  await AsyncStorage.setItem(key, JSON.stringify({title, year: '2026', mediaType: 'movie', poster: '/fallback.jpg',
    cast: 'Nayanthara, Urvashi', overview: 'FEATURE • Starring: Nayanthara, Urvashi'}));
  const legacyKey = 'onyx_title_detail_v1_movie_' + id;
  await AsyncStorage.setItem(legacyKey, JSON.stringify({at: Date.now(), data: {cast: [], directors: [],
    creators: [], genres: [], recommendations: [], videos: []}}));
  NativeModules.SecurityVault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [file]}}));
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const api = jest.spyOn(require('../catalogRequests'), 'catalogJson').mockImplementation(async (...args: unknown[]) => {
    const url = String(args[0]);
    if (url.includes('/search/movie')) return {results: url.includes('&year=') ? [] : [{id, title, release_date: '2026-10-01', original_language: 'ta'}]};
    if (url.includes('append_to_response=credits')) {
      await pending;
      return {id, title, release_date: '2026-10-01', overview: 'The goddess returns to the village.', vote_average: 3,
        runtime: 144, backdrop_path: '/landscape.jpg', genres: [{id: 14, name: 'Fantasy'}, {id: 18, name: 'Drama'}, {id: 35, name: 'Comedy'}],
        credits: {crew: [{job: 'Director', name: 'Sundar C'}], cast: [{id: 1, name: 'Nayanthara', profile_path: '/cast-1.jpg'},
          {id: 2, name: 'Urvashi', profile_path: '/cast-2.jpg'}]}};
    }
    return {id};
  });
  try {
    await mount();
    expect(api.mock.calls.some(([url]) => String(url).includes('append_to_response=credits,images,release_dates,videos'))).toBe(true);
    await pressControl('card_0');
    await Renderer.act(async () => { jest.advanceTimersByTime(400); });
    expect(renderedText(renderer.toJSON())).not.toContain('FEATURE • Starring:');
    await Renderer.act(async () => finish());
    const assertDetails = () => {
      const ui = renderedText(renderer.toJSON());
      for (const value of ['The goddess returns to the village.', '3.0', '2h 24m', 'Sundar C', 'Fantasy, Drama, Comedy']) expect(ui).toContain(value);
      const uris = renderer.root.findAll(n => n.props.source?.uri).map(n => n.props.source.uri);
      expect(uris).toContain(TMDB_IMAGES + '/w185/cast-1.jpg');
    };
    assertDetails();
    await Renderer.act(async () => { await jest.advanceTimersByTimeAsync(100); });
    expect(JSON.parse((await AsyncStorage.getItem(key))!)).toMatchObject({tmdbId: id, rating: '3.0',
      overview: 'The goddess returns to the village.', backdrop: TMDB_IMAGES + '/w780/landscape.jpg'});
    await pressControl('detail_back_btn');
    await pressControl('card_0');
    await Renderer.act(async () => { jest.advanceTimersByTime(500); });
    assertDetails();
    expect(api.mock.calls.filter(([url]) => String(url).includes('append_to_response=credits'))).toHaveLength(1);
  } finally { finish(); api.mockRestore(); }
}, 20000);

test.each(['Details', 'Home Refresh'])('%s repairs a sparse TMDB record even with working backdrops and an active cooldown', async action => {
  const id = action === 'Details' ? 891001 : 891002;
  const title = 'Mookuthi Amman 2', name = 'Mookuthi.Amman.2.2026.WEB-DL.mkv';
  jest.setSystemTime(new Date('2026-12-06T12:00:00Z'));
  const key = metadataCacheKey(parseMediaFilename(name));
  const stills = ['https://image.tmdb.org/t/p/w1280/scene-one.jpg', 'https://image.tmdb.org/t/p/w1280/scene-two.jpg'];
  const sparse = {tmdbId: id, title, year: '2026', poster: '/poster.jpg', mediaType: 'movie', detailBackdrops: stills,
    cast: ['Nayanthara', 'Duniya Vijay'], overview: 'FEATURE • Starring: Nayanthara, Duniya Vijay',
    sparseDetails: true, detailsRefreshAfter: Date.now() + 86400000};
  const people = [{id: 1, name: 'Nayanthara', character: ''}, {id: 2, name: 'Duniya Vijay', character: ''}];
  const canonicalKey = 'onyx_title_detail_v1_movie_' + id;
  await AsyncStorage.setItem(key, JSON.stringify(sparse));
  await AsyncStorage.setItem(canonicalKey, JSON.stringify({at: Date.now(), data: {summary: sparse, cast: people,
    directors: [], creators: [], genres: [], videos: [], recommendations: []}}));
  const files = [{id: 'film', name, mimeType: 'video/x-matroska'}, ...Array.from({length: 7}, (_, i) => ({
    id: 'other' + i, name: 'Classic' + i + '.2005.mkv', mimeType: 'video/x-matroska',
  }))];
  for (const file of files.slice(1)) {
    await AsyncStorage.setItem(metadataCacheKey(parseMediaFilename(file.name)), JSON.stringify({title: file.id, year: '2005',
      tmdbId: 910000 + Number(file.id.slice(5)), mediaType: 'movie', poster: '/classic.jpg', backdrop: '/art.jpg', rating: '8.0'}));
  }
  const vault = NativeModules.SecurityVault;
  vault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  const listing = JSON.stringify({data: {files}});
  vault.securePostDirectory.mockResolvedValueOnce(listing);
  if (action === 'Home Refresh') vault.securePostDirectory.mockResolvedValueOnce(listing);
  const foreground = jest.spyOn(require('../LoadingAnimations'), 'useIsAppActive').mockReturnValue(true);
  let live = false;
  const api = jest.spyOn(require('../catalogRequests'), 'catalogJson').mockImplementation(async (...args: unknown[]) => {
    const url = String(args[0]);
    if (!url.includes('/movie/' + id + '?') || !url.includes('append_to_response=credits')) return {};
    if (!live) throw new Error('offline during launch');
    return {id, title, release_date: '2026-11-06', vote_average: 3, overview: 'A goddess returns.', runtime: 144,
      genres: [{id: 14, name: 'Fantasy'}, {id: 18, name: 'Drama'}], release_dates: {results: [
        {iso_3166_1: 'IN', release_dates: [{type: 3, certification: 'U'}]}]},
      credits: {crew: [{job: 'Director', name: 'Sundar C'}], cast: ['Nayanthara', 'Urvashi', 'Regena Cassandrra'].map((name, i) =>
        ({id: i + 10, name, profile_path: '/person-' + (i + 1) + '.jpg'}))}};
  });
  try {
    const cards = () => renderer.root.findByType(require('../src/components/StudioRails').HeroCarousel).props.cards as {title: string; rating: number}[];
    await mount();
    expect(cards()[0]).toMatchObject({title, rating: 0});
    const card = () => renderer.root.findByProps({focusId: 'card_' + renderer.root.findAllByType(FlatList)[0].props.data.findIndex((f: any) => f.id === 'film')});
    const open = () => pressControl(card().props.focusId);
    live = true;
    api.mockClear();
    if (action === 'Details') await open();
    else await refreshFromHub();
    await Renderer.act(async () => { jest.advanceTimersByTime(600); });
    expect(api.mock.calls.filter(([url]) => String(url).includes('/movie/' + id + '?') && String(url).includes('append_to_response=credits'))).toHaveLength(1);
    const healed = JSON.parse((await AsyncStorage.getItem(key))!);
    expect(healed).toMatchObject({tmdbId: id, overview: 'A goddess returns.', rating: '3.0',
      runtimeMinutes: 144, director: 'Sundar C', certification: 'U', cast: [{profileUrl: expect.stringContaining('/person-1.jpg')},
        {profileUrl: expect.stringContaining('/person-2.jpg')}, {profileUrl: expect.stringContaining('/person-3.jpg')}]});
    if (action === 'Home Refresh') {
      await open();
      await Renderer.act(async () => { jest.advanceTimersByTime(20); });
    }
    expect(renderer.root.findByType(DetailBackdrops).props.stills).toEqual(stills);
    const ui = renderedText(renderer.toJSON());
    for (const value of ['★ 3.0', 'A goddess returns.', 'Sundar C', '2h 24m', 'Fantasy, Drama', 'Urvashi', 'Regena Cassandrra']) expect(ui).toContain(value);
    expect(ui).not.toContain('FEATURE • Starring:');
    expect(ui).not.toContain('Duniya Vijay');
    expect(renderer.root.findAll(n => n.props.source?.uri?.endsWith('/person-1.jpg')).length).toBeGreaterThan(0);
    await pressControl('detail_back_btn');
    expect(renderedText(card())).toContain('★ 3.0');
    expect(cards().find(c => c.title === title)).toMatchObject({rating: 3, certification: 'U'});
  } finally { foreground.mockRestore(); api.mockRestore(); }
}, 30000);

test('Home and Search open an owned movie collection, pause Hero, sort parts, and return from Details', async () => {
  const folder = {name: 'Vijay Hits', mimeType: 'folder', id: 'hits'};
  const files = ['Harbour.2011', 'Tide.2003', 'Storm.2017', 'Voyage.2006', 'Coral.2007'].map((stem, i) => {
    const [title, year] = stem.split('.');
    return {name: stem + '.2160p.mkv', id: 'owned-' + i, metadata: {title, year, poster: '/' + title + '.jpg', backdrop: '/' + title + '-wide.jpg'}};
  });
  for (const file of files) await AsyncStorage.setItem(metadataCacheKey(parseMediaFilename(file.name)), JSON.stringify(file.metadata));
  const listing = NativeModules.SecurityVault.securePostDirectory;
  const original = listing.getMockImplementation();
  listing.mockReset().mockImplementation(async (p: string) => JSON.stringify({data: {files: p === '/0:/' ? [folder] : files}}));
  const hero = () => renderer.root.findByType(HeroCarousel).props.active;
  try {
    await mount();
    const card = renderer.root.findByProps({focusId: 'card_0'});
    expect(card.findByProps({testID: 'collection-collage'}).findAllByType(require('react-native').Image)).toHaveLength(4);
    expect(card.findByType(MicroPill).props.label).toBe('5 Movies');
    expect(hero()).toBe(true);
    await pressControl('card_0');
    const page = () => renderer.root.findByProps({testID: 'movie-collection'});
    const parts = () => page().findByType(FlatList).props.data.map((m: any) => m.year);
    expect(parts()).toEqual(['2003', '2006', '2007', '2011', '2017']);
    expect(hero()).toBe(false);
    await pressControl('collection_sort');
    expect(parts()).toEqual(['2017', '2011', '2007', '2006', '2003']);
    await pressControl('collection_start');
    expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBeDefined();
    await pressControl('detail_play_btn');
    const player = renderer.root.findByType('Video' as any);
    expect(player.props.source.uri).toContain('/Vijay%20Hits/Tide.2003.2160p.mkv');
    await Renderer.act(async () => player.props.onLoad({duration: 7200}));
    await Renderer.act(async () => player.props.onEnd());
    await pressControl('detail_back_btn');
    expect(parts()[0]).toBe('2017');
    expect(renderedText(page().findByProps({focusId: 'collection_start'}).findAllByType(Text).map(n => n.props.children)))
      .toBe('Play Next • Part 2');
    await pressControl('f_back');
    expect(hero()).toBe(true);
    await pressControl('hdr_search');
    await Renderer.act(async () => renderer.root.findByType(TextInput).props.onChangeText('Vijay'));
    await Renderer.act(async () => { jest.advanceTimersByTime(250); });
    await pressControl('card_0');
    expect(parts()).toHaveLength(5);
    await pressControl('f_back');
    expect(renderer.root.findByType(TextInput).props.value).toBe('Vijay');
  } finally { listing.mockImplementation(original); }
}, 30000);

test('scrolling a collection masks the entire status bar and Back row before the movies reach it', async () => {
  const name = 'Pirates of the Caribbean Collection';
  const listing = NativeModules.SecurityVault.securePostDirectory;
  const original = listing.getMockImplementation();
  listing.mockReset().mockImplementation(async (p: string) => JSON.stringify({data: {files: p === '/0:/'
    ? [{name, mimeType: 'folder'}] : [{name: 'Pirates.2003.mkv'}, {name: 'Pirates.2006.mkv'}]}}));
  const statusBar = jest.replaceProperty(StatusBar, 'currentHeight', 32);
  // The test renderer delivers scroll events in JS. Verify the actual binding requests the native driver.
  const event = Animated.event;
  const binding = jest.spyOn(Animated, 'event').mockImplementation((mapping, config) => event(mapping, {...config, useNativeDriver: false}));
  try {
    await mount();
    await pressControl('card_0');
    const viewport = renderer.root.findByProps({testID: 'collection-viewport'});
    const page = viewport.findByProps({testID: 'movie-collection'});
    expect(StyleSheet.flatten(viewport.props.style)).toMatchObject(StyleSheet.absoluteFill);
    await Renderer.act(async () => page.props.onChange({insets: {top: 38, left: 0, right: 0, bottom: 0}}));
    const header = page.findByProps({testID: 'collection-sticky-header'});
    const headerStyle = StyleSheet.flatten(header.props.style);
    expect(headerStyle).toMatchObject({position: 'absolute', top: 0, left: 0, right: 0});
    expect(headerStyle.zIndex).toBeGreaterThan(0);
    expect(headerStyle.elevation).toBeGreaterThan(0);
    const title = header.findByType(Animated.Text);
    const row = title.parent!;
    expect(title.props).toMatchObject({children: name, numberOfLines: 1, ellipsizeMode: 'tail'});
    expect(row.findByProps({focusId: 'f_back'})).toBeDefined();
    expect(StyleSheet.flatten(row.props.style)).toMatchObject({marginTop: 38, height: 56, alignItems: 'center'});
    const surface = () => StyleSheet.flatten(header.findByProps({testID: 'collection-header-backdrop'}).props.style);
    expect(surface()).toMatchObject({...StyleSheet.absoluteFill, backgroundColor: '#0B0B0F',
      borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(255,255,255,0.08)'});
    const opacity = () => typeof surface().opacity === 'number' ? surface().opacity : surface().opacity.__getValue();
    const list = page.findByType(FlatList);
    expect(binding).toHaveBeenCalledWith([{nativeEvent: {contentOffset: {y: expect.any(Animated.Value)}}}], expect.objectContaining({useNativeDriver: true}));
    const scrollTo = (y: number) => Renderer.act(async () => list.props.onScroll({nativeEvent: {contentOffset: {x: 0, y}}}));
    const heroTitle = page.findByProps({accessibilityRole: 'header', children: name});
    const heroHeight = StyleSheet.flatten(heroTitle.parent!.props.style).height;
    const overlap = heroHeight - (38 + 56);
    expect(opacity()).toBe(0);
    await scrollTo(overlap * 0.8);
    expect(opacity()).toBeGreaterThan(0);
    expect(opacity()).toBeLessThan(1);
    await scrollTo(overlap);
    expect(opacity()).toBe(1);
    await scrollTo(heroHeight + 500);
    expect(opacity()).toBe(1);
    await scrollTo(0);
    expect(opacity()).toBe(0);
  } finally { binding.mockRestore(); statusBar.restore(); listing.mockImplementation(original); }
}, 30000);

test('an official collection can open before Drive responds and episode evidence wins when the listing arrives', async () => {
  const title = 'Tales of the Sea';
  const folder = {id: 'tales', name: title, mimeType: 'folder'};
  NativeModules.SecurityVault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  const listing = NativeModules.SecurityVault.securePostDirectory;
  const original = listing.getMockImplementation();
  let finish!: (json: string) => void;
  const children = new Promise<string>(resolve => { finish = resolve; });
  listing.mockReset().mockImplementation((path: string) => path === '/0:/' ? Promise.resolve(JSON.stringify({data: {files: [folder]}})) : children);
  const match = {id: 17003, name: title + ' Collection', poster_path: '/official.jpg', backdrop_path: '/sea.jpg'};
  const api = jest.spyOn(require('../catalogRequests'), 'catalogJson').mockImplementation(async (...args: unknown[]) =>
    String(args[0]).includes('/search/collection?') ? {results: [match]} :
    String(args[0]).endsWith('/collection/17003') ? {...match, overview: 'Voyages across the sea.'} : {results: []});
  try {
    await mount();
    const card = renderer.root.findByProps({focusId: 'card_0'});
    expect(card.findAll(node => node.props.source?.uri?.endsWith('/w342/official.jpg')).length).toBeGreaterThan(0);
    await pressControl('card_0');
    const page = renderer.root.findByProps({testID: 'movie-collection'});
    expect(page.findAllByType(Text).some(node => node.props.children === 'Voyages across the sea.')).toBe(true);
    const {width, height} = Dimensions.get('window');
    const size = Math.min(width, height) >= 600 || require('react-native').Platform.isTV ? 'w1280' : 'w780';
    expect(page.findAll(node => node.props.source?.uri?.endsWith('/' + size + '/sea.jpg')).length).toBeGreaterThan(0);
    await Renderer.act(async () => finish(JSON.stringify({data: {files: [{name: 'Tales.S01E01.mkv'}]}})));
    expect(renderer.root.findAllByProps({testID: 'movie-collection'})).toHaveLength(0);
    expect(renderer.root.findByProps({focusId: 'fcard_0'})).toBeDefined();
  } finally { listing.mockImplementation(original); api.mockRestore(); }
}, 30000);

test('Back from an archive in a nested movie directory returns to the collection that opened it', async () => {
  const parent = '/0:/Voyages/';
  const folder = (name: string) => ({name, mimeType: 'folder'});
  const movie = {name: 'East.2001.mkv', metadata: {title: 'East', year: '2001', poster: '/east.jpg'}};
  const archive = {name: 'West.2004.zip', metadata: {title: 'West', year: '2004', poster: '/west.jpg'}};
  for (const item of [movie, archive]) await AsyncStorage.setItem(metadataCacheKey(parseMediaFilename(item.name)), JSON.stringify(item.metadata));
  const vault = NativeModules.SecurityVault;
  const original = vault.securePostDirectory.getMockImplementation();
  vault.securePostDirectory.mockReset().mockImplementation(async (p: string) => JSON.stringify({data: {
    files: p === '/0:/' ? [folder('Voyages')] : p === parent ? [movie, folder('Restorations')] : [archive],
  }}));
  vault.listZipMediaEntries.mockResolvedValueOnce(JSON.stringify([{name: 'West.2004.mkv', size: '1024', isZipEntry: true,
    link: 'http://127.0.0.1/zip/collection/west.mkv', archiveFormat: 'ZIP', mimeType: 'video/x-matroska'}]));
  try {
    await mount();
    await pressControl('card_0');
    const parts = () => renderer.root.findByProps({testID: 'movie-collection'}).findByType(FlatList).props.data;
    expect(parts().map((part: any) => part.file._parentPath)).toEqual([parent, parent + 'Restorations/']);
    await pressControl('fcard_1');
    expect(renderer.root.findAllByProps({testID: 'movie-collection'})).toHaveLength(0);
    expect(vault.listZipMediaEntries.mock.calls.some(([url]: [string]) => url.includes('/Voyages/Restorations/West.2004.zip'))).toBe(true);
    await pressControl('f_back');
    expect(parts().map((part: any) => part.title)).toEqual(['East', 'West']);
  } finally { vault.securePostDirectory.mockImplementation(original); }
}, 30000);

test('Drive starts alongside the summary cache and the first nonempty grid already has its saved posters', async () => {
  const files = ['Aster', 'Birch'].map(title => ({id: title, name: title + '.2026.mkv', mimeType: 'video/x-matroska'}));
  const keys = files.map(file => metadataCacheKey(parseMediaFilename(file.name)));
  for (const [index, file] of files.entries()) {
    await AsyncStorage.setItem(keys[index], JSON.stringify({title: file.id, tmdbId: 310040 + index,
      mediaType: 'movie', rating: '7.1', poster: 'https://image.tmdb.org/t/p/original/' + file.id + '.jpg'}));
  }
  const storage = jest.mocked(AsyncStorage.getMany);
  const original = storage.getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  storage.mockImplementation(async names => {
    if (names.includes(keys[0])) await gate;
    return original(names);
  });
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  const posters = files.map(file => TMDB_IMAGES + '/w342/' + file.id + '.jpg').sort();
  const frames: string[][] = [];
  try {
    await mount(() => {
      const cells = renderer.root.findAll(n => typeof n.props.focusId === 'string' && /^card_[01]$/.test(n.props.focusId));
      if (cells.length) frames.push([...new Set(cells.flatMap(n => n.findAll(c => posters.includes(c.props.source?.uri))
        .map(c => c.props.source.uri as string)))].sort());
    });
    expect(NativeModules.SecurityVault.securePostDirectory).toHaveBeenCalled();
    expect(frames).toEqual([]);
    await Renderer.act(async () => release());
    expect(frames[0]).toEqual(posters);
    expect(storage.mock.calls.filter(([names]) => names.includes(keys[0]))).toHaveLength(1);
    expect(jest.mocked(AsyncStorage.getItem).mock.calls.some(([key]) => keys.includes(key))).toBe(false);
  } finally { release(); storage.mockImplementation(original); }
}, 20000);

test('Refresh retains a complete poster and retries the missing title; the matched poster is warmed before credits finish', async () => {
  const known = {name: 'Orchid.2026.mkv', id: 'orchid', mimeType: 'video/x-matroska'};
  const missing = {name: 'Juniper.2026.mkv', id: 'juniper', mimeType: 'video/x-matroska'};
  const complete = {tmdbId: 820319, mediaType: 'movie', title: 'Orchid', year: '2026', poster: '/orchid.jpg',
    director: 'Director', overview: 'A film.', rating: '7.5', cast: [{name: 'Actor', profileUrl: '/actor.jpg'}],
    detailsFetchedAt: Date.now(), detailsRefreshAfter: Date.now() + 86400000};
  await AsyncStorage.setItem(metadataCacheKey(parseMediaFilename(known.name)), JSON.stringify(complete));
  const listing = JSON.stringify({data: {files: [known, missing]}});
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(listing).mockResolvedValueOnce(listing);
  NativeModules.SecurityVault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  const warm = jest.spyOn(require('react-native').Image, 'prefetch').mockResolvedValue(true);
  const foreground = jest.spyOn(require('../LoadingAnimations'), 'useIsAppActive').mockReturnValue(true);
  let live = false, finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  const api = jest.spyOn(require('../catalogRequests'), 'catalogJson').mockImplementation(async (...args: unknown[]) => {
    const url = String(args[0]);
    if (url.includes('/search/movie') && url.includes('Juniper')) return {results: live
      ? [{id: 820320, title: 'Juniper', release_date: '2026-01-01', poster_path: '/juniper.jpg'}] : []};
    if (url.includes('/movie/820320?') && url.includes('append_to_response=credits')) {
      await waiting;
      return {id: 820320, title: 'Juniper', poster_path: '/juniper.jpg', credits: {cast: []}};
    }
    return {};
  });
  try {
    await mount();
    const sources = () => renderer.root.findAll(n => !!n.props.source?.uri).map(n => n.props.source.uri);
    expect(sources()).toContain(TMDB_IMAGES + '/w342/orchid.jpg');
    live = true;
    api.mockClear();
    await refreshFromHub();
    await Renderer.act(async () => { await jest.advanceTimersByTimeAsync(110); });
    expect(sources()).toEqual(expect.arrayContaining([TMDB_IMAGES + '/w342/orchid.jpg', TMDB_IMAGES + '/w342/juniper.jpg']));
    expect(warm).toHaveBeenCalledWith(TMDB_IMAGES + '/w342/juniper.jpg');
    const calls = api.mock.calls.map(([url]) => String(url));
    expect(calls.some(url => url.includes('/movie/820320?') && url.includes('append_to_response=credits'))).toBe(true);
    expect(calls.some(url => url.includes('query=Orchid') || (url.includes('/movie/820319?') && url.includes('append_to_response=credits')))).toBe(false);
  } finally {
    await Renderer.act(async () => finish());
    api.mockRestore(); foreground.mockRestore(); warm.mockRestore();
  }
}, 20000);

test('Search moves its visible matches ahead of unstarted Home lookups', async () => {
  const files = Array.from({length: 32}, (_, index) => ({
    name: (index === 0 ? 'AsterTarget' : 'Film' + index) + '.2026.mkv', id: 'title-' + index,
    mimeType: 'video/x-matroska', modifiedTime: new Date(2026, 0, index + 1).toISOString(),
  }));
  const vault = NativeModules.SecurityVault;
  vault.getVaultConfig.mockResolvedValueOnce({baseUrl: 'https://library'});
  vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started: string[] = [];
  const resolve = jest.spyOn(require('../src/components/titleDiscovery'), 'resolveTitleMetadata').mockImplementation(async (...args: unknown[]) => {
    started.push(String(args[2])); await gate;
  });
  try {
    await mount();
    expect(started).toHaveLength(8);
    expect(started).not.toContain('AsterTarget');
    await pressControl('hdr_search');
    await Renderer.act(async () => renderer.root.findByType(TextInput).props.onChangeText('AsterTarget'));
    await Renderer.act(async () => { await jest.advanceTimersByTimeAsync(180); });
    expect(started[8]).toBe('AsterTarget');
  } finally {
    await Renderer.act(async () => release());
    resolve.mockRestore();
  }
}, 20000);

test('switching profiles swaps the visible Home history and My List without reopening the Drive index', async () => {
  const context = require('../src/profiles/ProfileContext') as typeof import('../src/profiles/ProfileContext');
  const original = context.useProfiles;
  let store!: ReturnType<typeof original>['store'];
  const hook = jest.spyOn(context,'useProfiles').mockImplementation(()=>{
    const value = original();
    store = value.store;
    return value;
  });
  try {
    await mount();
    const listing = NativeModules.SecurityVault.securePostDirectory;
    const before = listing.mock.calls.length;
    let first!: string, second!: string;
    await Renderer.act(async () => { first=await store.createProfile('Profile A'); second=await store.createProfile('Profile B'); });
    await Renderer.act(async () => {
      store.updateRows(first,{myList:[{mediaKey:'Example.2009.iso',updatedAt:123,deleted:false,reaction:'Loved'}],
        continueWatching:[{mediaKey:'movie',updatedAt:123,fileName:'Example.2009.iso',filePath:'/0:/Example.2009.iso',
          mediaType:'bluray_iso',positionMs:30000,durationMs:100000,progressPct:30,title:'Movie',sourceSize:0,
          streamUrl:'',archiveEntryName:'',archiveEntryPath:'',selectedTitleId:'',playlistId:'',vobGroup:'',
          posterUrl:'',backdropUrl:'',isSeries:false,episodeLabel:''}]});
    });
    const historyCards=()=>renderer.root.findAllByProps({focusId:'cw_play_0'});
    expect(historyCards().length).toBeGreaterThan(0);
    await Renderer.act(async()=>store.switchActiveProfile(second));
    expect(historyCards()).toHaveLength(0);
    await pressControl('dock_watchlist');
    const grid=()=>renderer.root.findAllByType(FlatList)[0].props.data.map((item:any)=>item.name);
    expect(grid()).not.toContain('Example.2009.iso');
    await Renderer.act(async()=>store.switchActiveProfile(first));
    expect(grid()).toContain('Example.2009.iso');
    expect(listing.mock.calls.length).toBe(before);

    await pressControl('dock_all');
    listing.mockResolvedValueOnce(JSON.stringify({listingComplete: true, data: {files: [
      {name: 'Replacement.mkv', mimeType: 'video/x-matroska'},
    ]}}));
    await refreshFromHub();
    expect(historyCards()).toHaveLength(0);
    expect(store.getSnapshot().activeProfile?.continueWatching).toContainEqual(
      expect.objectContaining({mediaKey: 'movie', deleted: true}));
    await Renderer.act(async () => store.switchActiveProfile(second));
    await Renderer.act(async () => store.switchActiveProfile(first));
    expect(historyCards()).toHaveLength(0);
  } finally { hook.mockRestore(); }
});

test('launch picker keeps the measured inert brand after docking alongside Manage without Home actions', async () => {
  const moduleName = '../src/profiles/ui/ProfileExperience';
  const real = jest.requireActual<typeof import('../src/profiles/ui/ProfileExperience')>(moduleName);
  const gate = jest.spyOn(require('../src/profiles/ui/ProfileExperience'), 'ProfileExperience').mockImplementation(real.ProfileExperience as any);
  const {ProfileStore} = require('../src/profiles/profileStorage') as typeof import('../src/profiles/profileStorage');
  const initial = new ProfileStore('test-user', () => undefined);
  try {
    await initial.createProfile('Jules');
    await initial.createProfile('Kai');
    await initial.flush();
    initial.close();
    const target = React.createRef<React.ComponentRef<typeof View>>();
    const app = (hidden: boolean) => <HomeLogoDestination.Provider value={{target, hidden}}>
      <AuthenticatedApp uid="test-user" homeVisible={!hidden} onLogout={jest.fn()}/>
    </HomeLogoDestination.Provider>;
    await Renderer.act(async () => { renderer = Renderer.create(app(true)); });
    const logo = () => renderer.root.findByProps({testID: 'home-header-logo'});
    const measured = logo();
    expect(measured.props.style.opacity).toBe(0);
    expect(measured.instance.measureInWindow).toBeDefined();
    expect(renderer.root.findAllByProps({testID: 'profile-picker-overlay'})).toHaveLength(0);
    await Renderer.act(async () => renderer.update(app(false)));
    expect(logo()).toBe(measured);
    expect(logo().props.style.opacity).toBe(1);
    expect(logo().parent!.parent!.props.pointerEvents).toBe('none');
    expect(StyleSheet.flatten(logo().parent!.parent!.props.style)).toMatchObject({
      paddingHorizontal: homeHeaderInset, paddingTop: homeHeaderTop,
    });
    const page = renderer.root.findByProps({testID: 'profile-page'});
    expect(StyleSheet.flatten(page.props.style).backgroundColor).toBe('transparent');
    expect(renderedText(page)).toContain("Who's Watching?");
    expect(page.findByProps({accessibilityLabel: 'Manage'})).toBeDefined();
    expect(page.findAllByProps({accessibilityLabel: 'Back'})).toHaveLength(0);
    for (const focusId of ['hdr_brand', 'hdr_search', 'hdr_dl', 'hdr_view', 'hdr_profile']) {
      expect(renderer.root.findAllByProps({focusId})).toHaveLength(0);
    }
  } finally { gate.mockRestore(); }
});

test('holding Select on the focused TV avatar switches directly and consumes the release click', async () => {
  const tv = jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
  const openProfiles = jest.fn();
  const gate = jest.spyOn(require('../src/profiles/ui/ProfileExperience'), 'ProfileExperience')
    .mockImplementation((props: any) => props.children({covered: false, openProfiles}));
  try {
    await mount();
    const avatar = () => renderer.root.findByProps({focusId: 'hdr_profile'});
    const key = (eventKeyAction: number) => DeviceEventEmitter.emit('onHWKeyEvent', {eventType: 'select', eventKeyAction});
    await Renderer.act(async () => avatar().props.onFocus());
    await Renderer.act(async () => { key(0); jest.advanceTimersByTime(150); key(0); jest.advanceTimersByTime(200); key(1); });
    expect(openProfiles).toHaveBeenCalledWith(false);
    expect(openProfiles).toHaveBeenCalledTimes(1);
    await pressControl('hdr_profile');
    expect(renderer.root.findAllByProps({testID: 'profile-hub'})).toHaveLength(0);
    await Renderer.act(async () => { key(0); key(1); jest.advanceTimersByTime(400); });
    await pressControl('hdr_profile');
    expect(renderer.root.findByProps({testID: 'profile-hub'})).toBeDefined();
    expect(openProfiles).toHaveBeenCalledTimes(1);
  } finally { gate.mockRestore(); tv.mockRestore(); }
}, 20000);

test('Profile Hub switches profiles through the live picker and directly without remounting the bottom bar or reloading Drive', async () => {
  const moduleName = '../src/profiles/ui/ProfileExperience';
  const real = jest.requireActual<typeof import('../src/profiles/ui/ProfileExperience')>(moduleName);
  const gate = jest.spyOn(require('../src/profiles/ui/ProfileExperience'), 'ProfileExperience').mockImplementation(real.ProfileExperience as any);
  const {ProfileStore} = require('../src/profiles/profileStorage') as typeof import('../src/profiles/profileStorage');
  const initial = new ProfileStore('test-user', () => undefined);
  try {
    await initial.createProfile('Jules');
    await initial.createProfile('Kai');
    await initial.setRememberLastProfile(true);
    await initial.flush();
    initial.close();
    await mount();
    const dock = renderer.root.findByProps({testID:'liquid-bottom-bar'});
    const driveReads = NativeModules.SecurityVault.securePostDirectory.mock.calls.length;
    const avatar = renderer.root.findByProps({testID: 'header-avatar'});
    const host = renderer.root.findByProps({focusId: 'hdr_profile'})
      .find(node => typeof node.type === 'string' && !!node.props.onResponderGrant);
    const event = {persist: () => {}, currentTarget: {measure: jest.fn()}, nativeEvent: {pageX: 12, pageY: 25}};
    NativeModules.OnyxHaptics.tick.mockClear();
    await Renderer.act(async () => { host.props.onResponderGrant(event); jest.advanceTimersByTime(349); });
    expect(renderer.root.findAllByProps({testID: 'profile-picker-overlay'})).toHaveLength(0);
    await Renderer.act(async () => jest.advanceTimersByTime(1));
    expect(NativeModules.OnyxHaptics.tick).toHaveBeenCalledTimes(1);
    const picker = renderer.root.findByProps({testID: 'profile-picker-overlay'});
    expect(renderedText(picker)).toContain("Who's Watching?");
    expect(picker.findByProps({accessibilityLabel: 'Manage'})).toBeDefined();
    expect(renderer.root.findByProps({testID: 'home-header-logo'}).props.style.opacity).toBe(0);
    await Renderer.act(async () => host.props.onResponderRelease(event));
    expect(renderer.root.findAllByProps({testID: 'profile-hub'})).toHaveLength(0);
    await Renderer.act(async () => picker.findByProps({accessibilityLabel: 'Back'}).props.onPress());
    expect(renderer.root.findByProps({testID: 'header-avatar'})).toBe(avatar);
    await tapPoster('hdr_profile');
    expect(renderer.root.findByProps({testID: 'profile-hub'})).toBeDefined();
    expect(renderer.root.findByProps({accessibilityLabel: 'Jules'}).props.accessibilityState.selected).toBe(true);
    await Renderer.act(async () => renderer.root.findByProps({accessibilityLabel: 'Manage'}).props.onPress());
    await Renderer.act(async () => renderer.root.findByProps({accessibilityLabel: 'Done'}).props.onPress());
    await Renderer.act(async()=>jest.advanceTimersByTime(1500));
    expect(renderer.root.findByProps({testID: 'home-header-logo'}).props.style.opacity).toBe(0);
    await Renderer.act(async()=>renderer.root.findByProps({accessibilityLabel:'Kai'}).props.onPress());
    await Renderer.act(async()=>jest.advanceTimersByTime(1000));
    expect(renderer.root.findByProps({testID:'liquid-bottom-bar'})).toBe(dock);
    await pressControl('hdr_search');
    await Renderer.act(async () => renderer.root.findByType(TextInput).props.onChangeText('missing title'));
    await Renderer.act(async () => jest.advanceTimersByTime(200));
    await pressControl('hdr_profile');
    expect(renderer.root.findByProps({accessibilityLabel: 'Kai'}).props.accessibilityState.selected).toBe(true);
    await Renderer.act(async () => renderer.root.findByProps({accessibilityLabel: 'Jules'}).props.onPress());
    await Renderer.act(async () => jest.advanceTimersByTime(1200));
    expect(renderer.root.findAllByType(TextInput)).toHaveLength(0);
    expect(renderer.root.findByProps({focusId:'hdr_search'}).props.accessibilityState.expanded).toBe(false);
    await tapPoster('card_0');
    expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBeTruthy();
    await pressControl('detail_back_btn');
    await pressControl('hdr_profile');
    expect(renderer.root.findByProps({accessibilityLabel: 'Jules'}).props.accessibilityState.selected).toBe(true);
    expect(NativeModules.SecurityVault.securePostDirectory).toHaveBeenCalledTimes(driveReads);
  } finally {initial.close();gate.mockRestore();}
});

test('mobile Search stays over the ambient Hero, fades its glow for results and clears three-button navigation', async () => {
  const files = ['First', 'Second'].map((title, index) => ({
    id: 'art-' + index, name: title + '.2026.mkv', mimeType: 'video/x-matroska',
    metadata: {title, backdrop: 'https://art.example/' + index + '.jpg'},
  }));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  await mount();
  const get = (testID: string) => renderer.root.findByProps({testID});
  const style = (id: string) => StyleSheet.flatten(get(id).props.style);
  const listPadding = () => StyleSheet.flatten(renderer.root.findAllByType(FlashList)
    .find(n => !n.props.horizontal)!.props.contentContainerStyle).paddingBottom;
  const frame = get('hero-ambient-frame');
  for (const bottom of [16, 48]) {
    await Renderer.act(async () => renderer.root.findByType(SafeAreaListener).props.onChange({
      frame: {x: 0, y: 0, width: 360, height: 800}, insets: {bottom, top: 28, left: 0, right: 0},
    }));
    expect(style('home-navigation').bottom).toBe(bottom + 8);
    expect(get('dock-scrim').props.pointerEvents).toBe('none');
    expect(style('dock-scrim')).toMatchObject({bottom: 0, height: bottom + 48});
    expect(listPadding()).toBe(bottom + 72);
  }
  await pressControl('hdr_search');
  expect(get('hero-ambient-frame')).toBe(frame);
  expect(style('hero-ambient-frame').paddingTop).toBeGreaterThan(0);
  expect(style('catalog-header-frost').opacity.__getValue()).toBe(0);
  expect(style('search-glass').backgroundColor).toBeUndefined();
  expect(get('search-glass').findByType(GlassSurface)).toBeDefined();
  expect(listPadding()).toBeGreaterThan(48);
  const timing = jest.spyOn(Animated, 'timing');
  try {
    const query = async (text: string) => {
      await Renderer.act(async () => renderer.root.findByType(TextInput).props.onChangeText(text));
      await Renderer.act(async () => jest.advanceTimersByTime(250));
    };
    const fade = style('hero-ambient-visibility').opacity;
    await query('First');
    expect(renderer.root.findAllByProps({testID: 'home-hero-viewport'})).toHaveLength(0);
    expect(timing).toHaveBeenCalledWith(fade, expect.objectContaining({toValue: 0, useNativeDriver: true}));
    await query('');
    expect(get('hero-ambient-frame')).toBe(frame);
    expect(timing).toHaveBeenCalledWith(fade, expect.objectContaining({toValue: 1, useNativeDriver: true}));
    await pressControl('search_close');
    expect(get('hero-ambient-frame')).toBe(frame);
  } finally { timing.mockRestore(); }
});

test('portrait settings use a compact four-tab sheet with separate audio and subtitle lists', async () => {
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {
    files: [{id: 'audio', name: 'Film.2025.mkv', mimeType: 'video/x-matroska'}],
  }}));
  await mount();
  await pressControl('card_0');
  await pressControl('detail_play_btn');
  const video = renderer.root.findByType('Video' as any);
  const audioTracks = ['ta', 'hi', 'en', 'ml', 'kn', 'te'].map((language, index) => ({
    index, language, type: 'audio/ac3', channelCount: 6, bitrate: 640000,
  }));
  await Renderer.act(async () => {
    await video.props.onLoad({duration: 600, audioTracks, textTracks: [{language: 'en', type: 'application/x-subrip'}]});
    video.props.onBuffer({isBuffering: false});
  });
  await firstFrame();
  await pressControl('player_settings');
  const sheet = renderer.root.findByProps({testID: 'portrait-settings'});
  const style = StyleSheet.flatten(sheet.props.style);
  expect(style).toMatchObject({bottom: 0, maxHeight: '48%', borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: '#14161D'});
  expect(style.height).toBeCloseTo(Dimensions.get('window').height * 0.45);
  expect(renderedText(sheet.findByProps({accessibilityRole: 'header'}))).toBe('Settings');
  const tabs = sheet.findByProps({accessibilityRole: 'tablist'});
  expect(StyleSheet.flatten(tabs.props.style)).toMatchObject({flexDirection: 'row', flexWrap: 'nowrap'});
  expect(tabs.findAll(n => n.props.focusId?.startsWith('studio_tab_')).map(n => renderedText(n).trim()))
    .toEqual(['Audio', 'Subtitles', 'Sound & Sync', 'Speed']);
  await Renderer.act(async () => { tabs.props.onLayout({nativeEvent: {layout: {width: 320}}}); });
  expect(StyleSheet.flatten(tabs.findByProps({testID: 'settings-tab-indicator'}).props.style)).toMatchObject({width: 80, height: 2});
  expect(sheet.findByProps({focusId: 'player_panel_close'})).toBeTruthy();
  const list = () => sheet.findByType(ScrollView);
  expect(list().props.horizontal).toBeFalsy();
  expect(StyleSheet.flatten(list().props.contentContainerStyle).paddingBottom).toBeGreaterThanOrEqual(24);
  expect(renderedText(list())).toMatch(/Tamil.*Telugu.*640k.*Load External Audio File/);
  expect(renderedText(list())).not.toContain('English • SRT');
  await pressControl('studio_tab_subtitles');
  expect(renderedText(list())).toMatch(/Off.*English • SRT.*Load External Subtitle/);
  expect(renderedText(list())).not.toContain('Telugu');
  await pressControl('studio_tab_sound');
  expect(sheet.findByProps({accessibilityLabel: 'Increase Sound Boost'})).toBeTruthy();
  await pressControl('studio_tab_speed');
  expect(renderedText(list())).toContain('1.25x');
  await pressControl('studio_tab_audio');
  expect(renderedText(list())).toContain('Telugu');
  await Renderer.act(async () => renderer.root.findByProps({testID: 'portrait-scrim'}).props.onPress());
  await Renderer.act(async () => { jest.advanceTimersByTime(250); });
  expect(renderer.root.findAllByProps({testID: 'portrait-settings'})).toHaveLength(0);
  expect(renderer.root.findByType('Video' as any)).toBe(video);
}, 20000);

test('fullscreen rotation isolates the catalog and only new native viewport measurements update the HUD', async () => {
  const original = {window: Dimensions.get('window'), screen: Dimensions.get('screen')};
  const resize = (width: number, height: number) => {
    const size = {...original.window, width, height};
    Dimensions.set({window: size, screen: size});
  };
  const get = (testID: string) => renderer.root.findByProps({testID});
  const layout = (width: number, height: number) => get('player-root').props.onLayout({nativeEvent: {layout: {width, height}}});
  try {
    resize(390, 844);
    NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
      {name: 'Orbit.2025.mkv', id: 'orbit', mimeType: 'video/x-matroska'},
    ]}}));
    await mount();
    await pressControl('card_0');
    await pressControl('detail_play_btn');
    await firstFrame();
    await pressControl('player_fullscreen');
    const video = renderer.root.findByType('Video' as any);
    const source = video.props.source;
    expect(renderer.root.findAllByProps({testID: 'player-hud'})).toHaveLength(0);
    const catalog = get('catalog-frame').props;
    const root = get('player-root').props;
    await Renderer.act(async () => resize(824, 390));
    await Renderer.act(async () => {
      resize(844, 390);
      get('catalog-frame').findByType(SafeAreaListener).props.onChange({
        frame: {width: 844, height: 390}, insets: {left: 36, right: 0, top: 0, bottom: 0},
      });
    });
    expect(get('player-root').props === root).toBe(true);
    const frame = () => StyleSheet.flatten(get('watch-frame').props.style);
    const inlineHeight = frame().height;
    await Renderer.act(async () => { layout(390, 844); jest.advanceTimersByTime(32); });
    expect(frame().height).toBe(inlineHeight);
    expect(get('player-root').props === root).toBe(true);
    expect(renderer.root.findAllByProps({testID: 'hud-header'})).toHaveLength(0);
    expect(renderer.root.findAllByProps({testID: 'hud-bottom'})).toHaveLength(0);
    const cutout = (left: number) => get('player-root').findByType(SafeAreaListener).props.onChange({
      insets: {top: 0, bottom: 0, left, right: 0},
    });
    await Renderer.act(async () => { layout(824, 390); cutout(24); });
    await Renderer.act(async () => { layout(844, 390); cutout(36); });
    expect(get('player-root').props === root).toBe(true);
    expect(frame().height).toBe(inlineHeight);
    await Renderer.act(async () => { jest.advanceTimersByTime(32); });
    expect(frame()).toMatchObject({width: 844, height: 390});
    expect(StyleSheet.flatten(get('hud-header').props.style).paddingLeft).toBe(44);
    expect(get('hud-bottom').findByProps({focusId: 'player_watch'})).toBeTruthy();
    const measured = get('player-root').props;
    expect(measured === root).toBe(false);
    await Renderer.act(async () => { layout(0, 0); layout(844, 390); });
    expect(get('player-root').props === measured).toBe(true);
    expect(get('catalog-frame').props === catalog).toBe(true);
    expect(StyleSheet.flatten(catalog.style)).toMatchObject({width: 390, height: 844});
    expect(video.props.source).toBe(source);
    await pressControl('player_back');
    await Renderer.act(async () => resize(400, 880));
    await pressControl('player_back');
    await settleDock();
    expect(StyleSheet.flatten(get('catalog-frame').props.style)).toMatchObject({width: 400, height: 880});
    expect(get('player-overlay-viewport').props.renderToHardwareTextureAndroid).toBe(false);
    expect(StyleSheet.flatten(get('player-overlay-viewport').props.style).backgroundImage).toBeUndefined();
    expect(StyleSheet.flatten(get('watch-frame').props.style).elevation).toBeUndefined();
    expect(StyleSheet.flatten(get('miniplayer').props.style).shadowColor).toBe('transparent');
    expect(get('player-media-viewport').props.dockRadius).toBeUndefined();
    expect(StyleSheet.flatten(get('player-media-viewport').props.style).overflow).toBeUndefined();
    expect(renderer.root.findByType('Video' as any)).toBe(video);
  } finally {
    await Renderer.act(async () => Dimensions.set(original));
  }
}, 30000);

test('docked clock and durable checkpoints do not commit Home, tabs, Search or movie Details', async () => {
  const files = ['Winter', 'Orbit'].map((title, i) => ({
    name: title + '.2024.mkv', id: String(i), mimeType: 'video/x-matroska',
  }));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  const commits = jest.fn();
  await mount(commits);
  const get = (testID: string) => renderer.root.findByProps({testID});
  await tapPoster('card_0');
  await tapPoster('detail_play_btn');
  const video = renderer.root.findByType('Video' as any);
  const source = video.props.source;
  await Renderer.act(async () => video.props.onLoad({duration: 0}));
  await firstFrame();
  expect(get('detail-scroll')).toBeTruthy();
  await pressControl('player_back');
  await settleDock();
  for (const testID of ['detail-scroll', 'detail-content', 'watch-details']) {
    expect(renderer.root.findAllByProps({testID})).toHaveLength(0);
  }
  const surface = video.props;
  const mini = get('mini-body').props;
  const playerRoot = get('player-root').props;
  const grid = renderer.root.findAllByType(FlatList)[0];
  await Renderer.act(async () => grid.props.onViewableItemsChanged({viewableItems: [{index: 1}]}));
  expect(get('player-root').props === playerRoot).toBe(true);
  expect(get('mini-body').props === mini).toBe(true);
  const tick = async (start: number) => {
    commits.mockClear();
    jest.setSystemTime(Date.now() + 13000);
    for (const currentTime of [start, start + .5, start + 1]) {
      await Renderer.act(async () => video.props.onProgress({currentTime, seekableDuration: 900}));
    }
    expect(commits).not.toHaveBeenCalled();
    expect(video.props === surface).toBe(true);
    expect(get('mini-body').props === mini).toBe(true);
    const writes = jest.mocked(AsyncStorage.setItem).mock.calls.filter(([key]) => key.startsWith('time_'));
    expect(writes.at(-1)?.[1]).toBe(String(start));
  };
  expect(get('home-navigation')).toBeTruthy();
  await tick(4);
  await tapPoster('hdr_search');
  expect(get('search-glass')).toBeTruthy();
  await tick(17);
  await tapPoster('search_close');
  await tapPoster('card_1');
  expect(get('detail-scroll')).toBeTruthy();
  await tick(30);
  await Renderer.act(async () => get('mini-body').props.onPress());
  await settleDock();
  expect(get('detail-content')).toBeTruthy();
  expect(renderer.root.findAllByProps({focusId: 'detail_play_btn'})).toHaveLength(0);
  expect(renderer.root.findByType('Video' as any)).toBe(video);
  expect(video.props.source).toBe(source);
  expect(get('player-seekbar')).toBeTruthy();
}, 30000);

test('Android passes touches to portrait Details and to the feed outside the docked picture', async () => {
  const files = ['Winter', 'Orbit', 'Summer'].map((title, i) => ({
    name: title + '.2024.mkv', id: String(i), mimeType: 'video/x-matroska',
  }));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  await mount();
  const get = (testID: string) => renderer.root.findByProps({testID});
  const feed = renderer.root.findAllByType(FlatList)[0];
  await tapPoster('card_0');
  await tapPoster('detail_play_btn');
  const video = renderer.root.findByType('Video' as any);
  const root = get('player-root');
  const frame = get('watch-frame');
  // The Android safe-area manager doesn't implement pointerEvents. Checking
  // that prop on the listener alone would miss a full-screen native hit target.
  const checkPassThrough = () => {
    expect(get('player-root')).toBe(root);
    expect(root.type).toBe(View);
    expect(root.props.pointerEvents).toBe('box-none');
    expect(root.props.collapsable).toBe(false);
    expect(root.props.onMoveShouldSetResponder).toBeUndefined();
    const listener = root.findByType(SafeAreaListener);
    expect(listener.parent!.props.pointerEvents).toBe('none');
    expect(listener.parent!.props.collapsable).toBe(false);
    expect(listener.findAllByProps({testID: 'watch-frame'})).toHaveLength(0);
    expect(get('watch-frame')).toBe(frame);
    expect(frame.props.collapsable).toBe(false);
    expect(get('player-overlay-viewport').props.pointerEvents).toBe('box-none');
  };
  const detectorTarget = (id: string) => renderer.root.find(n => n.props.gesture?.config?.withTestId === id)
    .props.children.props.testID;
  checkPassThrough();
  expect(frame.props.pointerEvents).toBe('box-none');
  expect(StyleSheet.flatten(frame.props.style).height).toBeCloseTo(Dimensions.get('window').width * 9 / 16);
  expect(detectorTarget('portrait-pan')).toBe('player-gesture-surface');
  expect(get('watch-scrim').props.pointerEvents).toBe('none');
  expect(renderer.root.findAllByProps({testID: 'portrait-scrim'})).toHaveLength(0);
  const details = get('watch-details');
  expect(details.props.pointerEvents).toBe('box-none');
  const scroll = details.findAllByType(ScrollView).find(n => !n.props.horizontal)!;
  expect(scroll.props.scrollEnabled).not.toBe(false);
  await Renderer.act(async () => { scroll.props.onScroll({nativeEvent: {contentOffset: {x: 0, y: 140}}}); });
  await tapPoster('detail_fav_btn', details);
  expect(details.findByProps({focusId: 'detail_fav_btn'}).props.accessibilityState.selected).toBe(true);

  await tapPoster('player_back');
  await settleDock();
  checkPassThrough();
  expect(frame.props.pointerEvents).toBe('none');
  expect(frame.findAllByProps({testID: 'player-gesture-surface'})).toHaveLength(0);
  expect(detectorTarget('mini-pan')).toBe('miniplayer');
  expect(root.findAllByProps({testID: 'miniplayer'})).toHaveLength(0);
  expect(renderer.root.findAllByProps({testID: 'watch-scrim'})).toHaveLength(0);
  expect(renderer.root.findAllByType(FlatList)[0]).toBe(feed);
  expect(feed.props.scrollEnabled).not.toBe(false);
  await Renderer.act(async () => {
    const event = {nativeEvent: {contentOffset: {x: 0, y: 260}}};
    feed.props.onScrollBeginDrag();
    feed.props.onScroll(event);
    feed.props.onScrollEndDrag(event);
  });
  await tapPoster('dock_movies');
  expect(renderer.root.findByProps({focusId: 'dock_movies'}).props.accessibilityState.selected).toBe(true);
  await tapPoster('card_1');
  expect(get('watch-details').findByProps({focusId: 'detail_play_btn'})).toBeTruthy();
  expect(get('miniplayer')).toBeTruthy();
  expect(renderer.root.findByType('Video' as any)).toBe(video);
}, 20000);

test('one disc view survives repeated fullscreen, portrait, settings and mini transitions', async () => {
  const vault = NativeModules.SecurityVault;
  const link = 'http://127.0.0.1:42/zip/a/feature.m2ts';
  vault.listZipMediaEntries.mockResolvedValueOnce(JSON.stringify([{name: 'feature.m2ts', link}]));
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const hardwareBack = async () => {
    const handler = back.mock.calls.filter(([name]) => name === 'hardwareBackPress').pop()![1];
    await Renderer.act(async () => { expect(handler({type: 'hardwareBackPress', timeStamp: Date.now()})).toBe(true); });
  };
  const find = (focusId: string) => renderer.root.findByProps({focusId});
  const grid = () => renderer.root.findAllByType(FlashList).find(n => !n.props.horizontal)!;
  const controls = () => renderer.root.findByProps({testID: 'hud-header'}).findAll(n => !!n.props.focusId).map(n => n.props.focusId);
  try {
    await mount();
    const feed = grid();
    await pressControl('card_0');
    expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
    await pressControl('detail_play_btn');
    const video = renderer.root.findByType('Video' as any);
    const source = video.props.source;
    await Renderer.act(async () => { await video.props.onLoad({duration: 300}); video.props.onBuffer({isBuffering: false}); });
    await tapPoster('detail_fav_btn');
    expect(find('detail_fav_btn').props.accessibilityState.selected).toBe(true);
    await firstFrame();
    await tapPoster('player_settings');
    expect(StyleSheet.flatten(renderer.root.findByProps({testID: 'portrait-settings'}).props.style).bottom).toBe(0);
    await pressControl('studio_tab_speed');
    await pressLabel('1.25x');
    await Renderer.act(async () => { jest.advanceTimersByTime(250); });
    for (let i = 0; i < 3; i++) {
      expect(controls()).toEqual(['player_back', 'player_settings', 'player_fullscreen']);
      await enterLandscape();
      expect(controls()).toEqual(['player_back', 'player_pip', 'player_settings', 'player_menu_fit']);
      if (i === 1) await hardwareBack();
      else await pressControl('player_back');
      expect(find('player_fullscreen')).toBeTruthy();
      await hardwareBack();
      await settleDock();
      expect(grid()).toBe(feed);
      expect(renderer.root.findAllByProps({focusId: 'detail_play_btn'})).toHaveLength(0);
      const mini = renderer.root.findByProps({testID: 'miniplayer'});
      expect(StyleSheet.flatten(mini.props.style)).toMatchObject({aspectRatio: 16 / 9, borderRadius: 12, overflow: 'hidden'});
      expect(mini.findAllByType(Text)).toHaveLength(0);
      expect(mini.findByProps({testID: 'mini-progress'})).toBeTruthy();
      expect(mini.findAll(node => !!node.props.focusId).map(node => node.props.focusId))
        .toEqual(['mini_pause', 'mini_close']);
      expect(StyleSheet.flatten(find('mini_pause').props.style)).toMatchObject({top: 3, left: 3});
      expect(StyleSheet.flatten(find('mini_close').props.style)).toMatchObject({top: 3, right: 3});
      expect(StyleSheet.flatten(mini.props.style).width).toBeCloseTo(Dimensions.get('window').width * 0.48);
      if (i === 0) {
        await tapPoster('mini_pause');
        expect(video.props.paused).toBe(true);
        expect(find('mini_pause').props.accessibilityLabel).toBe('Play');
        await tapPoster('mini_pause');
      }
      if (i === 1) await pressControl('card_0');
      else await Renderer.act(async () => mini.findByProps({testID: 'mini-body'}).props.onPress());
      await settleDock();
      expect(video.props.paused).toBe(false);
      expect(renderer.root.findAllByProps({focusId: 'detail_play_btn'})).toHaveLength(0);
      expect(renderer.root.findByType('Video' as any)).toBe(video);
      expect(video.props.source).toBe(source);
      expect(video.props.rate).toBe(1.25);
      expect(vault.prepareArchivePlayback).toHaveBeenCalledTimes(1);
      expect(vault.stopArchivePlayback).not.toHaveBeenCalled();
      expect(clearSource).not.toHaveBeenCalled();
      expect(NativeModules.VideoPlayerManager.finishPlaybackHandoff).not.toHaveBeenCalled();
    }
    await pressControl('player_back');
    await settleDock();
    const close = find('mini_close').props.onPress;
    await Renderer.act(async () => { close(); close(); });
    expect(vault.stopArchivePlayback).toHaveBeenCalledTimes(1);
    expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
  } finally { back.mockRestore(); }
}, 30000);

test('PiP hands off the old source before Continue Watching can read a ZIP header', async () => {
  const vault = NativeModules.SecurityVault;
  const member = {name: 'Crest.S01E01.mkv', isZipEntry: true, archiveFormat: 'ZIP',
    outerName: 'Crest.zip', outerPath: '/0:/Crest.zip', outerSize: 5000,
    archiveEntryPath: 'Crest.S01E01.mkv', link: 'http://127.0.0.1/zip/new/episode.mkv'};
  const row = watchRecord(member, '/0:/', 'https://library', {}, 80, 800, 1)!;
  await AsyncStorage.setItem('gdstream.userData.test-user.watchHistory', JSON.stringify([row]));
  vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [
    {name: 'Summit.2026.HEVC.mkv', mimeType: 'video/x-matroska'},
  ]}}));
  await mount();
  await pressControl('card_0');
  await pressControl('detail_play_btn');
  const old = renderer.root.findByType('Video' as any).props;
  await pressControl('player_back');
  await settleDock();
  const barrier = NativeModules.VideoPlayerManager.finishPlaybackHandoff;
  let stopped!: () => void;
  barrier.mockImplementationOnce(() => new Promise<void>(done => { stopped = done; }));
  vault.listZipMediaEntries.mockClear()
    .mockResolvedValueOnce(JSON.stringify([member]))  // History listing
    .mockResolvedValueOnce(JSON.stringify([member])); // Playback registration
  const timing = require('react-native-reanimated').withTiming;
  const previous = timing.getMockImplementation();
  timing.mockClear();
  timing.mockImplementation((to: number, options: any, done?: Function) =>
    to === 1 && options?.duration === 140 ? .5 : previous(to, options, done));
  try {
    await pressControl('cw_play_0');
    expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 140}));
    expect(StyleSheet.flatten(renderer.root.findByProps({testID: 'history-entry-details'}).props.style))
      .toMatchObject({opacity: .75, transform: [{translateY: 6}, {scale: .985}]});
    expect(renderer.root.findAllByProps({testID: 'poster-flight'})).toHaveLength(0);
  } finally { timing.mockImplementation(previous); }
  expect(clearSource).toHaveBeenCalledWith();
  expect(barrier).toHaveBeenCalledWith(old.source.uri);
  expect(clearSource.mock.invocationCallOrder[0]).toBeLessThan(barrier.mock.invocationCallOrder[0]);
  expect(vault.listZipMediaEntries).not.toHaveBeenCalled();
  await Renderer.act(async () => stopped());
  expect(vault.listZipMediaEntries).toHaveBeenCalled();
  expect(renderer.root.findByType('Video' as any).props.source.uri).toBe(member.link);
}, 20000);

test('browsing and saving B leaves A intact, and a late cancelled B cannot replace C', async () => {
  const vault = NativeModules.SecurityVault;
  const files = ['Winter', 'Orbit', 'Summer'].map((name, id) =>
    ({name: name + '.2024.mkv', id: String(id), mimeType: 'video/x-matroska'}));
  vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  await mount();
  const checkDetails = (inline: boolean) => {
    expect(renderer.root.findAllByType(DetailBackdrops)).toHaveLength(inline ? 0 : 1);
    expect(renderer.root.findAllByProps({focusId: 'detail_back_btn'})).toHaveLength(inline ? 0 : 1);
    const content = renderer.root.findByProps({testID: 'detail-content'});
    expect(StyleSheet.flatten(content.props.style).marginTop).toBe(inline ? 0 : -65);
    expect(content.findAllByProps({focusId: 'detail_play_btn'})).toHaveLength(inline ? 0 : 1);
    expect(content.findAll(n => n.type === ScrollView && n.props.testID === 'detail-meta-row')).toHaveLength(inline ? 0 : 1);
    expect(content.findByProps({focusId: 'detail_trailer_btn'})).toBeTruthy();
  };
  await pressControl('card_0');
  checkDetails(false);
  await pressControl('detail_play_btn');
  checkDetails(true);
  const a = renderer.root.findByType('Video' as any);
  const props = a.props;
  await pressControl('player_back');
  await settleDock();
  await tapPoster('card_0');
  await settleDock();
  checkDetails(true);
  expect(renderer.root.findByType('Video' as any)).toBe(a);
  expect(a.props.source).toBe(props.source);
  await pressControl('player_back');
  await settleDock();
  await tapPoster('card_1');
  checkDetails(false);
  await tapPoster('detail_fav_btn');
  expect(a.props.source).toBe(props.source);
  expect(a.props.paused).toBe(false);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    vault.prepareArchivePlayback.mockRejectedValueOnce(new Error('unavailable'));
    await pressControl('detail_play_btn');
    expect(alert).toHaveBeenCalled();
    expect(a.props.source.uri).toBe(props.source.uri);
    expect(a.props.source).not.toBe(props.source);
  } finally { alert.mockRestore(); }
  let resolve!: (uri: string) => void;
  vault.prepareArchivePlayback.mockImplementationOnce(() => new Promise<string>(done => { resolve = done; }));
  await pressControl('detail_play_btn');
  await pressControl('detail_back_btn');
  await pressControl('card_2');
  await pressControl('detail_play_btn');
  const c = renderer.root.findByType('Video' as any);
  expect(c.props.source.uri).not.toBe(props.source.uri);
  const abandoned = 'http://127.0.0.1:42/zip/b/unused.mkv';
  await Renderer.act(async () => { resolve(abandoned); props.onEnd(); props.onError({}); });
  expect(vault.stopArchivePlayback).toHaveBeenCalledWith(abandoned);
  expect(renderer.root.findByType('Video' as any)).toBe(c);
  await pressControl('player_back');
  await settleDock();
  await pressControl('card_1');
  const details = renderer.root.findByProps({focusId: 'detail_play_btn'});
  await tapPoster('mini_close');
  expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBe(details);
  expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
}, 30000);

test('only a deliberate unobstructed portrait drag docks and the list keeps its scroll offset', async () => {
  const files = Array.from({length: 30}, (_, i) => ({id: String(i), name: 'Drama' + i + '.2022.mkv', mimeType: 'video/x-matroska'}));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  await mount();
  const get = (testID: string) => renderer.root.findByProps({testID});
  const track = get('dock-tabs');
  await Renderer.act(async () => track.props.onLayout({nativeEvent: {layout: {width: 360}}}));
  const bar = get('liquid-bottom-bar');
  const pill = get('dock-pill');
  const barColor = (id: string) => StyleSheet.flatten(get(id).props.style).backgroundColor;
  expect(barColor('catalog-header')).toBeUndefined();
  expect(barColor('liquid-bottom-bar')).toBeUndefined();
  const assertStableDock = () => {
    expect(get('liquid-bottom-bar')).toBe(bar);
    expect(get('dock-tabs')).toBe(track);
    expect(get('dock-pill')).toBe(pill);
    expect(StyleSheet.flatten(get('home-navigation').props.style).display).not.toBe('none');
    expect(bar.findByType(GlassSurface).props.active).toBe(true);
  };
  const list = renderer.root.findAllByType(FlatList)[0];
  const scroll = jest.spyOn(list.instance, 'scrollToOffset');
  await Renderer.act(async () => list.props.onScroll({nativeEvent: {contentOffset: {y: 560}}}));
  await pressControl('card_0');
  assertStableDock();
  await pressControl('detail_play_btn');
  const frame = () => StyleSheet.flatten(renderer.root.findByProps({testID: 'watch-frame'}).props.style);
  const pan = watchGesture('portrait-pan');
  expect(pan).toMatchObject({maxPointers: 1, activeOffsetY: [-9, 4], failOffsetX: [-14, 14], enabled: true});
  const begin = () => { pan.onBegin({y: 55, absoluteY: 85}); pan.onStart(); };
  const backing = () => StyleSheet.flatten(get('inline-video-backing').props.style);
  begin();
  pan.onUpdate({absoluteY: 30});
  expect(frame().transform[1].translateY).toBeLessThan(0);
  expect(backing()).toMatchObject({top: 0, height: frame().top + frame().height, backgroundColor: '#000000', opacity: 1});
  expect(backing().transform).toBeUndefined();
  pan.onEnd({velocityY: 0}, false);
  begin();
  pan.onUpdate({absoluteY: 112});
  const opacity = (testID: string) => StyleSheet.flatten(renderer.root.findByProps({testID}).props.style).opacity;
  const progress = (1 - frame().transform[2].scale) / 0.52;
  expect(progress).toBeGreaterThan(0);
  expect(opacity('watch-details')).toBeCloseTo(1 - progress / 0.35);
  expect(backing().opacity).toBeCloseTo(1 - progress / 0.35);
  expect(opacity('watch-scrim')).toBeCloseTo(0.5 * (1 - progress));
  pan.onEnd({velocityY: 0}, true);
  expect(frame().transform[2].scale).toBe(1);
  begin();
  pan.onUpdate({absoluteY: 580});
  expect(opacity('watch-details')).toBe(0);
  expect(backing().opacity).toBe(0);
  assertStableDock();
  pan.onEnd({velocityY: 1200}, false);
  expect(frame().transform[2].scale).toBe(1);
  expect(renderer.root.findAllByProps({testID: 'miniplayer'})).toHaveLength(0);
  await firstFrame();
  await pressControl('player_settings');
  expect(watchGesture('portrait-pan').enabled).toBe(false);
  await pressControl('player_panel_close');
  await Renderer.act(async () => { jest.advanceTimersByTime(300); });
  await Renderer.act(async () => {
    const gesture = watchGesture('portrait-pan');
    gesture.onBegin({y: 55, absoluteY: 85});
    gesture.onStart();
    gesture.onUpdate({absoluteY: 107});
    gesture.onEnd({velocityY: 800}, true);
  });
  await settleDock();
  expect(renderer.root.findByProps({testID: 'miniplayer'})).toBeTruthy();
  expect(barColor('catalog-header')).toBe('#0A0C12');
  expect(barColor('liquid-bottom-bar')).toBe('#0A0C12');
  const slide = (dx: number, dy: number) => {
    const gesture = watchGesture('mini-pan');
    gesture.onBegin({absoluteX: 100, absoluteY: 100});
    gesture.onStart();
    gesture.onUpdate({absoluteX: 100 + dx, absoluteY: 100 + dy});
    gesture.onEnd({translationX: dx, velocityX: 0, velocityY: 0}, true);
  };
  assertStableDock();
  await Renderer.act(async () => slide(-220, 0));
  await settleDock();
  const card = () => StyleSheet.flatten(get('miniplayer').props.style);
  const dockX = () => card().transform[0].translateX;
  const dockY = () => card().transform[1].translateY;
  const left = dockX();
  const restingY = dockY();
  const screenY = restingY + card().width * 9 / 16 - 96;
  const video = renderer.root.findByType('Video' as any);
  try {
    await Renderer.act(async () => {
      DeviceEventEmitter.emit('keyboardDidShow', {endCoordinates: {height: 180, screenY}});
    });
    const lifted = restingY - 108;
    expect(dockY()).toBeCloseTo(lifted);
    expect(dockX()).toBe(left);
    await Renderer.act(async () => slide(0, 400));
    expect(dockY()).toBeCloseTo(lifted);
    await Renderer.act(async () => slide(0, -24));
    expect(dockY()).toBeCloseTo(lifted - 24);
  } finally {
    await Renderer.act(async () => { DeviceEventEmitter.emit('keyboardDidHide', {}); });
  }
  expect(dockY()).toBeCloseTo(restingY);
  expect(dockX()).toBe(left);
  expect(renderer.root.findByType('Video' as any)).toBe(video);
  assertStableDock();
  await Renderer.act(async () => get('mini-body').props.onPress());
  assertStableDock();
  await settleDock();
  await pressControl('player_back');
  assertStableDock();
  await settleDock();
  assertStableDock();
  expect(renderer.root.findByType('Video' as any)).toBeTruthy();
  await Renderer.act(async () => slide(0, -140));
  await settleDock();
  expect(renderer.root.findByType('Video' as any)).toBeTruthy();
  await Renderer.act(async () => slide(0, 900));
  await settleDock();
  expect(renderer.root.findByType('Video' as any)).toBeTruthy();
  await Renderer.act(async () => slide(1000, 0));
  await settleDock();
  expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
  expect(renderer.root.findAllByType(FlatList)[0]).toBe(list);
  expect(scroll).not.toHaveBeenCalled();
}, 20000);

test('inline movie shows actions, synopsis, quality and MEDIAINFO in order without a second header or Play', async () => {
  const versions = ['1080p.WEB-DL', '720p.BluRay'].map((edition, i) => ({
    name: 'Example.2009.' + edition + '.mkv', id: 'copy-' + i, mimeType: 'video/x-matroska',
  }));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [{...versions[0], _versions: versions}]}}));
  await mount();
  await pressControl('card_0');
  const page = () => renderer.root.findByProps({testID: 'detail-content'});
  const order = () => page().findAll(n => ['detail_quality_btn', 'detail_play_btn', 'detail_trailer_btn',
    'detail_specs_btn'].includes(n.props.focusId) || n.type === Text && n.props.children === 'Card overview')
    .map(n => n.props.focusId || 'synopsis').filter((v, i, arr) => arr.indexOf(v) === i);
  expect(order()).toEqual(['detail_quality_btn', 'detail_play_btn', 'detail_trailer_btn', 'synopsis', 'detail_specs_btn']);
  await pressControl('detail_play_btn');
  expect(page().findAllByProps({testID: 'detail-meta-row'})).toHaveLength(0);
  expect(renderedText(page())).not.toContain('TMDB Movie Title');
  expect(order()).toEqual(['detail_trailer_btn', 'synopsis', 'detail_quality_btn', 'detail_specs_btn']);
}, 20000);

test.each(['Resume', 'Continue Watching'])('%s keeps cached credits, related titles and specs on the first inline frame', async source => {
  const vault = NativeModules.SecurityVault;
  const movie = {name: 'Northwind.2026.mkv', id: 'wind', mimeType: 'video/x-matroska',
    metadata: {mediaType: 'movie', tmdbId: 845033, title: 'Northwind'},
    mediaInfo: {resolution: '1080p', audioTracks: [{codec: 'MovieAudio'}]}};
  const related = ['Rosewood', 'Oceanside'].map((name, index) => ({
    name: name + '.2026.mkv', id: name, mimeType: movie.mimeType,
    metadata: {mediaType: 'movie', tmdbId: 845034 + index},
  }));
  const history = watchRecord(movie, '/0:/', 'https://library', movie.metadata, 80, 800, 1)!;
  await AsyncStorage.setItem('gdstream.userData.test-user.watchHistory', JSON.stringify([history]));
  await AsyncStorage.setItem('onyx_title_detail_v1_movie_845033', JSON.stringify({at: Date.now(),
    data: {cast: [{id: 7, name: 'River Stone'}], directors: ['Sky Lake'], genres: [], videos: [],
      recommendations: ['movie:845034', 'movie:845035']}}));
  const discovery = require('../src/components/titleDiscovery');
  await discovery.loadTitleDetails('movie', 845033, false);
  const resolve = jest.spyOn(discovery, 'resolveTitleMetadata').mockImplementation(() => new Promise(() => {}));
  vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [movie, ...related]}}));
  try {
    await mount();
    const get = (testID: string) => renderer.root.findByProps({testID});
    if (source === 'Resume') {
      await Renderer.act(async () => renderer.root.findByProps({focusId: 'cw_play_0'}).props.onLongPress());
      await Renderer.act(async () => { jest.advanceTimersByTime(100); });
      expect(renderedText(get('detail-content'))).toContain('Resume');
    }
    let done!: () => void;
    vault.prepareArchivePlayback.mockImplementationOnce(() => new Promise<void>(resolve => { done = resolve; }));
    await pressControl(source === 'Resume' ? 'detail_play_btn' : 'cw_play_0');
    expect(get('stream-loading-cover')).toBeTruthy();
    const cast = get('cast-loaded');
    const rail = get('detail-related');
    expect(renderedText(cast)).toContain('River Stone');
    expect(renderedText(cast)).toContain('Sky Lake');
    expect(renderedText(rail)).toContain('Rosewood');
    expect(renderedText(get('detail-content'))).toContain('MovieAudio');
    await Renderer.act(async () => done());
    expect(get('cast-loaded')).toBe(cast);
    expect(get('detail-related')).toBe(rail);
    const video = renderer.root.findByType('Video' as any);
    expect(video.props.source.startPosition).toBe(80000);
    await Renderer.act(async () => {
      video.props.onLoad({duration: 800, currentTime: 80});
      video.props.onProgress({currentTime: 0});
    });
    expect(get('stream-loading-cover')).toBeTruthy();
    await firstFrame();
    expect(renderedText(get('hud-bottom'))).toContain('01:20');
  } finally {
    resolve.mockRestore();
  }
}, 30000);

test.each([false, true])('Continue Watching starts one 140 ms entry on tap without waiting to resume (reduced %s)', async reduced => {
  const vault = NativeModules.SecurityVault;
  const movie = {name: 'Sundown.2026.mkv', id: 'sun', mimeType: 'video/x-matroska'};
  const row = watchRecord(movie, '/0:/', 'https://library', {poster: '/sun.jpg'}, 80, 800, 1)!;
  await AsyncStorage.setItem('gdstream.userData.test-user.watchHistory', JSON.stringify([row]));
  vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [movie]}}));
  const preference = jest.mocked(AccessibilityInfo.isReduceMotionEnabled);
  const initial = preference.getMockImplementation()!;
  const timing = require('react-native-reanimated').withTiming;
  const previous = timing.getMockImplementation();
  try {
    preference.mockResolvedValue(reduced);
    await mount();
    let ready!: () => void;
    vault.prepareArchivePlayback.mockImplementationOnce(() => new Promise<void>(resolve => { ready = resolve; }));
    const push = jest.fn(() => .5);
    timing.mockImplementation((to: number, options: any, done?: Function) =>
      to === 1 && options?.duration === 140 ? push() : previous(to, options, done));
    const card = renderer.root.findByProps({focusId: 'cw_play_0'});
    await Renderer.act(async () => {
      card.props.onPress();
      expect(push).toHaveBeenCalledTimes(1);
    });
    // No frame, timer or animation completion has run before native preparation.
    expect(vault.prepareArchivePlayback).toHaveBeenCalledTimes(1);
    expect(push.mock.invocationCallOrder[0]).toBeLessThan(vault.prepareArchivePlayback.mock.invocationCallOrder[0]);
    const style = (testID: string) => StyleSheet.flatten(renderer.root.findByProps({testID}).props.style);
    const checkEntry = () => {
      expect(push).toHaveBeenCalledTimes(1);
      expect(renderer.root.findAllByProps({testID: 'poster-flight'})).toHaveLength(0);
      expect(style('watch-details').backgroundColor).toBe('#08090D');
      expect(style('stream-loading-cover').backgroundColor).toBe('#08090D');
      for (const id of ['history-entry-cover', 'history-entry-details']) {
        expect(style(id)).toMatchObject({opacity: reduced ? .5 : .75,
          transform: reduced ? [] : [{translateY: 6}, {scale: .985}]});
      }
    };
    checkEntry();
    expect(style('stream-start').opacity.__getValue()).toBe(1);
    await Renderer.act(async () => ready());
    expect(renderer.root.findByType('Video' as any).props.source.startPosition).toBe(80000);
    checkEntry();
  } finally {
    timing.mockImplementation(previous);
    preference.mockImplementation(initial);
  }
}, 30000);

test('Continue Watching expands the exact playing movie without preparing another stream', async () => {
  const vault = NativeModules.SecurityVault;
  const movie = {name: 'North.2024.mkv', id: 'tracked', mimeType: 'video/x-matroska'};
  const row = watchRecord(movie, '/0:/', 'https://library', {}, 80, 800, 1)!;
  await AsyncStorage.setItem('gdstream.userData.test-user.watchHistory', JSON.stringify([row]));
  vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files: [movie]}}));
  await mount();
  await pressControl('card_0');
  await pressControl('detail_play_btn');
  const video = renderer.root.findByType('Video' as any);
  const source = video.props.source;
  const count = vault.prepareArchivePlayback.mock.calls.length;
  await pressControl('player_back');
  await settleDock();
  await pressControl('cw_play_0');
  await settleDock();
  expect(renderer.root.findByType('Video' as any)).toBe(video);
  expect(video.props.source).toBe(source);
  expect(renderer.root.findAllByProps({testID: 'miniplayer'})).toHaveLength(0);
  expect(renderer.root.findAllByProps({focusId: 'detail_play_btn'})).toHaveLength(0);
  expect(vault.prepareArchivePlayback).toHaveBeenCalledTimes(count);
}, 20000);

test('inline quality from Continue Watching switches the mounted stream at the live clock and moves Playing and specs', async () => {
  const vault = NativeModules.SecurityVault;
  const files = ['2160p', '1080p'].map((resolution, i) => ({
    name: 'Summit.2024.' + resolution + '.WEB-DL.mkv', mimeType: 'video/x-matroska', id: 'summit-' + i,
    mediaInfo: {resolution, videoCodec: i ? 'AVC' : 'HEVC', width: i ? 1920 : 3840},
  }));
  const row = watchRecord(files[0], '/0:/', 'https://library', {}, 80, 800, 1)!;
  await AsyncStorage.setItem('gdstream.userData.test-user.watchHistory', JSON.stringify([row]));
  vault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  await mount();
  await pressControl('cw_play_0');
  const video = renderer.root.findByType('Video' as any);
  const card = () => renderer.root.findByProps({focusId: 'detail_quality_btn'});
  const option = (i: number) => renderer.root.findByProps({focusId: 'detail_ver_' + i});
  expect(renderedText(card())).not.toContain('Playing');
  expect(renderedText(card())).toContain('4K');
  const covers = () => renderer.root.findAllByProps({testID: 'stream-loading-cover'});
  const firstReady = video.props.onReadyForDisplay;
  await Renderer.act(async () => { firstReady(); await video.props.onLoad({duration: 800, currentTime: 80}); });
  expect(renderedText(card())).toContain('Playing');
  await Renderer.act(async () => video.props.onProgress({currentTime: 0}));
  expect(renderedText(renderer.root.findByProps({testID: 'hud-bottom'}))).toContain('01:20');
  await Renderer.act(async () => { jest.advanceTimersByTime(250); });
  expect(covers()).toHaveLength(0);
  await Renderer.act(async () => video.props.onProgress({currentTime: 125.375}));
  await tapPoster('detail_quality_btn');
  expect(renderer.root.findByType(ChoiceModal).props.sheet).toBe(true);
  expect(renderedText(option(0))).toContain('Playing');
  expect(renderedText(option(1))).not.toContain('Playing');
  let prepared!: () => void;
  vault.prepareArchivePlayback.mockImplementationOnce(() => new Promise<void>(resolve => { prepared = resolve; }));
  await tapPoster('detail_ver_1');
  await settleDock();
  expect(renderer.root.findAllByType(ChoiceModal)).toHaveLength(0);
  expect(video.props.source.uri).toContain(files[0].name);
  expect(covers().length).toBeGreaterThan(0);
  expect(renderedText(card())).toContain('4K');
  await Renderer.act(async () => video.props.onProgress({currentTime: 0}));
  await Renderer.act(async () => prepared());
  expect(renderer.root.findByType('Video' as any)).toBe(video);
  expect(video.props.source).toMatchObject({uri: expect.stringContaining(files[1].name), startPosition: 125375});
  expect(video.props.paused).toBe(false);
  await Renderer.act(async () => { firstReady(); video.props.onLoadStart(); });
  await Renderer.act(async () => { jest.advanceTimersByTime(250); });
  expect(covers().length).toBeGreaterThan(0);
  await Renderer.act(async () => video.props.onReadyForDisplay());
  await Renderer.act(async () => video.props.onLoad({duration: 800, currentTime: 125.375}));
  await Renderer.act(async () => { jest.advanceTimersByTime(250); });
  expect(covers()).toHaveLength(0);
  expect(renderedText(card())).toContain('1080p');
  expect(renderedText(card())).toContain('Playing');
  expect(renderedText(renderer.root.findByProps({focusId: 'detail_specs_btn'}))).toContain('1080p');
  await tapPoster('detail_quality_btn');
  expect(renderedText(option(0))).not.toContain('Playing');
  expect(renderedText(option(1))).toContain('Playing');
  expect(option(1).props.accessibilityState.checked).toBe(true);
  const source = video.props.source;
  await tapPoster('detail_ver_1');
  await settleDock();
  expect(video.props.source).toBe(source);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    vault.prepareArchivePlayback.mockRejectedValueOnce(new Error('unavailable'));
    await tapPoster('detail_quality_btn');
    await tapPoster('detail_ver_0');
    await settleDock();
    expect(alert).toHaveBeenCalled();
    expect(video.props.source).toMatchObject({uri: source.uri, startPosition: 125375});
    expect(renderedText(card())).toContain('1080p');
    // A rollback reloads the previous URI under a new source revision.
    expect(renderedText(card())).not.toContain('Playing');
    await Renderer.act(async () => {
      video.props.onLoadStart();
      video.props.onReadyForDisplay();
    });
    expect(renderedText(card())).toContain('Playing');
  } finally { alert.mockRestore(); }
}, 30000);

test('inline episode keeps only matching encodes between Next Episode and MEDIAINFO', async () => {
  const vault = NativeModules.SecurityVault;
  const previous = vault.securePostDirectory.getMockImplementation();
  const files = ['S01E01.2160p', 'S01E01.1080p', 'S01E02.1080p'].map((suffix, i) => ({
    name: 'Crest.' + suffix + '.mkv', mimeType: 'video/x-matroska', id: 'ep-' + i,
  }));
  vault.securePostDirectory.mockImplementation(async (path: string) => JSON.stringify({data: {files: path === '/0:/' ?
    [{name: 'Crest', mimeType: 'application/vnd.google-apps.folder'}] : files}}));
  try {
    await mount();
    await pressControl('card_0');
    await pressControl('fcard_0');
    await pressControl('detail_play_btn');
    const page = renderer.root.findByProps({testID: 'detail-content'});
    const order = page.findAll(n => ['detail_next_ep_btn', 'detail_quality_btn', 'detail_specs_btn'].includes(n.props.focusId))
      .map(n => n.props.focusId);
    expect([...new Set(order)]).toEqual(['detail_next_ep_btn', 'detail_quality_btn', 'detail_specs_btn']);
    await pressControl('detail_quality_btn');
    expect(renderedText(renderer.root.findByType(ChoiceModal))).toContain('2 versions');
    await pressControl('detail_ver_1');
    const activeVideo = renderer.root.findByType('Video' as any);
    expect(activeVideo.props.source.uri).toContain('S01E01');
    expect(renderedText(renderer.root.findByProps({focusId: 'detail_quality_btn'}))).not.toContain('Playing');
    await Renderer.act(async () => {
      activeVideo.props.onLoadStart();
      activeVideo.props.onReadyForDisplay();
    });
    expect(renderedText(renderer.root.findByProps({focusId: 'detail_quality_btn'}))).toContain('Playing');
  } finally { vault.securePostDirectory.mockImplementation(previous); }
}, 20000);

describe('Season release selection', () => {
  const vault = NativeModules.SecurityVault;
  const original = vault.securePostDirectory.getMockImplementation();
  const files = ['Richard.Harris.(Pilot)', 'Clayton.Jessup'].flatMap((title, i) =>
    ['1080p.WEB-DL.AVC', '2160p.WEB-DL.HEVC', '1080p.WEBRip.HEVC.Multi'].map((release, j) => ({
      name: 'The.Hunting.Party.S01E0' + (i + 1) + '.' + title + '.' + release + '.mkv',
      id: 'hunt-' + i + '-' + j, size: (i + 1) * 1024 + [2, 5, 1][j] * 1024 ** 3,
      runtimeMinutes: 40 + j, mimeType: 'video/x-matroska',
    })));
  const find = (focusId: string) => renderer.root.findByProps({focusId});
  const rows = () => renderer.root.findByProps({testID: 'series-detail'}).findByType(FlatList).props.data;
  const pick = async (card: string, index: number) => {
    await pressControl(card);
    const sheet = renderer.root.findByType(ChoiceModal);
    expect(sheet.props.sheet).toBe(true);
    expect(renderedText(sheet)).toContain('Select Quality');
    expect(renderedText(sheet)).toContain('3 versions');
    expect(find('detail_ver_1').props.accessibilityLabel).toContain('WEB-DL, 1080p, 2.00 GB • AVC');
    expect(find('detail_ver_2').props.accessibilityLabel).toContain('WEBRip, 1080p, 1.00 GB • HEVC (H.265) • Multi Audio');
    await pressControl('detail_ver_' + index);
    await Renderer.act(async () => { jest.advanceTimersByTime(700); });
  };
  beforeEach(() => {
    vault.securePostDirectory.mockImplementation(async (path: string) => JSON.stringify({data: {files: path === '/0:/' ?
      [{name: 'The Hunting Party', mimeType: 'folder'}] : files}}));
  });
  afterEach(() => { vault.securePostDirectory.mockImplementation(original); });

  test('one row per episode, season picker changes badges, file targets and Start', async () => {
    await mount();
    await tapPosterNow('card_0');
    const slot = renderer.root.findByProps({testID: 'series-quality-slot'});
    const height = StyleSheet.flatten(slot.props.style).minHeight;
    expect(height).toBeGreaterThan(0);
    await navigationFrame();
    expect(renderer.root.findByProps({testID: 'series-quality-slot'})).toBe(slot);
    expect(StyleSheet.flatten(slot.props.style).minHeight).toBe(height);
    expect(rows()).toHaveLength(2);
    expect(rows().map((r: any) => [r.episode, r.quality, r.versions.length])).toEqual([[1, '4K', 3], [2, '4K', 3]]);
    expect(renderedText(find('fcard_0'))).toContain('Richard Harris (Pilot)');
    expect(renderedText(find('fcard_1'))).toContain('Clayton Jessup');
    expect(renderedText(find('series_start'))).toContain('Start S1 E1');
    expect(find('series_quality_btn').props.accessibilityLabel).toContain('WEB-DL, 4K');
    await pick('series_quality_btn', 2);
    expect(rows().map((r: any) => [r.file.id, r.quality, r.runtime])).toEqual([
      ['hunt-0-2', '1080p', 42], ['hunt-1-2', '1080p', 42],
    ]);
    const labels = renderedText(renderer.root.findByProps({testID: 'series-metadata'}));
    expect(labels).toContain('WEBRip');
    expect(labels).toContain('HEVC');
    expect(labels).not.toContain('4K');
    await pressControl('series_start');
    expect(renderer.root.findByType('Video' as any).props.source.uri).toContain('1080p.WEBRip.HEVC.Multi');
  }, 30000);

  test('Continue Watching uses the chosen release at the saved episode timestamp after reopening', async () => {
    const row = watchRecord(files[1], '/0:/The%20Hunting%20Party/', 'https://library', {}, 80, 800, 1)!;
    await AsyncStorage.setItem('gdstream.userData.test-user.watchHistory', JSON.stringify([row]));
    await mount();
    await pressControl('card_0');
    await pick('series_quality_btn', 2);
    expect(renderedText(find('series_start'))).toContain('Continue S1 E1');
    await pressControl('f_back');
    await pressControl('card_0');
    expect(find('series_quality_btn').props.accessibilityLabel).toContain('WEBRip, 1080p');
    await pressControl('f_back');
    await pressControl('cw_play_0');
    const video = renderer.root.findByType('Video' as any);
    expect(video.props.source.uri).toContain('1080p.WEBRip.HEVC.Multi');
    expect(video.props.source.startPosition).toBe(80000);
    await firstFrame();
    await pressControl('detail_next_ep_btn');
    await Renderer.act(async () => { jest.advanceTimersByTime(400); });
    expect(video.props.source.uri).toContain('S01E02.Clayton.Jessup.1080p.WEBRip');
  }, 30000);

  test('Episode Details inherits the season choice and carries a different 1080p release through Next', async () => {
    await mount();
    await pressControl('card_0');
    await pick('series_quality_btn', 1);
    await pressControl('fcard_0');
    expect(find('detail_quality_btn').props.accessibilityLabel).toContain('WEB-DL, 1080p');
    await pick('detail_quality_btn', 2);
    const play = find('detail_play_btn');
    expect(renderedText(find('detail_specs_btn'))).toContain('1080p');
    await pressControl('detail_next_ep_btn');
    expect(find('detail_play_btn')).toBe(play);
    expect(find('detail_quality_btn').props.accessibilityLabel).toContain('WEBRip, 1080p');
    expect(renderer.root.findAllByProps({testID: 'poster-flight'})).toHaveLength(0);
    await pressControl('detail_play_btn');
    expect(renderer.root.findByType('Video' as any).props.source.uri).toContain('S01E02.Clayton.Jessup.1080p.WEBRip');
  }, 30000);
});

describe('Series episode navigation', () => {
  const vault = NativeModules.SecurityVault;
  const original = vault.securePostDirectory.getMockImplementation();
  const files = ['S01E01.Pilot.1080p', 'S01E02.Theseus.2160p', 'S01E02.Theseus.720p', 'S01E03.Return.1080p',
    ...[4, 5, 6, 7, 8, 9].map(n => 'S01E0' + n + '.Story.1080p')]
    .map((suffix, i) => ({name: 'Crest.' + suffix + '.mkv', id: 'crest-' + i, stillUrl: '/' + suffix.split('.')[0] + '.jpg', mimeType: 'video/x-matroska'}));
  beforeEach(() => {
    vault.securePostDirectory.mockImplementation(async (path: string) => JSON.stringify({data: {files: path === '/0:/' ?
      [{name: 'Crest', mimeType: 'application/vnd.google-apps.folder'}] : files}}));
  });
  afterEach(() => { vault.securePostDirectory.mockImplementation(original); });

  async function openEpisodeList() {
    await mount();
    await tapPoster('card_0');
    return renderer.root.findByProps({testID: 'series-detail'});
  }

  test('Series and episode routes enter on press and wait for each reverse before popping the mounted list', async () => {
    const timing = require('react-native-reanimated').withTiming;
    const previous = timing.getMockImplementation();
    const pending: Array<(finished: boolean) => void> = [];
    timing.mockImplementation((to: number, options: any, done?: (finished: boolean) => void) => {
      if (done && to === 0 && options?.duration === 130) {
        pending.push(done);
        return .5;
      }
      return previous(to, options, done);
    });
    try {
      const list = await openEpisodeList();
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 140}));
      const rows = list.findByType(FlatList);
      timing.mockClear();
      await tapPoster('fcard_0');
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 140}));
      expect(StyleSheet.flatten(renderer.root.findByProps({testID: 'series-viewport'}).props.style))
        .toMatchObject({opacity: .72, transform: [{scale: .97}]});
      await pressControl('detail_back_btn');
      await pressControl('detail_back_btn');
      expect(timing).toHaveBeenCalledWith(0, expect.objectContaining({duration: 130}), expect.any(Function));
      expect(pending).toHaveLength(1);
      expect(renderer.root.findByProps({testID: 'watch-details'})).toBeTruthy();
      await Renderer.act(async () => pending.shift()!(true));
      expect(renderer.root.findAllByProps({testID: 'watch-details'})).toHaveLength(0);
      expect(renderer.root.findByProps({testID: 'series-detail'}).findByType(FlatList)).toBe(rows);
      await pressControl('f_back');
      expect(renderer.root.findByProps({testID: 'series-detail'})).toBe(list);
      expect(pending).toHaveLength(1);
      await Renderer.act(async () => pending.shift()!(true));
      expect(renderer.root.findAllByProps({testID: 'series-detail'})).toHaveLength(0);
    } finally { timing.mockImplementation(previous); }
  }, 20000);

  test.each(['header', 'hardware'])('Episode Details and Series reverse their depth pushes with intact artwork via %s Back', async mode => {
    const back = jest.spyOn(BackHandler, 'addEventListener');
    const timing = require('react-native-reanimated').withTiming;
    const previous = timing.getMockImplementation();
    let land!: (finished: boolean) => void;
    const dismiss = async (button: string) => {
      if (mode === 'header') return pressControl(button);
      const handler = back.mock.calls.filter(([name]) => name === 'hardwareBackPress').pop()![1];
      await Renderer.act(async () => { expect(handler({type: 'hardwareBackPress', timeStamp: Date.now()})).toBe(true); });
    };
    const press = {nativeEvent: {pageX: 72, pageY: 256, locationX: 60, locationY: 26}};
    const slotOpacity = (slot: Renderer.ReactTestInstance) => StyleSheet.flatten(slot.props.style).opacity;
    try {
      vault.securePostDirectory.mockImplementation(async (path: string) => JSON.stringify({data: {files: path === '/0:/' ?
        [{name: 'Crest', mimeType: 'folder', metadata: {title: 'Crest', poster: '/crest.jpg', mediaType: 'tv'}}] : files}}));
      await mount();
      const card = renderer.root.findByProps({focusId: 'card_0'});
      const poster = card.findByProps({testID: 'catalog-artwork'});
      const dock = renderer.root.findByProps({testID: 'liquid-bottom-bar'});
      await Renderer.act(async () => {
        poster.props.onLayout({nativeEvent: {layout: {x: 0, y: 0, width: 100, height: 150}}});
        card.props.onPress(press);
      });
      const list = renderer.root.findByProps({testID: 'series-detail'});
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 140}));
      expect(list.findAllByProps({testID: 'poster-anchor'})).toHaveLength(0);
      expect(renderer.root.findAllByProps({testID: 'poster-flight'})).toHaveLength(0);
      const depth = () => StyleSheet.flatten(renderer.root.findByProps({testID: 'catalog-depth'}).props.style);
      const screen = () => StyleSheet.flatten(renderer.root.findByProps({testID: 'series-viewport'}).props.style);
      expect(depth()).toMatchObject({opacity: .72, transform: [{scale: .97}]});
      expect(screen()).toMatchObject({opacity: 1, transform: [{translateY: 0}, {scale: 1}]});
      expect(screen().borderRadius).toBeUndefined();
      expect(slotOpacity(poster)).toBe(1);
      expect(list.findAllByProps({testID: 'backdrop-poster'})).toHaveLength(0);
      expect(list.findByProps({testID: 'series-hero-gradient'})).toBeTruthy();
      await navigationFrame();
      const thumb = list.findByProps({focusId: 'fcard_0'}).findByProps({testID: 'episode-thumbnail'});
      const still = thumb.findByProps({testID: 'episode-still'});
      const artwork = card.findAllByType(View).find(view => view.props.testID === 'catalog-artwork')!;
      artwork.instance.measureInWindow.mockClear();
      timing.mockClear();
      timing.mockImplementation((to: number, options: any, done?: (finished: boolean) => void) => {
        if (to === 1 && options?.duration === 140) return .5;
        if (done && to === 0 && options?.duration === 130) { land = done; return .5; }
        return previous(to, options, done);
      });
      // Open without reporting any thumbnail layout, image load or flight completion.
      await pressControl('fcard_0');
      const details = renderer.root.findByProps({testID: 'watch-details'});
      const preview = details.findByProps({testID: 'episode-preview'});
      expect(preview.props).toMatchObject({source: {uri: still.props.source.uri, cache: 'force-cache'}, fadeDuration: 0});
      expect(StyleSheet.flatten(preview.props.style).opacity ?? 1).toBe(1);
      expect(details.findAllByProps({testID: 'poster-anchor'})).toHaveLength(0);
      const checkDepth = () => {
        expect(renderer.root.findAllByProps({testID: 'poster-flight'})).toHaveLength(0);
        expect(thumb.findByProps({testID: 'episode-still'})).toBe(still);
        expect(StyleSheet.flatten(thumb.props.style).opacity ?? 1).toBe(1);
        expect(StyleSheet.flatten(details.props.style)).toMatchObject({opacity: .75, transform: [{translateY: 6}, {scale: .985}]});
        expect(screen()).toMatchObject({opacity: .86, transform: [{scale: .985}]});
      };
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 140}));
      checkDepth();
      await dismiss('detail_back_btn');
      expect(timing).toHaveBeenCalledWith(0, expect.objectContaining({duration: 130}), expect.any(Function));
      checkDepth();
      expect(artwork.instance.measureInWindow).not.toHaveBeenCalled();
      await Renderer.act(async () => land(true));
      expect(renderer.root.findAllByProps({testID: 'watch-details'})).toHaveLength(0);
      expect(thumb.findByProps({testID: 'episode-still'})).toBe(still);
      expect(screen()).toMatchObject({opacity: 1, transform: [{translateY: 0}, {scale: 1}]});
      await dismiss('f_back');
      expect(renderer.root.findByProps({testID: 'series-detail'})).toBe(list);
      expect(renderer.root.findAllByProps({testID: 'poster-flight'})).toHaveLength(0);
      expect(screen()).toMatchObject({opacity: .75, transform: [{translateY: 6}, {scale: .985}]});
      expect(depth()).toMatchObject({opacity: .86, transform: [{scale: .985}]});
      expect(artwork.instance.measureInWindow).not.toHaveBeenCalled();
      expect(slotOpacity(poster)).toBe(1);
      await Renderer.act(async () => land(true));
      expect(renderer.root.findAllByProps({testID: 'series-detail'})).toHaveLength(0);
      expect(depth().opacity).toBe(1);
      expect(renderer.root.findByProps({testID: 'liquid-bottom-bar'})).toBe(dock);
      expect(card.findByProps({testID: 'catalog-artwork'})).toBe(poster);
      expect(slotOpacity(poster)).toBe(1);
    } finally { timing.mockImplementation(previous); back.mockRestore(); }
  });

  test('reduced motion fades Episode Details for 140ms without scaling the Series list', async () => {
    const reduced = jest.mocked(AccessibilityInfo.isReduceMotionEnabled);
    const previous = reduced.getMockImplementation()!;
    reduced.mockResolvedValue(true);
    const timing = require('react-native-reanimated').withTiming;
    try {
      await openEpisodeList();
      timing.mockClear();
      await pressControl('fcard_0');
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 140}));
      const style = (testID: string) => StyleSheet.flatten(renderer.root.findByProps({testID}).props.style);
      expect(style('watch-details').transform).toEqual([]);
      expect(style('series-viewport')).toMatchObject({opacity: 1, transform: []});
      await pressControl('detail_back_btn');
      expect(timing).toHaveBeenCalledWith(0, expect.objectContaining({duration: 140}), expect.any(Function));
      expect(renderer.root.findAllByProps({testID: 'poster-flight'})).toHaveLength(0);
    } finally { reduced.mockImplementation(previous); }
  });

  test('Episode Details uses the parent show credits and renders controls and badges before the first frame', async () => {
    const folder = {name: 'Crest', mimeType: 'application/vnd.google-apps.folder',
      metadata: {title: 'Crest', mediaType: 'tv', ...cachedCredits}};
    vault.securePostDirectory.mockImplementation(async (path: string) =>
      JSON.stringify({data: {files: path === '/0:/' ? [folder] : files}}));
    await openEpisodeList();
    await tapPosterNow('fcard_0');
    const initial = openingDetails();
    await Renderer.act(async () => { jest.advanceTimersByTime(400); });
    openingDetails().forEach((node, i) => expect(node === initial[i]).toBe(true));
  });

  test('Next Episode updates stills in place and retains the opaque route, cast, poster and controls', async () => {
    const cast = [{id: 421, name: 'Actor', profileUrl: '/actor.jpg'}];
    const first = {...files[0], metadata: {title: 'Crest', mediaType: 'tv', poster: '/crest.jpg', cast}};
    vault.securePostDirectory.mockImplementation(async (path: string) => JSON.stringify({data: {files: path === '/0:/' ?
      [{name: 'Crest', mimeType: 'folder'}] : [first, ...files.slice(1)]}}));
    await openEpisodeList();
    await pressControl('fcard_0');
    await Renderer.act(async () => { jest.advanceTimersByTime(350); });
    const get = (testID: string) => renderer.root.findByProps({testID});
    const control = (focusId: string) => renderer.root.findByProps({focusId});
    const stable = () => [get('watch-details'), get('detail-scroll'), get('cast-avatar'), control('detail_play_btn'),
      control('detail_next_ep_btn'), control('detail_ext_btn'), get('detail-action-row'), get('detail-poster')];
    const before = stable();
    const timing = require('react-native-reanimated').withTiming;
    timing.mockClear();
    await pressControl('detail_next_ep_btn');
    stable().forEach((node, i) => expect(node === before[i]).toBe(true));
    expect(StyleSheet.flatten(get('watch-details').props.style)).toMatchObject({opacity: 1, backgroundColor: '#08090D'});
    expect(renderer.root.findAllByProps({testID: 'poster-flight'})).toHaveLength(0);
    expect(get('backdrop-incoming').props.source.uri).toContain('S01E02.jpg');
    expect(renderedText(control('detail_next_ep_btn'))).toContain('Return');
    expect(timing).not.toHaveBeenCalledWith(1, expect.objectContaining({duration: 140}));
  });

  test('episode replacement resets its own header and Back preserves the Series scroll position', async () => {
    const list = await openEpisodeList();
    const seriesScroll = list.findByType(DetailHeaderGlass).props.scrollY;
    expect(seriesScroll.__getValue()).toBe(0);
    await Renderer.act(async () => seriesScroll.setValue(78));
    await tapPoster('fcard_0');
    const header = () => renderer.root.findByProps({testID: 'watch-details'}).findByType(DetailHeaderGlass);
    const old = header().props.scrollY;
    expect(old.__getValue()).toBe(0);
    await Renderer.act(async () => old.setValue(85));
    await tapPoster('detail_next_ep_btn');
    expect(header().props.scrollY).not.toBe(old);
    expect(header().props.scrollY.__getValue()).toBe(0);
    const glass = header().findByProps({testID: 'detail-header-glass'});
    expect(StyleSheet.flatten(glass.props.style).opacity.__getValue()).toBe(0);
    await tapPoster('detail_back_btn');
    expect(list.findByType(DetailHeaderGlass).props.scrollY).toBe(seriesScroll);
    expect(seriesScroll.__getValue()).toBe(78);
  });

  test('Play reserves the inline slot before stream resolution and reveals the picture in place', async () => {
    await openEpisodeList();
    await tapPoster('fcard_0');
    const header = renderer.root.findByProps({testID: 'watch-details'}).findByType(DetailHeaderGlass);
    await Renderer.act(async () => header.props.scrollY.setValue(200));
    let finish!: () => void;
    vault.prepareArchivePlayback.mockImplementationOnce(() => new Promise<void>(done => { finish = done; }));
    const route = renderer.root.findByProps({testID: 'watch-details'});
    const scroll = route.findByProps({testID: 'detail-scroll'});
    await tapPoster('detail_play_btn');
    const get = (testID: string) => renderer.root.findByProps({testID});
    const top = () => StyleSheet.flatten(get('watch-details').props.style).paddingTop;
    const slot = StyleSheet.flatten(get('stream-start').props.style).height;
    expect(get('stream-artwork').props.source.uri).toContain('/S01E01.jpg');
    expect(get('watch-details')).toBe(route);
    expect(get('detail-scroll')).toBe(scroll);
    expect(StyleSheet.flatten(route.props.style)).toMatchObject({
      top: 0, bottom: 0, opacity: 1, backgroundColor: '#0B0D12',
    });
    expect(get('inline-video-backing').props.pointerEvents).toBe('none');
    expect(slot).toBeGreaterThan(0);
    expect(top()).toBe(slot);
    expect(get('watch-details').findAllByType(DetailBackdrops)).toHaveLength(0);
    expect(get('watch-details').findAllByProps({focusId: 'detail_play_btn'})).toHaveLength(0);
    const actions = get('detail-content');
    await Renderer.act(async () => finish());
    expect(top()).toBe(slot);
    expect(get('detail-content')).toBe(actions);
    expect(get('stream-loading-cover').props.pointerEvents).toBe('none');
    await Renderer.act(async () => { jest.advanceTimersByTime(500); });
    expect(get('stream-artwork').props.source.uri).toContain('/S01E01.jpg');
    await Renderer.act(async () => renderer.root.findByType('Video' as any).props.onReadyForDisplay());
    await Renderer.act(async () => { jest.advanceTimersByTime(300); });
    expect(renderer.root.findAllByProps({testID: 'stream-loading-cover'})).toHaveLength(0);
  });

  test.each(['tap', 'swipe'])('immediate mini %s interrupts a pending dock and ignores late completion', async action => {
    await openEpisodeList();
    await tapPoster('fcard_0');
    await tapPoster('detail_play_btn');
    const video = renderer.root.findByType('Video' as any);
    const source = video.props.source.uri;
    let complete!: (finished: boolean) => void;
    const spring = require('react-native-reanimated').withSpring;
    const originalSpring = spring.getMockImplementation();
    spring.mockImplementation((...args: any[]) => {
      if (args[0] === 1 && args[2]) { complete = args[2]; return .84; }
      return args[0];
    });
    try {
      const pan = watchGesture('portrait-pan');
      await Renderer.act(async () => {
        pan.onBegin({y: 55, absoluteY: 85});
        pan.onStart();
        pan.onUpdate({absoluteY: 430});
        pan.onEnd({velocityY: 800}, true);
      });
      const mini = renderer.root.findByProps({testID: 'miniplayer'});
      expect(complete).toBeDefined();
      expect(mini.findByProps({focusId: 'mini_pause'})).toBeTruthy();
      expect(mini.findByProps({focusId: 'mini_close'})).toBeTruthy();
      if (action === 'swipe') {
        const gesture = watchGesture('mini-pan');
        expect(gesture.enabled).not.toBe(false);
        expect(gesture.activeOffsetX).toEqual([-10, 10]);
        expect(gesture.failOffsetY).toEqual([-18, 18]);
        const body = mini.findByProps({testID: 'mini-body'}).props;
        await Renderer.act(async () => {
          gesture.onTouchesDown({allTouches: [{absoluteX: 100, absoluteY: 100}]});
          gesture.onBegin({absoluteX: 100, absoluteY: 100});
          gesture.onTouchesMove({allTouches: [{absoluteX: 109, absoluteY: 100}]});
          body.onPress({nativeEvent: {}});
        });
        expect(renderer.root.findByProps({testID: 'miniplayer'})).toBeTruthy();
        await Renderer.act(async () => {
          gesture.onStart();
          gesture.onEnd({absoluteX: 340, translationX: 240, velocityX: 1400, velocityY: 0}, true);
          body.onPress({nativeEvent: {}});
        });
        await Renderer.act(async () => complete(true));
        expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'miniplayer'})).toHaveLength(0);
        return;
      }
      await Renderer.act(async () => mini.findByProps({testID: 'mini-body'}).props.onPress());
      await Renderer.act(async () => complete(true));
      expect(renderer.root.findAllByProps({testID: 'miniplayer'})).toHaveLength(0);
      expect(renderer.root.findByProps({testID: 'watch-details'})).toBeTruthy();
      expect(StyleSheet.flatten(renderer.root.findByProps({testID: 'watch-frame'}).props.style).transform[2].scale).toBe(1);
      expect(renderer.root.findByType('Video' as any)).toBe(video);
      expect(video.props.source.uri).toBe(source);
    } finally { spring.mockImplementation(originalSpring); }
  });

  test.each(['episode details', 'series start'])('Next Episode from %s keeps portrait playback, the episode list and Home touches', async entry => {
    const list = await openEpisodeList();
    const get = (id: string) => renderer.root.findByProps({testID: id});
    const button = (focusId: string) => renderer.root.findByProps({focusId});
    const nextLabel = () => renderedText(button('detail_next_ep_btn'));
    if (entry === 'episode details') {
      await tapPoster('fcard_0');
      await tapPoster('detail_play_btn');
    } else await tapPoster('series_start');
    const video = renderer.root.findByType('Video' as any);
    expect(video.props.source.uri).toContain('S01E01');
    expect(nextLabel()).toContain('S01E02');
    await Renderer.act(async () => video.props.onProgress({currentTime: 525}));
    const oldReady = video.props.onReadyForDisplay;
    const oldEnd = video.props.onEnd;
    let finish!: () => void;
    vault.prepareArchivePlayback.mockImplementationOnce(() => new Promise<void>(done => { finish = done; }));
    await tapPoster('detail_next_ep_btn');
    const cover = get('stream-loading-cover');
    expect(StyleSheet.flatten(cover.props.style).backgroundColor).toBe('#000');
    expect(get('stream-artwork').props.source.uri).toContain('/S01E02.jpg');
    expect(cover.props.pointerEvents).toBe('none');
    expect(nextLabel()).toContain('S01E03');
    await Renderer.act(async () => { jest.advanceTimersByTime(400); });
    expect(video.props.source.uri).toContain('S01E01');
    expect(renderer.root.findAllByProps({testID: 'miniplayer'})).toHaveLength(0);
    await Renderer.act(async () => finish());
    await Renderer.act(async () => { oldEnd(); oldReady(); });
    expect(get('stream-loading-cover')).toBeTruthy();
    await Renderer.act(async () => video.props.onLoadStart());
    expect(get('stream-artwork').props.source.uri).toContain('/S01E02.jpg');
    await Renderer.act(async () => video.props.onReadyForDisplay());
    await Renderer.act(async () => { jest.advanceTimersByTime(220); });
    expect(renderer.root.findAllByProps({testID: 'stream-loading-cover'})).toHaveLength(0);
    expect(renderer.root.findByType('Video' as any)).toBe(video);
    expect(video.props.source.uri).toContain('S01E02.Theseus');
    expect(video.props.source.startPosition).toBeUndefined();
    expect(video.props.paused).toBe(false);
    expect(nextLabel()).toContain('S01E03');
    expect(renderedText(button('detail_quality_btn'))).toContain('Playing');
    expect(renderedText(button('detail_specs_btn'))).toMatch(/4K|2160p|720p/);
    expect(renderer.root.findAllByProps({focusId: 'detail_play_btn'})).toHaveLength(0);
    expect(renderer.root.findAllByProps({testID: 'miniplayer'})).toHaveLength(0);
    await tapPoster('player_back');
    await settleDock();
    expect(get('series-detail')).toBe(list);
    expect(get('series-viewport').props.pointerEvents).toBe('box-none');
    expect(StyleSheet.flatten(get('series-viewport').props.style).opacity).toBe(1);
    expect(get('miniplayer')).toBeTruthy();
    expect(renderer.root.findAllByProps({testID: 'watch-details'})).toHaveLength(0);
    await tapPoster('f_back');
    expect(renderer.root.findAllByProps({testID: 'series-detail'})).toHaveLength(0);
    expect(renderer.root.findAllByProps({testID: 'watch-scrim'})).toHaveLength(0);
    expect(renderer.root.findAllByType(ChoiceModal)).toHaveLength(0);
    expect(get('player-root').props.pointerEvents).toBe('box-none');
    await tapPoster('dock_movies');
    expect(button('dock_movies').props.accessibilityState.selected).toBe(true);
    expect(video.props.source.uri).toContain('S01E02.Theseus');
  }, 30000);

  const fullSpecs = {width: 3840, height: 2160, resolution: '4K', durationSec: 3900, totalBytes: 7400000000,
    videoCodec: 'HEVC @ 13.93 Mbps', audioTracks: [{language: 'Tamil', codec: 'Dolby Digital Plus', channels: '5.1'}],
    subtitleTracks: [], languages: []};

  test('Next Episode keeps a single-version MediaInfo scan alive across playback handoff and ignores late specs', async () => {
    await openEpisodeList();
    await tapPoster('series_start');
    const video = renderer.root.findByType('Video' as any);
    const inspect = NativeModules.MediaInfoModule.inspectMedia;
    let old!: (data: unknown) => void;
    let finish!: (data: unknown) => void;
    inspect.mockImplementationOnce(() => new Promise(done => { old = done; }))
      .mockImplementationOnce(() => new Promise(done => { finish = done; }));
    await Renderer.act(async () => { jest.advanceTimersByTime(360); });
    expect(inspect).not.toHaveBeenCalled();
    await Renderer.act(async () => video.props.onReadyForDisplay());
    expect(inspect).toHaveBeenCalledWith(expect.any(String), files[0].name, '');
    for (let n = 2; n <= 8; n++) await tapPoster('detail_next_ep_btn');
    await Renderer.act(async () => { jest.advanceTimersByTime(360); });
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(video.props.source.uri).toContain('S01E01');
    await Renderer.act(async () => { jest.advanceTimersByTime(50); });
    expect(video.props.source.uri).toContain('S01E08');
    await Renderer.act(async () => video.props.onLoadStart());
    expect(inspect).toHaveBeenCalledTimes(1);
    await Renderer.act(async () => video.props.onReadyForDisplay());
    expect(inspect).toHaveBeenCalledTimes(2);
    expect(inspect).toHaveBeenLastCalledWith(expect.stringContaining('S01E08'), files[8].name, '');
    await pressControl('detail_specs_btn');
    const card = renderer.root.findByType(MediaSpecsCard);
    await finishSpecsEntrance();
    expect(card.props.filename).toContain('S01E08');
    await Renderer.act(async () => old({...fullSpecs, videoCodec: 'AVC @ 3 Mbps'}));
    expect(card.props.status).toBe('scanning');
    await Renderer.act(async () => finish(fullSpecs));
    expect(card.props.status).toBe('ready');
    expect(renderer.root.findByType(BitrateMeterBar).props.bitrateMbps).toBe(13.93);
    // ScanBadge stays mounted for its 160 ms exit fade.
    await Renderer.act(async () => { jest.advanceTimersByTime(300); });
    expect(renderedText(card)).not.toContain('Scanning streams...');
    await closeSpecs();
    const strip = renderedText(renderer.root.findByProps({focusId: 'detail_specs_btn'}));
    expect(strip).toContain('13.93 Mbps');
    expect(strip).toContain('Dolby Digital Plus');
    expect(inspect).toHaveBeenCalledTimes(2);
    expect(renderer.root.findByType('Video' as any)).toBe(video);
  }, 30000);

  test('Next Episode reads cached specs immediately and a skipped probe ends the skeleton', async () => {
    await openEpisodeList();
    await tapPoster('series_start');
    await AsyncStorage.setItem('mediainfo_v9_' + files[3].name, JSON.stringify(fullSpecs));
    await tapPoster('detail_next_ep_btn');
    await tapPoster('detail_next_ep_btn');
    const strip = () => renderedText(renderer.root.findByProps({focusId: 'detail_specs_btn'}));
    expect(strip()).toContain('13.93 Mbps');
    await Renderer.act(async () => { jest.advanceTimersByTime(500); });
    expect(NativeModules.MediaInfoModule.inspectMedia).not.toHaveBeenCalled();
    NativeModules.MediaInfoModule.inspectMedia.mockResolvedValueOnce(null);
    await tapPoster('detail_next_ep_btn');
    expect(strip()).not.toContain('13.93 Mbps');
    await Renderer.act(async () => { jest.advanceTimersByTime(2499); });
    expect(NativeModules.MediaInfoModule.inspectMedia).not.toHaveBeenCalled();
    await Renderer.act(async () => { jest.advanceTimersByTime(1); });
    expect(NativeModules.MediaInfoModule.inspectMedia).toHaveBeenCalledTimes(1);
    await pressControl('detail_specs_btn');
    expect(renderer.root.findByType(MediaSpecsCard).props.status).toBe('unavailable');
  }, 20000);

  test('a stalled inline inspection stops showing the loader but can still publish valid late specs', async () => {
    await openEpisodeList();
    await tapPoster('series_start');
    let finish!: (data: unknown) => void;
    NativeModules.MediaInfoModule.inspectMedia.mockImplementationOnce(() => new Promise(done => { finish = done; }));
    await tapPoster('detail_next_ep_btn');
    await Renderer.act(async () => { jest.advanceTimersByTime(2500); });
    await pressControl('detail_specs_btn');
    const card = renderer.root.findByType(MediaSpecsCard);
    expect(card.props.status).toBe('scanning');
    await Renderer.act(async () => { jest.advanceTimersByTime(45000); });
    expect(card.props.status).toBe('unavailable');
    await Renderer.act(async () => finish(fullSpecs));
    expect(card.props.status).toBe('ready');
    expect(renderer.root.findByType('Video' as any).props.source.uri).toContain('S01E02');
  }, 20000);

  test('rapid Next previews each episode but loads only the final stream and ignores cancelled callbacks', async () => {
    await openEpisodeList();
    await tapPoster('fcard_0');
    await tapPoster('detail_play_btn');
    const video = renderer.root.findByType('Video' as any);
    const previous = video.props;
    const httpError = {error: {errorString: 'ExoPlaybackException: ERROR_CODE_IO_BAD_HTTP_STATUS'}};
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    vault.prepareArchivePlayback.mockClear();
    try {
      for (let n = 2; n <= 8; n++) {
        await tapPoster('detail_next_ep_btn');
        expect(renderedText(renderer.root.findByProps({focusId: 'detail_next_ep_btn'}))).toContain('S01E0' + (n + 1));
        await Renderer.act(async () => { jest.advanceTimersByTime(60); });
      }
      expect(vault.prepareArchivePlayback).not.toHaveBeenCalled();
      await Renderer.act(async () => {
        previous.onError(httpError);
        previous.onEnd();
        jest.advanceTimersByTime(340);
      });
      expect(vault.prepareArchivePlayback).toHaveBeenCalledTimes(1);
      expect(video.props.source.uri).toContain('S01E08');
      await Renderer.act(async () => {
        video.props.onError(httpError);
        video.props.onLoadStart();
        previous.onError(httpError);
      });
      expect(alert).not.toHaveBeenCalled();
      expect(renderer.root.findByType('Video' as any)).toBe(video);
      expect(renderer.root.findAllByProps({testID: 'miniplayer'})).toHaveLength(0);
      // A real failure from the newly started source must still reach the user.
      await Renderer.act(async () => video.props.onError(httpError));
      expect(alert).toHaveBeenCalledWith('Playback error', expect.any(String));
    } finally { alert.mockRestore(); }
  }, 30000);

  test('two presses before repaint stop the old proxy once before resolving the last episode', async () => {
    await openEpisodeList();
    const old = 'http://127.0.0.1:42/zip/prior/episode.mkv';
    vault.prepareArchivePlayback.mockResolvedValueOnce(old);
    await tapPoster('series_start');
    const video = renderer.root.findByType('Video' as any);
    const next = renderer.root.findByProps({focusId: 'detail_next_ep_btn'}).props.onPress;
    let stopped!: () => void;
    vault.stopArchivePlayback.mockImplementationOnce(() => new Promise<void>(done => { stopped = done; }));
    await Renderer.act(async () => { next(); next(); });
    expect(clearSource).toHaveBeenCalledTimes(1);
    expect(vault.stopArchivePlayback).toHaveBeenCalledWith(old);
    await Renderer.act(async () => { jest.advanceTimersByTime(400); });
    expect(vault.prepareArchivePlayback).toHaveBeenCalledTimes(1);
    await Renderer.act(async () => stopped());
    expect(video.props.source.uri).toContain('S01E03');
    expect(vault.stopArchivePlayback).toHaveBeenCalledTimes(1);
  }, 20000);

  test('a superseded native registration is retired before starting the latest episode', async () => {
    await openEpisodeList();
    await tapPoster('series_start');
    let finish!: (url: string) => void;
    vault.prepareArchivePlayback.mockClear();
    vault.prepareArchivePlayback.mockImplementationOnce(() => new Promise<string>(done => { finish = done; }));
    for (let i = 0; i < 2; i++) {
      await tapPoster('detail_next_ep_btn');
      await Renderer.act(async () => { jest.advanceTimersByTime(400); });
    }
    expect(vault.prepareArchivePlayback).toHaveBeenCalledTimes(1);
    const stale = 'http://127.0.0.1:42/zip/stale/episode.mkv';
    await Renderer.act(async () => finish(stale));
    expect(vault.stopArchivePlayback).toHaveBeenCalledWith(stale);
    expect(vault.prepareArchivePlayback).toHaveBeenCalledTimes(2);
    expect(renderer.root.findByType('Video' as any).props.source.uri).toContain('S01E03');
  }, 20000);

  test('static Next Episode replaces Details without starting playback or losing the series list', async () => {
    const list = await openEpisodeList();
    await tapPoster('fcard_0');
    await tapPoster('detail_next_ep_btn');
    const page = renderer.root.findByProps({testID: 'detail-content'});
    expect(renderedText(page.findByProps({testID: 'detail-meta-row'}))).toContain('S01E02');
    expect(renderedText(page.findByProps({focusId: 'detail_next_ep_btn'}))).toContain('S01E03');
    expect(page.findByProps({focusId: 'detail_play_btn'})).toBeTruthy();
    expect(renderer.root.findAllByType('Video' as any)).toHaveLength(0);
    await tapPoster('detail_back_btn');
    expect(renderer.root.findByProps({testID: 'series-detail'})).toBe(list);
    await tapPoster('f_back');
    await tapPoster('card_0');
    expect(renderer.root.findByProps({testID: 'series-detail'})).toBeTruthy();
  }, 20000);

  test('collapsing during Next Episode discards the late source and restores the interactive episode list', async () => {
    await openEpisodeList();
    await tapPoster('fcard_0');
    await tapPoster('detail_play_btn');
    let finish!: (uri: string) => void;
    vault.prepareArchivePlayback.mockImplementationOnce(() => new Promise<string>(done => { finish = done; }));
    await tapPoster('detail_next_ep_btn');
    await Renderer.act(async () => { jest.advanceTimersByTime(400); });
    await tapPoster('player_back');
    await settleDock();
    const stale = 'http://127.0.0.1:42/zip/abandoned/episode.mkv';
    await Renderer.act(async () => finish(stale));
    expect(vault.stopArchivePlayback).toHaveBeenCalledWith(stale);
    expect(renderer.root.findByType('Video' as any).props.source.uri).toContain('S01E01');
    expect(renderer.root.findByProps({testID: 'miniplayer'})).toBeTruthy();
    const timing = require('react-native-reanimated').withTiming;
    timing.mockClear();
    await tapPoster('fcard_1');
    expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 140}));
    expect(StyleSheet.flatten(renderer.root.findByProps({testID: 'watch-details'}).props.style))
      .toMatchObject({opacity: 1, transform: [{translateY: 0}, {scale: 1}]});
    await tapPoster('detail_back_btn');
    expect(timing).toHaveBeenCalledWith(0, expect.objectContaining({duration: 130}), expect.any(Function));
    await tapPoster('f_back');
    expect(renderer.root.findByProps({testID: 'dock-tabs'})).toBeTruthy();
  }, 20000);
});

test.each(['Beacon', 'From'].flatMap(name => [false, true].map(docked => ({name, docked}))))(
  'Home flies a movie and More Like This pushes $name over an opaque surface (docked $docked)', async ({name, docked}) => {
  const files = ['Alpha.2024.mkv', 'Beacon.2024.mkv', 'From.S01E02.mkv', 'From.S01E01.mkv'].map((filename, i) => ({
    id: 'flight-' + i, name: filename, mimeType: 'video/x-matroska',
    modifiedTime: '2025-01-0' + (5 - i) + 'T00:00:00Z',
    metadata: {title: filename.split('.')[0], poster: TMDB_IMAGES + '/w342/' + filename + '.jpg', originalLanguage: 'en', genreIds: [18]},
  }));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  const timing = require('react-native-reanimated').withTiming;
  const previous = timing.getMockImplementation();
  if (docked) {
    const row = watchRecord({name: 'Winter.2024.mkv'}, '/0:/', 'https://library', {}, 80, 800, 1)!;
    await AsyncStorage.setItem('gdstream.userData.test-user.watchHistory', JSON.stringify([row]));
  }
  await mount();
  if (docked) {
    await pressControl('cw_play_0');
    await firstFrame();
    await pressControl('player_back');
    await settleDock();
  }
  const card = renderer.root.findByProps({focusId: 'card_0'});
  const art = card.findByProps({testID: 'catalog-artwork'});
  art.props.onLayout({nativeEvent: {layout: {x: 0, y: 0, width: 100, height: 150}}});
  await Renderer.act(async () => art.findByType(Image).props.onLoad!({} as any));
  const press = {nativeEvent: {pageX: 90, pageY: 120, locationX: 40, locationY: 40}};
  measureMovieCard(card);
  await Renderer.act(async () => card.props.onPress(press));
  expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 240}), expect.any(Function));
  await settleDock();
  const related = renderer.root.find(node => node.props.focusId?.startsWith('detail_related_') &&
    node.props.accessibilityLabel === 'Details • ' + name);
  timing.mockClear();
  timing.mockImplementation((to: number, options: any, done?: Function) =>
    to === 1 && options?.duration === 140 ? .5 : previous(to, options, done));
  try {
    await Renderer.act(async () => related.props.onPress(press));
    const style = (testID: string) => StyleSheet.flatten(renderer.root.findByProps({testID}).props.style);
    if (docked) {
      const surface = style(name === 'From' ? 'series-viewport' : 'watch-details');
      expect(surface.zIndex ?? 0).toBeLessThan(style('player-root').zIndex);
      expect(surface.elevation ?? 0).toBeLessThan(style('player-root').elevation);
      expect(renderer.root.findByProps({testID: 'miniplayer'})).toBeTruthy();
    }
    expect(style('related-backing')).toMatchObject({...StyleSheet.absoluteFill, backgroundColor: '#08090D', opacity: 1});
    expect(style(name === 'From' ? 'series-viewport' : 'watch-details')).toMatchObject({
      opacity: .75, transform: [{translateY: 6}, {scale: .985}],
    });
    expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({duration: 140}));
    expect(timing).not.toHaveBeenCalledWith(1, expect.objectContaining({duration: 240}), expect.any(Function));
    expect(renderer.root.findAllByProps({testID: 'poster-flight'})).toHaveLength(0);
    expect(renderer.root.findAllByProps({testID: 'poster-anchor'})).toHaveLength(0);
    expect(renderedText(renderer.root.findByProps({testID: name === 'From' ? 'series-detail' : 'detail-content'}))).toContain(name);
  } finally { timing.mockImplementation(previous); }
}, 20000);

test('Episode Details directly replaces its Series with a recommended show before any new request', async () => {
  const listing = NativeModules.SecurityVault.securePostDirectory;
  const original = listing.getMockImplementation();
  const metadata = {genreIds: [18], originalLanguage: 'en'};
  const files = ['Tantara.S01', 'Vishakha.S01E01.mkv', 'Beacon.2024.mkv'].map((name, i) => ({
    name, mimeType: i ? 'video/x-matroska' : 'folder', modifiedTime: '2025-01-0' + (5 - i) + 'T00:00:00Z',
    metadata: {...metadata, title: name.split('.')[0], mediaType: i === 2 ? 'movie' : 'tv'},
  }));
  listing.mockImplementation(async (path: string) => JSON.stringify({data: {files: path === '/0:/' ? files :
    [{name: 'Tantara.S01E01.mkv', mimeType: 'video/x-matroska', metadata: files[0].metadata}]}}));
  const timing = require('react-native-reanimated').withTiming;
  const previous = timing.getMockImplementation();
  try {
    await mount();
    await tapPoster('card_0');
    await tapPoster('fcard_0');
    await settleDock();
    const related = renderer.root.find(node => node.props.focusId?.startsWith('detail_related_') &&
      node.props.accessibilityLabel === 'Details • Vishakha');
    const catalog = renderer.root.findByProps({testID: 'catalog-frame'});
    timing.mockClear();
    timing.mockImplementation((to: number, options: any, done?: Function) =>
      to === 1 && options?.duration === 140 ? 0 : previous(to, options, done));
    await Renderer.act(async () => related.props.onPress());
    expect(renderer.root.findByProps({testID: 'catalog-frame'})).toBe(catalog);
    expect(StyleSheet.flatten(catalog.findByProps({testID: 'related-backing'}).props.style))
      .toMatchObject({backgroundColor: '#08090D', opacity: 1});
    const incoming = catalog.findByProps({testID: 'series-viewport'});
    expect(StyleSheet.flatten(incoming.props.style)).toMatchObject({opacity: 0, transform: [{translateY: 12}, {scale: .97}]});
    expect(renderedText(incoming)).toContain('Vishakha');
    expect(renderer.root.findAllByProps({testID: 'watch-details'})).toHaveLength(0);
    expect(renderer.root.findAllByProps({testID: 'poster-flight'})).toHaveLength(0);
    expect(timing).not.toHaveBeenCalledWith(0, expect.objectContaining({duration: 130}), expect.any(Function));
  } finally { timing.mockImplementation(previous); listing.mockImplementation(original); }
}, 20000);

test.each(['From', 'Beacon'])('More Like This opens %s at the correct level and keeps playback in PiP', async name => {
  const files = ['Alpha.2024.mkv', 'Beacon.2024.mkv', 'From.S01E02.1080p.mkv', 'From.S01E01.1080p.mkv']
    .map((filename, i) => ({id: 'related-' + i, name: filename, mimeType: 'video/x-matroska',
      modifiedTime: '2025-01-0' + (5 - i) + 'T00:00:00Z',
      metadata: {title: filename.split('.')[0], originalLanguage: 'en', genreIds: [18]}}));
  NativeModules.SecurityVault.securePostDirectory.mockResolvedValueOnce(JSON.stringify({data: {files}}));
  await mount();
  await tapPoster('card_0');
  await tapPoster('detail_play_btn');
  const video = renderer.root.findByType('Video' as any);
  await settleDock();
  const card = renderer.root.find(node => node.props.focusId?.startsWith('detail_related_') &&
    node.props.accessibilityLabel === 'Details • ' + name);
  // Hold the dock halfway. The destination must already be opaque without
  // advancing timers or calling the spring completion callback.
  const spring = require('react-native-reanimated').withSpring;
  const original = spring.getMockImplementation();
  spring.mockImplementation((to: number) => to === 1 ? 0.6 : to);
  try {
    await tapPoster(card.props.focusId);
    const destination = name === 'From' ? 'series-viewport' : 'watch-details';
    expect(StyleSheet.flatten(renderer.root.findByProps({testID: destination}).props.style).opacity).toBe(1);
    expect(renderer.root.findByProps({testID: 'miniplayer'})).toBeTruthy();
  } finally { spring.mockImplementation(original); }
  expect(renderer.root.findByType('Video' as any)).toBe(video);
  expect(video.props.source.uri).toContain('Alpha');
  if (name === 'From') {
    expect(renderer.root.findByProps({testID: 'series-detail'})).toBeTruthy();
    expect(renderer.root.findByProps({focusId: 'fcard_1'})).toBeTruthy();
    expect(renderer.root.findAllByProps({testID: 'detail-content'})).toHaveLength(0);
  } else {
    expect(renderedText(renderer.root.findByProps({testID: 'detail-content'}))).toContain('Beacon');
    expect(renderer.root.findByProps({focusId: 'detail_play_btn'})).toBeTruthy();
  }
}, 30000);
