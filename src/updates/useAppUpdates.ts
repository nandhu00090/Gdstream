import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, DeviceEventEmitter, NativeModules, PermissionsAndroid, Platform} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {parseUpdatePayload, type Release} from './release';

const updater = NativeModules.AppUpdater;
type Phase = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'installing' | 'permission' | 'current' | 'error';
type Model = {phase: Phase; modal: boolean; banner: boolean; current: string; release?: Release; message: string;
  speed: number; percent: number; bytes: number; total: number};
const initial: Model = {phase: 'idle', modal: false, banner: false, current: '', message: '', speed: 0, percent: 0, bytes: 0, total: 0};
type Reason = 'startup' | 'settings' | 'notification' | 'action';

export function useAppUpdates(active: boolean, atHome: boolean) {
  const [model, setModel] = useState(initial);
  const state = useRef(initial);
  const live = useRef(false);
  const sequence = useRef(0);
  const pending = useRef<Promise<Release> | null>(null);
  const dismissed = useRef('');
  const patch = useCallback((change: Partial<Model>) => {
    if (!live.current) return;
    state.current = {...state.current, ...change};
    setModel(state.current);
  }, []);
  const install = useCallback(async () => {
    patch({phase: 'installing', message: ''});
    try { await updater.installDownloadedApk(); }
    catch (e) {
      const error = e as Error & {code?: string};
      patch({phase: error.code === 'UPDATE_PERMISSION' ? 'permission' : 'error',
        message: error.message || 'Could not open the installer.'});
    }
  }, [patch]);
  const download = useCallback(async (release: Release) => {
    if (['installing', 'downloading'].includes(state.current.phase)) return;
    patch({release, phase: 'downloading', modal: true, banner: false, message: '', speed: 0, percent: 0, bytes: 0, total: release.apkSizeBytes});
    try { await updater.downloadAndInstallUpdate(release.apkUrl); }
    catch (e) { patch({phase: 'error', message: (e as Error).message || 'Download failed. Try again.'}); }
  }, [patch]);
  const check = useCallback(async (reason: Reason) => {
    if (!updater || !live.current) return;
    const interactive = reason !== 'startup';
    if (!interactive && state.current.modal) return;
    const id = ++sequence.current;
    if (interactive) patch({modal: true, banner: false, message: ''});
    if (['installing', 'downloading'].includes(state.current.phase)) return;
    if (state.current.phase === 'ready' && (reason === 'notification' || reason === 'action')) {
      if (reason === 'action') await install();
      return;
    }
    if (interactive && state.current.phase !== 'ready') patch({phase: 'checking'});
    try {
      if (!pending.current) pending.current = Promise.resolve(updater.checkForUpdate()).then(parseUpdatePayload)
        .finally(() => { pending.current = null; });
      const release = await pending.current;
      if (!live.current || sequence.current !== id || ['installing', 'permission', 'downloading'].includes(state.current.phase)) return;
      if (state.current.phase === 'ready' && state.current.release?.latestVersion === release.latestVersion) {
        if (reason === 'action') await install();
        return;
      }
      if (release.updateAvailable) {
        patch({release, current: release.currentVersion, phase: 'available', message: '',
          banner: !state.current.modal && dismissed.current !== release.latestVersion});
        if (reason === 'action') await download(release);
      } else patch({release, current: release.currentVersion, phase: 'current', banner: false});
    } catch (_) {
      if (live.current && sequence.current === id && interactive && state.current.phase !== 'ready')
        patch({phase: 'error', message: 'Could not check GitHub Releases. Check your connection and try again.'});
    }
  }, [patch, download, install]);

  useEffect(() => {
    if (!active || !updater || Platform.OS !== 'android') return;
    live.current = true;
    const consume = async (startup: boolean) => {
      const intent = await updater.consumeUpdateIntent().catch(() => null);
      if (intent) await check(intent.autoStartDownload ? 'action' : 'notification');
      else if (startup) await check('startup');
    };
    const notified = DeviceEventEmitter.addListener('UpdateNotification', () => { void consume(false); });
    const progress = DeviceEventEmitter.addListener('UpdateDownloadProgress', p => {
      patch({speed: p.speed || 0, percent: p.percent, bytes: p.downloadedBytes, total: p.totalBytes});
    });
    const transfer = DeviceEventEmitter.addListener('UpdateTransferState', event => {
      let release: Release;
      try { release = parseUpdatePayload(event.release); } catch { return; }
      if (!release.updateAvailable) return;
      const shared = {release, current: release.currentVersion, message: event.error || ''};
      if (event.phase === 'downloading') patch({...shared, phase: 'downloading', modal: true, banner: false});
      else if (event.phase === 'installing' || event.phase === 'permission') {
        sequence.current++;
        patch({...shared, phase: event.phase, modal: true, banner: false});
      } else if (event.phase === 'installFailed') {
        sequence.current++;
        patch({...shared, phase: 'error', modal: true, banner: false});
      } else if (event.phase === 'ready') patch({...shared, phase: 'ready', banner: !state.current.modal && dismissed.current !== release.latestVersion});
      else if (state.current.phase === 'downloading' || state.current.modal) {
        patch({...shared, phase: event.phase === 'failed' ? 'error' : 'available'});
      }
    });
    updater.setUpdatesActive(true);
    updater.getInstalledVersion().then((v: {versionName: string}) => patch({current: v.versionName})).catch(() => {});
    void consume(true);
    return () => {
      live.current = false; sequence.current++;
      notified.remove(); progress.remove(); transfer.remove();
      updater.setUpdatesActive(false);
    };
  }, [active, patch, check]);

  useEffect(() => {
    if (!active || !atHome || Platform.isTV || model.modal || !updater || Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
        if (await PermissionsAndroid.check(permission) || await AsyncStorage.getItem('gdstream.updatePermissionAsked') || cancelled || AppState.currentState === 'background') return;
        await PermissionsAndroid.request(permission, {title: 'Onyx notifications',
          message: 'Get new title alerts, download progress and app updates.', buttonPositive: 'Continue', buttonNegative: 'Later'});
        await AsyncStorage.setItem('gdstream.updatePermissionAsked', '1');
      } catch { /* Notification permission is optional. */ }
    }, 1800);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, atHome, model.modal]);

  const dismiss = useCallback(() => {
    if (['installing', 'downloading'].includes(state.current.phase)) return;
    sequence.current++;
    dismissed.current = state.current.release?.latestVersion || '';
    patch({modal: false, banner: false, phase: state.current.phase === 'checking' ? 'idle' : state.current.phase});
  }, [patch]);
  return {model, supported: !!updater && Platform.OS === 'android', check: () => check('settings'),
    open: () => patch({modal: true, banner: false}), dismiss, submit: () => {
      if (model.phase === 'ready' || model.phase === 'permission') return install();
      if (model.phase === 'installing') return;
      if (model.phase === 'available' && model.release) return download(model.release);
      return check('settings');
    }, cancel: async () => {
      try { await updater.cancelDownload(); }
      catch { patch({message: 'Could not cancel the download. Try again.'}); }
    }};
}
export type AppUpdates = ReturnType<typeof useAppUpdates>;
