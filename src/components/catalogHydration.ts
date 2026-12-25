import AsyncStorage from '@react-native-async-storage/async-storage';
import {Image} from 'react-native';
import {flushTmdbRecords, stageTmdbRecord} from './tmdbDiskWrites';
import {isSeriesContainerItem, isUsableCachedMetadata, metadataCacheKey, parseMediaFilename} from '../../mediaClassification';
import {mergeTitleMetadata, type DiscoveryMeta} from './titleMetadata';

// Keep the existing disk keys so an upgrade can use posters on its first catalog commit.
export class CatalogTitleCache {
  private titles = new Map<string, DiscoveryMeta>();
  private diskKeys = new Set<string>();
  private boot?: Promise<void>;
  private indexed = false;

  hydrate() {
    return this.boot ??= (async () => {
      await flushTmdbRecords();
      const keys = await AsyncStorage.getAllKeys();
      this.diskKeys = new Set(keys.filter(key => key.startsWith('onyx_title_detail_v1_')));
      const titleKeys = keys.filter(key => /^meta_(?:tv_)?v[89]_/.test(key));
      // Bound bridge payloads and SQLite bind parameters for very large libraries.
      for (let i = 0; i < titleKeys.length; i += 400) {
        const rows = await AsyncStorage.getMany(titleKeys.slice(i, i + 400));
        for (const [key, raw] of Object.entries(rows)) {
          try {
            const value = JSON.parse(raw || 'null');
            if (value && typeof value === 'object') this.titles.set(key, mergeTitleMetadata(value, this.titles.get(key)));
          } catch { /* Ignore a single invalid persisted title. */ }
        }
      }
      this.indexed = true;
    })().catch(() => {});
  }

  mayHave(key: string) { return !this.indexed || this.diskKeys.has(key); }
  get(key: string) { return this.titles.get(key); }

  forFiles(files: any[]) {
    const entries: Record<string, DiscoveryMeta> = {};
    for (const file of files) {
      if (!file?.name) continue;
      const info = parseMediaFilename(file.name, isSeriesContainerItem(file, file._studioInfo));
      let cached = this.get(metadataCacheKey(info));
      if (!cached && file.mimeType?.includes('folder') && !file._studioInfo) {
        cached = this.get(metadataCacheKey({...info, isFolder: true}));
        if (cached?.mediaType !== 'tv') continue;
        if (cached.tmdbId) entries[file.name] = cached;
      } else if (isUsableCachedMetadata(cached, info)) entries[file.name] = cached!;
    }
    return entries;
  }

  remove(keys: string[]) {
    for (const key of keys) {
      this.titles.delete(key);
      this.diskKeys.delete(key);
      stageTmdbRecord(key, null);
    }
  }

  stage(key: string, value: object) {
    this.diskKeys.add(key);
    stageTmdbRecord(key, value);
  }

  save(key: string, meta: DiscoveryMeta) {
    const merged = mergeTitleMetadata(this.get(key), meta);
    this.titles.set(key, merged);
    this.stage(key, merged);
  }

  repairBackdropAliases(meta: DiscoveryMeta) {
    if (!meta.tmdbId || !meta.mediaType) return;
    for (const [key, saved] of this.titles) {
      const kind = saved.mediaType || (key.startsWith('meta_tv_') ? 'tv' : 'movie');
      if (saved.tmdbId === meta.tmdbId && kind === meta.mediaType) {
        this.save(key, {...saved, backdrop: meta.backdrop, detailBackdrops: meta.detailBackdrops, backdropCheckedAt: meta.backdropCheckedAt});
      }
    }
  }

  flush = flushTmdbRecords;
}

// Complete the visible wave before pulling any background work. No sleeps between titles.
export async function hydrateInWaves<T>(visible: T[], background: T[], load: (item: T, visible: boolean) => Promise<void>,
  visibleDone: () => void, cancelled: () => boolean) {
  async function wave(items: T[], workers: number, priority: boolean) {
    let next = 0;
    async function worker() {
      while (!cancelled() && next < items.length) await load(items[next++], priority);
    }
    await Promise.all(Array.from({length: Math.min(workers, items.length)}, worker));
  }
  await wave(visible, 8, true);
  if (cancelled()) return;
  visibleDone();
  await wave(background, 4, false);
}

// Replace queued work when the viewport moves. Multiple cells can share one poster or Hero image.
export class ArtworkPrefetch {
  constructor(private readonly concurrency = 4, private readonly limit = 256) {}
  private done = new Set<string>();
  has(uri: string) { return this.done.has(uri); }
  forget(uri: string) { this.done.delete(uri); }
  remember(uri: string) {
    this.done.delete(uri);
    this.done.add(uri);
    if (this.done.size > this.limit) this.done.delete(this.done.values().next().value!);
  }
  private pending = new Set<string>();
  private visible: string[] = [];
  update(uris: (string | undefined)[]) {
    this.visible = [...new Set(uris.filter((uri): uri is string => !!uri && /^https?:\/\//i.test(uri)))];
    this.drain();
  }
  private drain() {
    while (this.pending.size < this.concurrency && this.visible.length) {
      const uri = this.visible.shift()!;
      if (this.pending.has(uri) || this.done.has(uri)) continue;
      this.pending.add(uri);
      void Promise.resolve().then(() => Image.prefetch(uri)).then(ok => {
        if (ok) this.remember(uri);
      }).catch(() => {}).finally(() => { this.pending.delete(uri); this.drain(); });
    }
  }
}
