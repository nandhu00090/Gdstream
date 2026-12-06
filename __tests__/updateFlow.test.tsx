import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {ActivityIndicator, DeviceEventEmitter, NativeModules, PanResponder, StyleSheet, Text} from 'react-native';
import {UpdateModal} from '../src/components/UpdateModal';
import {useAppUpdates, type AppUpdates} from '../src/updates/useAppUpdates';

jest.mock('react-native', () => {
  const rn = jest.requireActual('react-native');
  rn.Platform.OS = 'android';
  rn.NativeModules.AppUpdater = {checkForUpdate: jest.fn(), setUpdatesActive: jest.fn(), getInstalledVersion: jest.fn(),
    consumeUpdateIntent: jest.fn(), downloadAndInstallUpdate: jest.fn(), installDownloadedApk: jest.fn(), cancelDownload: jest.fn()};
  return rn;
});
jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');
jest.mock('@react-native-async-storage/async-storage', () => ({}));

const native = NativeModules.AppUpdater;
const release = {currentVersion: '1.0', latestVersion: '1.5', updateAvailable: true, apkSizeBytes: 2000,
  apkUrl: 'https://github.com/nandhu00090/onyx-releases/releases/download/v1.5/GDStream.apk', releaseNotes: 'Playback improvements'};
let controller: AppUpdates;
let tree: Renderer.ReactTestRenderer;
function Gate({active = true}: {active?: boolean}) {
  controller = useAppUpdates(active, false);
  return <UpdateModal updates={controller} atHome />;
}
beforeEach(() => {
  jest.clearAllMocks();
  native.consumeUpdateIntent.mockResolvedValue(null);
  native.checkForUpdate.mockResolvedValue(release);
  native.getInstalledVersion.mockResolvedValue({versionName: '1.0', versionCode: 100});
  native.downloadAndInstallUpdate.mockResolvedValue(true);
  native.installDownloadedApk.mockResolvedValue(true);
});
afterEach(async () => { await act(async () => tree.unmount()); });

async function expectLoader(label: string, percent?: number) {
  const track = tree.root.findByProps({testID: 'ota-progress'});
  await act(async () => track.props.onLayout({nativeEvent: {layout: {width: 320}}}));
  expect(track.props.accessibilityLabel).toBe(label);
  expect(track.props.accessibilityValue?.now).toBe(percent);
  expect(StyleSheet.flatten(track.props.style)).toMatchObject({height: 3, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.10)'});
  const beam = track.findByProps({testID: percent === undefined ? 'ota-sweep' : 'ota-fill'});
  const style = StyleSheet.flatten(beam.props.style);
  if (percent === undefined) expect(style.backgroundImage).toContain('#FFFFFF');
  else expect(style.backgroundColor).toBe('#FFFFFF');
  expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(0);
}

it('checks after login, offers the banner, and leaves startup usable when the network is offline', async () => {
  await act(async () => { tree = Renderer.create(<Gate active={false} />); });
  expect(native.checkForUpdate).not.toHaveBeenCalled();
  native.checkForUpdate.mockRejectedValueOnce(new Error('offline'));
  await act(async () => tree.update(<Gate />));
  expect(controller.model.modal).toBe(false);
  expect(controller.model.banner).toBe(false);
  await act(async () => controller.check());
  expect(controller.model).toMatchObject({phase: 'available', modal: true});
  await act(async () => controller.dismiss());
  expect(controller.model.banner).toBe(false);
});

it('a normal launch displays the banner; an ordinary notification opens the modal', async () => {
  await act(async () => { tree = Renderer.create(<Gate />); });
  expect(controller.model).toMatchObject({phase: 'available', banner: true, modal: false});
  native.consumeUpdateIntent.mockResolvedValueOnce({autoStartDownload: false});
  await act(async () => { DeviceEventEmitter.emit('UpdateNotification'); });
  expect(controller.model).toMatchObject({phase: 'available', banner: false, modal: true});
  expect(native.downloadAndInstallUpdate).not.toHaveBeenCalled();
});

it('the notification action starts one transfer, protects progress, and reuses the verified APK', async () => {
  native.consumeUpdateIntent.mockResolvedValueOnce({autoStartDownload: true});
  await act(async () => { tree = Renderer.create(<Gate />); });
  expect(native.downloadAndInstallUpdate).toHaveBeenCalledWith(release.apkUrl);
  await act(async () => { DeviceEventEmitter.emit('UpdateDownloadProgress', {percent: 50, downloadedBytes: 1000, totalBytes: 2000}); });
  await act(async () => controller.dismiss());
  expect(controller.model).toMatchObject({phase: 'downloading', modal: true, bytes: 1000, percent: 50});
  await expectLoader('Downloading update', 50);
  await act(async () => { DeviceEventEmitter.emit('UpdateTransferState', {phase: 'installing', release}); });
  await expectLoader('Installing update');
  expect(controller.model.phase).toBe('installing');
  expect(tree.root.findAllByProps({label: 'Install Now'})).toHaveLength(0);
  await act(async () => controller.dismiss());
  expect(controller.model.modal).toBe(true);
  await act(async () => { DeviceEventEmitter.emit('UpdateTransferState', {phase: 'ready', release}); });
  expect(tree.root.findByProps({label: 'Install Now'})).toBeTruthy();
  await act(async () => controller.submit());
  expect(native.installDownloadedApk).toHaveBeenCalledTimes(1);
  expect(native.downloadAndInstallUpdate).toHaveBeenCalledTimes(1);
});

it('can cancel a download and start it again', async () => {
  await act(async () => { tree = Renderer.create(<Gate />); });
  await act(async () => controller.submit());
  await act(async () => controller.cancel());
  expect(native.cancelDownload).toHaveBeenCalledTimes(1);
  await act(async () => { DeviceEventEmitter.emit('UpdateTransferState', {phase: 'cancelled', release}); });
  expect(controller.model.phase).toBe('available');
  await act(async () => controller.submit());
  expect(native.downloadAndInstallUpdate).toHaveBeenCalledTimes(2);
});

it('Later cancels a notification action while release metadata is still loading', async () => {
  let finish!: (value: typeof release) => void;
  native.consumeUpdateIntent.mockResolvedValueOnce({autoStartDownload: true});
  native.checkForUpdate.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await act(async () => { tree = Renderer.create(<Gate />); });
  expect(controller.model).toMatchObject({phase: 'checking', modal: true});
  await expectLoader('Checking for updates');
  await act(async () => controller.dismiss());
  await act(async () => finish(release));
  expect(controller.model.modal).toBe(false);
  expect(native.downloadAndInstallUpdate).not.toHaveBeenCalled();
});

it('shows a clean release highlight and dismisses the Home offer with an upward swipe', async () => {
  native.checkForUpdate.mockResolvedValueOnce({...release, releaseNotes: '### Fixed\n• **Player controls**\n2. Cleaner sheets'});
  const responders = jest.spyOn(PanResponder, 'create');
  try {
    await act(async () => { tree = Renderer.create(<Gate />); });
    const banner = tree.root.findByProps({testID: 'ota-banner'});
    expect(banner.findAllByType(Text).map(node => node.props.children)).toContain('Player controls');
    await act(async () => banner.props.onLayout({nativeEvent: {layout: {height: 64}}}));
    const pan = responders.mock.calls[0][0];
    const event = {} as any;
    const drag = (dy: number) => ({dx: 0, dy, vy: -0.1, numberActiveTouches: 1} as any);
    expect(pan.onMoveShouldSetPanResponderCapture!(event, drag(30))).toBe(false);
    expect(pan.onMoveShouldSetPanResponderCapture!(event, drag(-9))).toBe(true);
    await act(async () => {
      pan.onPanResponderGrant!(event, drag(0));
      pan.onPanResponderMove!(event, drag(-20));
      pan.onPanResponderRelease!(event, drag(-20));
    });
    expect(controller.model).toMatchObject({phase: 'available', banner: false, modal: false});
    expect(native.downloadAndInstallUpdate).not.toHaveBeenCalled();
  } finally { responders.mockRestore(); }
});
