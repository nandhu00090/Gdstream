import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';
import { waitForLegacyWrites } from '../auth/cloudSync';
import { mergeData, emptyData } from './profileModel';

export async function readLegacyProfileData(uid: string) {
  await waitForLegacyWrites(uid);
  const owner = await AsyncStorage.getItem('gdstream.legacyHistoryOwner');
  const shared = owner === uid;
  const scope = shared ? '' : 'gdstream.account.' + encodeURIComponent(uid) + '.';
  const docs = 'gdstream.userData.' + encodeURIComponent(uid) + '.';
  const allKeys = await AsyncStorage.getAllKeys();
  const timeKeys = allKeys.filter(key => key.startsWith(scope + 'time_') || key.startsWith(scope + 'dur_'));
  const [values, native] = await Promise.all([
    AsyncStorage.getMany([
      docs + 'myList',
      docs + 'watchHistory',
      scope + 'gdstream_cw_history_v2',
      ...(shared ? ['gdstream_watchlist_v1'] : []),
      ...timeKeys,
    ]),
    shared ? NativeModules.VideoPlayerManager?.getAllWatchProgress?.() : null,
  ]);
  const read = (key: string, fallback: string) => JSON.parse(values[key] || fallback);
  const saved = read(scope + 'gdstream_cw_history_v2', '{}');
  const times = { ...native?.times, ...saved.times };
  const durations = { ...native?.durations, ...saved.durations };
  for (const key of timeKeys) {
    const name = key.slice(scope.length);
    if (name.startsWith('time_')) times[name.slice(5)] ??= Number(values[key]);
    else durations[name.slice(4)] ??= Number(values[key]);
  }
  for (const name of saved.removed || []) delete times[name];
  const data = emptyData();
  for (const [name, seconds] of Object.entries(times)) {
    if (Number(seconds) > 0)
      data.resume[name] = { seconds: Number(seconds), duration: Number(durations[name]) || 0 };
  }
  const oldList = shared ? read('gdstream_watchlist_v1', '{}') : {};
  data.myList = Object.entries(oldList)
    .filter(([, value]) => value)
    .map(([mediaKey, value]) => ({
      mediaKey,
      updatedAt: 1,
      deleted: false,
      ...(typeof value === 'string' && { reaction: value }),
    }));
  return mergeData(data, {
    myList: read(docs + 'myList', '[]'),
    continueWatching: read(docs + 'watchHistory', '[]'),
  });
}
