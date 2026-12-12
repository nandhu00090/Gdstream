import {useCallback, useEffect, useRef, useState} from 'react';
import {Keyboard, NativeModules, ToastAndroid} from 'react-native';
import {navigationHaptics} from './navigationHaptics';

let debugModeEnabled = false;

export function writeDebugLog(tag: string, message: string) {
  if (debugModeEnabled) NativeModules.SecurityVault?.writeDebugLog?.(tag, message);
}

export function isDebugCommand(value: string) {
  return value.trim().toLowerCase() === '/settings/';
}

const key = 'debugModeEnabled';

// Background log producers only need writeDebugLog, never the storage module.
function debugStorage(): typeof import('@react-native-async-storage/async-storage').default {
  const storage = require('@react-native-async-storage/async-storage');
  return storage.default ?? storage;
}

// Native preferences control boot-time exports. A stale JS mirror must never
// re-enable a logger that was explicitly turned off before process death.
async function mirror(enabled: boolean) {
  try {
    await debugStorage().setItem(key, String(enabled));
  } catch {
    // Reconcile on the next mount. The native choice is already durable.
  }
}

// Serialize restores and commands across account remounts. Even a very early
// Search submit must invert the saved choice, not the initial UI value.
let pending = Promise.resolve();

export function useDebugMode() {
  const [enabled, setEnabled] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    pending = pending.then(async () => {
      const [native, cached] = await Promise.all([
        NativeModules.DebugClipboard?.getDebugModeEnabled?.(),
        debugStorage().getItem(key).catch(() => null),
      ]);
      debugModeEnabled = native === true;
      if (live.current) setEnabled(debugModeEnabled);
      if (typeof native === 'boolean' && (cached ?? 'false') !== String(native)) {
        await mirror(native);
      }
    }).catch(() => {
      debugModeEnabled = false;
      if (live.current) setEnabled(false);
    });
    return () => { live.current = false; };
  }, []);

  const change = useCallback((action: 'toggle' | 'disable') => {
    pending = pending.then(async () => {
      const next = action === 'toggle' && !debugModeEnabled;
      const result = await NativeModules.DebugClipboard?.setDebugModeEnabled?.(next);
      if (result !== next) throw new Error('Debug mode unavailable');
      debugModeEnabled = next;
      if (live.current) {
        setEnabled(next);
        ToastAndroid.show(next ? 'Debug Mode Enabled' : 'Debug Mode Disabled', ToastAndroid.SHORT);
      }
      await mirror(next);
    }).catch(() => {
      if (live.current) ToastAndroid.show('Could not change Debug Mode', ToastAndroid.SHORT);
    });
  }, []);

  const toggleFromSearch = useCallback(() => {
    Keyboard.dismiss();
    navigationHaptics.selection();
    change('toggle');
  }, [change]);

  return {enabled, toggleFromSearch, disable: () => change('disable')};
}
