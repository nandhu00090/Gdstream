import AsyncStorage from '@react-native-async-storage/async-storage';
import {CatalogTitleCache, hydrateInWaves} from '../src/components/catalogHydration';
import {metadataCacheKey, parseMediaFilename} from '../mediaClassification';

jest.mock('@react-native-async-storage/async-storage', () => {
  const disk = new Map<string, string>();
  return {getAllKeys: jest.fn(async () => [...disk.keys()]),
    getMany: jest.fn(async (keys: string[]) => Object.fromEntries(keys.map(key => [key, disk.get(key)]))),
    getItem: jest.fn(), setMany: jest.fn(async (rows: Record<string, string>) => {
      for (const [key, raw] of Object.entries(rows)) disk.set(key, raw);
    })};
});

test('legacy title rows hydrate in one read; new aliases and details share one disk write', async () => {
  jest.useFakeTimers();
  try {
    const files = ['One.2026.mkv', 'Two.2026.mkv'].map(name => ({name}));
    const keys = files.map(f => metadataCacheKey(parseMediaFilename(f.name)));
    const summary = {title: 'One', poster: '/one.jpg', rating: '7.0'};
    const other = {title: 'Two', poster: '/two.jpg'};
    await AsyncStorage.setMany({[keys[0]]: JSON.stringify(summary), unrelated: 'unrelated'});
    jest.mocked(AsyncStorage.setMany).mockClear();
    const cache = new CatalogTitleCache();
    await Promise.all([cache.hydrate(), cache.hydrate()]);
    expect(cache.forFiles(files)).toEqual({[files[0].name]: summary});
    expect(AsyncStorage.getMany).toHaveBeenCalledTimes(1);
    expect(AsyncStorage.getMany).toHaveBeenCalledWith([keys[0]]);
    cache.save(keys[1], other);
    cache.stage('onyx_title_detail_v1_movie_31', {data: {summary: other}});
    expect(cache.forFiles(files)[files[1].name]).toEqual(other);
    expect(AsyncStorage.setMany).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(100);
    expect(AsyncStorage.setMany).toHaveBeenCalledTimes(1);
    expect(AsyncStorage.getItem).not.toHaveBeenCalled();
    const restart = new CatalogTitleCache();
    await restart.hydrate();
    expect(restart.forFiles(files)).toEqual({[files[0].name]: summary, [files[1].name]: other});
  } finally { jest.useRealTimers(); }
});

test('visible titles get eight workers, then offscreen hydration gets four', async () => {
  const seen: number[] = [];
  const peaks = [0, 0];
  const active = [0, 0];
  const firstDone = jest.fn();
  let unblock!: () => void;
  const hold = new Promise<void>(resolve => { unblock = resolve; });
  const scan = hydrateInWaves(Array.from({length: 16}, (_, i) => i), Array.from({length: 12}, (_, i) => i + 16),
    async (i, visible) => {
      const phase = visible ? 0 : 1;
      peaks[phase] = Math.max(peaks[phase], ++active[phase]);
      if (!visible) expect(firstDone).toHaveBeenCalledTimes(1);
      seen.push(i);
      await hold;
      active[phase]--;
    }, firstDone, () => false);
  expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  unblock();
  await scan;
  expect(peaks).toEqual([8, 4]);
  expect(seen.slice(0, 16)).toEqual(Array.from({length: 16}, (_, i) => i));
});
