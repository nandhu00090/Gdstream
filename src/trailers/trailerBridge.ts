import {DeviceEventEmitter, NativeModules} from 'react-native';
import {writeDebugLog} from '../utils/debugMode';
import {resolveTrailerLanguage} from './trailerPipeline';

export function listenForTrailerRequests() {
  const pending = new Map<string, AbortController>();
  const sub = DeviceEventEmitter.addListener('OnyxTrailerRequest', async event => {
    if (event.cancel) {
      pending.get(event.id)?.abort();
      return;
    }
    const controller = new AbortController();
    pending.set(event.id, controller);
    const vault = NativeModules.SecurityVault;
    try {
      vault.acknowledgeTrailerRequest(event.id);
      const result = await resolveTrailerLanguage(event, writeDebugLog, controller.signal);
      if (!controller.signal.aborted) vault.completeTrailerRequest(event.id, JSON.stringify(result));
    } catch {
      if (!controller.signal.aborted) {
        const candidate = event.ids.find((id: string) => !event.excluded?.includes(id));
        vault.completeTrailerRequest(event.id, JSON.stringify(candidate
          ? {engine: 'web', videoId: candidate}
          : {engine: 'restricted', videoId: event.ids[0]}));
      }
    } finally { pending.delete(event.id); }
  });
  return () => { sub.remove(); pending.forEach(controller => controller.abort()); };
}
