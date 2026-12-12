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

// Public exports require a fresh opt-in each signed-in session. The UI only
// exposes diagnostics after the native writer acknowledges the change.
export function useDebugMode() {
  const [enabled, setEnabled] = useState(false);
  const live = useRef(true);
  const pending = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (debugModeEnabled || pending.current) {
        debugModeEnabled = false;
        NativeModules.DebugClipboard?.setDebugModeEnabled?.(false)?.catch(() => {});
      }
    };
  }, []);

  const change = useCallback(async (next: boolean) => {
    if (pending.current) return;
    pending.current = true;
    try {
      const result = await NativeModules.DebugClipboard?.setDebugModeEnabled?.(next);
      if (!live.current) return;
      if (result !== next) throw new Error('Debug mode unavailable');
      debugModeEnabled = next;
      setEnabled(next);
      ToastAndroid.show(next ? 'Debug Mode Enabled' : 'Debug Mode Disabled', ToastAndroid.SHORT);
    } catch {
      if (live.current) ToastAndroid.show('Could not change Debug Mode', ToastAndroid.SHORT);
    } finally {
      pending.current = false;
    }
  }, []);

  const toggleFromSearch = useCallback(() => {
    Keyboard.dismiss();
    navigationHaptics.selection();
    void change(!debugModeEnabled);
  }, [change]);

  return {enabled, toggleFromSearch, disable: () => void change(false)};
}
