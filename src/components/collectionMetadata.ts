import {flushTmdbRecords, stageTmdbRecord} from './tmdbDiskWrites';
import {TMDB_API} from '../../tmdbEndpoints';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {useEffect, useState} from 'react';
import {catalogJson} from '../../catalogRequests';
import {catalogBatch} from './catalogBatch';

export interface CollectionArt {
  id: number; name: string; poster?: string; backdrop?: string; overview?: string;
}
type Cached = {art: CollectionArt | null; details: boolean; expires: number};
const ttl = 14 * 86400000;
const storageKey = 'tmdb.collections.v1';
const limit = 100;

export const collectionNameKey = (name: string) => name.normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim().replace(/\s+collection$/, '').trim();

function artwork(row: any): CollectionArt {
  return {id: row.id, name: row.name, poster: row.poster_path || undefined,
    backdrop: row.backdrop_path || undefined, overview: row.overview?.trim() || undefined};
}

export class CollectionMetadataCache {
  private entries = new Map<string, Cached>();
  private pending = new Map<string, Promise<CollectionArt | null>>();
  private hydration?: Promise<void>;

  hydrate() {
    return this.hydration ??= flushTmdbRecords().then(() => AsyncStorage.getItem(storageKey)).then(raw => {
      for (const [key, entry] of (JSON.parse(raw || '[]') as [string, Cached][]).slice(-limit)) {
        if (typeof key === 'string' && Number.isFinite(entry?.expires) && (entry.art === null || entry.art?.id > 0))
          this.entries.set(key, entry);
      }
    }).catch(() => {});
  }
  peek(name: string) { return this.entries.get(collectionNameKey(name))?.art; }

  private save(key: string, entry: Cached) {
    this.entries.delete(key);
    this.entries.set(key, entry);
    while (this.entries.size > limit) this.entries.delete(this.entries.keys().next().value!);
    stageTmdbRecord(storageKey, [...this.entries]);
    return entry.art;
  }

  async lookup(name: string, apiKey: string, details = false): Promise<CollectionArt | null> {
    await this.hydrate();
    const key = collectionNameKey(name);
    const hit = this.entries.get(key);
    if (!key || !apiKey) return hit?.art || null;
    const fresh = !!hit && hit.expires > Date.now();
    if (fresh && (!details || hit.details || !hit.art)) {
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit.art;
    }
    const flight = JSON.stringify([key, details]);
    const running = this.pending.get(flight);
    if (running) return running;
    const query = '?api_key=' + encodeURIComponent(apiKey);
    const request = (async () => {
      if (details) {
        const match = await this.lookup(name, apiKey);
        if (!match) return null;
        const raw = await catalogJson(TMDB_API + '/collection/' + match.id + query);
        if (raw?.id !== match.id || !raw.name) throw new Error('Incomplete collection details');
        const full = artwork(raw);
        return this.save(key, {art: {...full, poster: full.poster || match.poster, backdrop: full.backdrop || match.backdrop,
          overview: full.overview || match.overview}, details: true, expires: Date.now() + ttl});
      }
      const raw = await catalogJson(TMDB_API + '/search/collection' + query + '&query=' + encodeURIComponent(key));
      if (!Array.isArray(raw?.results)) throw new Error('Incomplete collection search');
      const match = raw.results.find((row: any) => row.id > 0 && typeof row.name === 'string' && collectionNameKey(row.name) === key);
      return this.save(key, {art: match ? artwork(match) : null, details: false, expires: Date.now() + ttl});
    })().finally(() => this.pending.delete(flight));
    this.pending.set(flight, request);
    return request;
  }
}

const collectionCache = new CollectionMetadataCache();

export function useCollectionMetadata(names: string[], openName: string, apiKey: string, backgroundReady: boolean, visibleNames: React.RefObject<ReadonlySet<string>>, scope: object) {
  const [art, setArt] = useState<Record<string, CollectionArt | null>>({});
  useEffect(() => {
    let active = true;
    const batch = catalogBatch<CollectionArt | null>(changes => {
      if (active) setArt(previous => Object.keys(changes).some(k => previous[k] !== changes[k]) ? {...previous, ...changes} : previous);
    });
    const load = async () => {
      await collectionCache.hydrate();
      if (!active) return;
      const visible = visibleNames.current;
      const queue = [...new Set([openName, ...names.filter(name => visible.has(name)), ...names].filter(Boolean))];
      for (const name of queue) {
        const cached = collectionCache.peek(name);
        if (cached !== undefined) batch.add({[name]: cached});
      }
      batch.flush();
      let next = 0;
      async function worker() {
        while (active && next < queue.length) {
          const name = queue[next++];
          if (!apiKey || (!backgroundReady && name !== openName && !visible.has(name))) continue;
          try {
            const result = await collectionCache.lookup(name, apiKey, name === openName);
            if (active) batch.add({[name]: result});
          } catch { /* Preserve the Drive artwork and retry on the next visit. */ }
        }
      }
      await Promise.all([worker(), worker()]);
      batch.flush();
    };
    void load();
    return () => { active = false; batch.flush(); };
  }, [names, openName, apiKey, backgroundReady, visibleNames, scope]);
  return art;
}
