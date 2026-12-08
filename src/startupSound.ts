import AsyncStorage from '@react-native-async-storage/async-storage';
import {AppState, NativeModules} from 'react-native';

const preferenceKey = 'startupSoundEnabled';
let preference: Promise<boolean> | undefined;
let launchConsumed = false;

export function readStartupSoundEnabled(): Promise<boolean> {
  if (!preference) {
    preference = AsyncStorage.getItem(preferenceKey).then(value => value !== 'false').catch(() => {
      // If storage is unavailable, keep this launch quiet and allow a later read.
      preference = undefined;
      return false;
    });
  }
  return preference;
}

export function previewIntroSound() {
  try { NativeModules.IntroSoundModule?.playIntroSound(); } catch { /* Audio is optional at launch. */ }
}

export function stopIntroSound() {
  launchConsumed = true; // Also cancel a cold start still waiting on its preference.
  try { NativeModules.IntroSoundModule?.stopIntroSound(); } catch { /* Allow video to open. */ }
}

export async function setStartupSoundEnabled(enabled: boolean) {
  if (!enabled) stopIntroSound();
  const write = AsyncStorage.setItem(preferenceKey, String(enabled));
  // A newly reopened modal should join the write before reading the switch state.
  preference = write.then(() => enabled, () => {
    preference = undefined;
    return readStartupSoundEnabled();
  });
  await write;
}

export async function playColdStartIntro(revealing: () => boolean) {
  if (launchConsumed) return;
  const enabled = await readStartupSoundEnabled();
  if (launchConsumed || !revealing()) return;
  launchConsumed = true;
  if (enabled && AppState.currentState !== 'background' && AppState.currentState !== 'inactive') {
    previewIntroSound();
  }
}
