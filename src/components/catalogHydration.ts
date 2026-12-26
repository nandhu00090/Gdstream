import AsyncStorage from '@react-native-async-storage/async-storage';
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

  // Compare only siblings in the same Drive listing. Keep canonical
  // TMDB records for other folders that still use those titles.
  reconcileFolders(previous: any[], incoming: any[]) {
    const folders = new Map(previous.filter(file => file.id && file.mimeType?.includes('folder'))
      .map(file => [file.id, file]));
    const changed = new Set<string>();
    for (const file of incoming) {
      if (!file.mimeType?.includes('folder')) continue;
      const old = folders.get(file.id);
      const before = old?.metadata?.tmdbId || old?.tmdbId;
      const after = file.metadata?.tmdbId || file.tmdbId;
      if (old && (old.name !== file.name || (before && after && before !== after))) {
        changed.add(old.name);
        changed.add(file.name);
      }
    }
    for (const name of changed) {
      const keys = [true, false].map(folder => metadataCacheKey(parseMediaFilename(name, folder)));
      this.remove(keys.filter(key => this.titles.has(key)));
    }
    return changed;
  }

  forFiles(files: any[]) {
    const entries: Record<string, DiscoveryMeta> = {};
    for (const file of files) {
      if (!file?.name) continue;
      const series = isSeriesContainerItem(file, file._studioInfo);
      const pending = file.mimeType?.includes('folder') && !file._studioInfo && !series;
      const info = parseMediaFilename(file.name, series || pending);
      const key = metadataCacheKey(info);
      const cached = this.get(key);
      // A folder awaiting classification cannot inherit a namesake movie.
      if (pending && !(cached?.mediaType === 'tv' && cached.tmdbId)) continue;
      if (file.metadata?.mediaType === 'tv' && file.metadata.tmdbId && cached?.tmdbId &&
          file.metadata.tmdbId !== cached.tmdbId) {
        this.remove([key]);
        continue;
      }
      if (isUsableCachedMetadata(cached, info)) entries[file.name] = cached!;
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
    const previous = this.get(key);
    const rematched = meta.mediaType === 'tv' && meta.tmdbId &&
      (previous?.mediaType === 'movie' || (previous?.tmdbId && previous.tmdbId !== meta.tmdbId));
    const merged = rematched ? meta : mergeTitleMetadata(previous, meta);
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
