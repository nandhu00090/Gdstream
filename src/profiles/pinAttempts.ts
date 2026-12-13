import AsyncStorage from '@react-native-async-storage/async-storage';
import { verifyProfilePin } from './profilePin';

type Attempt = { id: string; failures: number; until: number };
const limit = 5;
const delays = [30_000, 120_000, 300_000];
const key = (uid: string) => 'gdstream.pinAttempts.v1.' + encodeURIComponent(uid);

// Serialize checks and logout across remounts. Never include PINs or hashes
// in the device-local attempt journal or profile cloud documents.
let pending = Promise.resolve();
function serialize<T>(operation: () => Promise<T>) {
  const result = pending.then(operation);
  pending = result.then(() => {}, () => {});
  return result;
}
async function read(uid: string): Promise<Attempt[]> {
  const raw = await AsyncStorage.getItem(key(uid));
  return raw ? JSON.parse(raw) : [];
}

export function pinLockedUntil(uid: string, id: string) {
  return serialize(async () => (await read(uid)).find(a => a.id === id)?.until ?? 0);
}

export function clearPinAttempts(uid: string) {
  return serialize(() => AsyncStorage.removeItem(key(uid)));
}

export function checkProfilePin(uid: string, id: string, pin: string, hash: string) {
  return serialize(async () => {
    const attempts = await read(uid);
    const previous = attempts.find(a => a.id === id);
    if (previous && previous.until > Date.now()) return false;
    const valid = await verifyProfilePin(pin, hash);
    if (valid && !previous) return true;
    const next = attempts.filter(a => a.id !== id);
    if (!valid) {
      const failures = Math.min((previous?.failures ?? 0) + 1, limit + delays.length - 1);
      const until = failures < limit ? 0 : Date.now() + delays[failures - limit];
      next.push({ id, failures, until });
    }
    if (next.length) await AsyncStorage.setItem(key(uid), JSON.stringify(next));
    else await AsyncStorage.removeItem(key(uid));
    return valid;
  });
}
