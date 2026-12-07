import AsyncStorage from '@react-native-async-storage/async-storage';

// Coalesce title aliases, canonical details and artwork under their existing storage keys.
// Serialize writes so a slow batch cannot overwrite a newer edit to the same title.
const pending = new Map<string, object | null>();
let timer: ReturnType<typeof setTimeout> | undefined;
let writing = Promise.resolve();

export function stageTmdbRecord(key: string, value: object | null) {
  pending.set(key, value);
  timer ??= setTimeout(flushTmdbRecords, 100);
}

export function flushTmdbRecords() {
  clearTimeout(timer);
  timer = undefined;
  if (!pending.size) return writing;
  writing = writing.then(async () => {
    const batch = new Map(pending);
    pending.clear();
    const removed: string[] = [];
    const values: Record<string, string> = {};
    for (const [key, value] of batch) {
      if (value === null) removed.push(key);
      else values[key] = JSON.stringify(value);
    }
    try {
      if (Object.keys(values).length) await AsyncStorage.setMany(values);
      if (removed.length) await AsyncStorage.removeMany(removed);
    } catch {
      for (const [key, value] of batch) if (!pending.has(key)) pending.set(key, value);
    }
  });
  return writing;
}
