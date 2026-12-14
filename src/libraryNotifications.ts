import {useEffect, useRef, useState} from 'react';
import {DeviceEventEmitter, NativeModules, Platform} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {encodeLibraryName} from '../archivePlayback';
import {tmdbImagePath} from '../tmdbEndpoints';
import type {StudioEntry} from './components/studioCatalog';

// Compact, local lookup keys only. They confer no access. Android restricts the
// entry activity to this app and playback still resolves through the live library.
function keyFor(value: string) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < value.length; i++) {
    a = Math.imul(a ^ value.charCodeAt(i), 16777619);
    b = Math.imul(b ^ value.charCodeAt(i), 0x85ebca6b);
  }
  return [a, b].map(n => (n >>> 0).toString(16).padStart(8, '0')).join('');
}

export function titleKeys(entry: StudioEntry) {
  const keys = new Set<string>();
  for (const file of [entry.item, ...(entry.item._versions || []), ...entry.episodes]) {
    if (file._folderId) keys.add(keyFor('id:' + file._folderId));
    if (file.id) keys.add(keyFor('id:' + file.id));
    keys.add(keyFor((file._parentPath || entry.item._parentPath || '/0:/') + encodeLibraryName(file.name)));
  }
  return [...keys];
}

export function catalogDiff(previous: string | null, library: StudioEntry[]) {
  let seen: Set<string> | undefined;
  try {
    const parsed = JSON.parse(previous || 'null');
    if (Array.isArray(parsed) && parsed.length && parsed.every(key => typeof key === 'string')) seen = new Set(parsed);
  } catch { /* Seed a corrupt snapshot silently. */ }
  const next = new Set<string>();
  const added: StudioEntry[] = [];
  for (const entry of library) {
    const keys = titleKeys(entry);
    if (seen && !keys.some(key => seen.has(key) || next.has(key))) added.push(entry);
    keys.forEach(key => next.add(key));
  }
  // Never forget a previously announced title because a folder failed to index.
  seen?.forEach(key => { if (next.size < 20000) next.add(key); });
  return {snapshot: JSON.stringify([...next]), added: added.sort((a, b) => b.upload - a.upload)};
}

type Presentation = {title: string; year?: string; quality?: string; image?: string | null; fallbackImage?: string | null};
export function titleNotice(added: StudioEntry[], card: Presentation) {
  const first = added[0];
  const title = added.length > 1 ? added.length + ' new titles added' : card.title;
  const text = [added.length > 1 ? card.title : first.series ? 'New series' : 'New movie',
    card.year, card.quality].filter(Boolean).join(' • ');
  const image = tmdbImagePath(card.image || '') || tmdbImagePath(card.fallbackImage || '');
  return [titleKeys(first)[0], title, text, image?.split(/[?#]/)[0] || ''] as const;
}

export type LibraryRoute = {kind: 'details' | 'play' | 'savedDetails' | 'savedPlay' | 'downloads' | 'resume' | 'cancel' | 'home'; target: string};

export function useLibraryNotifications(scope: string, ready: boolean, refresh: number | undefined,
  library: StudioEntry[], describe: (entry: StudioEntry) => Presentation, route: (action: LibraryRoute) => boolean) {
  const bridge = Platform.OS === 'android' ? NativeModules.AppUpdater : undefined;
  const latest = useRef({library, describe});
  latest.current = {library, describe};
  const processed = useRef('');
  useEffect(() => {
    if (!bridge?.notifyTitles || !refresh || !ready || !library.length) return;
    const storage = 'onyx.seenTitles.v1.' + keyFor(scope);
    const batch = storage + ':' + refresh;
    if (processed.current === batch) return;
    let cancelled = false;
    // Allow title metadata and artwork to settle without blocking Home.
    const timer = setTimeout(() => {
      void (async () => {
        const old = await AsyncStorage.getItem(storage);
        if (cancelled) return;
        const {snapshot, added} = catalogDiff(old, latest.current.library);
        // Claim every alias, including the silent baseline. A background push
        // and a foreground refresh can arrive in either order.
        if (bridge.claimCatalogTitles) {
          const ids = (JSON.parse(snapshot) as string[]).join(',');
          const claimed: string = await bridge.claimCatalogTitles(ids);
          const fresh = new Set(claimed.split(','));
          for (let i = added.length - 1; i >= 0; i--) {
            if (!titleKeys(added[i]).every(key => fresh.has(key))) added.splice(i, 1);
          }
        }
        if (old !== snapshot) await AsyncStorage.setItem(storage, snapshot);
        if (cancelled) return;
        processed.current = batch;
        if (added.length) bridge.notifyTitles(...titleNotice(added, latest.current.describe(added[0])));
      })().catch(() => { /* Storage or notification permission failure cannot block the catalog. */ });
    }, 2000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [scope, ready, refresh, library.length, bridge]);

  const [pending, setPending] = useState<{scope: string; action: LibraryRoute}>();
  useEffect(() => {
    if (!ready || !bridge?.consumeLibraryIntent) return;
    const consume = () => {
      void bridge.consumeLibraryIntent().then((action: LibraryRoute | null) => {
        if (action) setPending({scope, action});
      }).catch(() => {});
    };
    const sub = DeviceEventEmitter.addListener('LibraryNotification', consume);
    consume();
    return () => sub.remove();
  }, [scope, ready, bridge]);
  useEffect(() => {
    if (pending && (pending.scope !== scope || (ready && route(pending.action)))) setPending(undefined);
  }, [scope, pending, ready, route]);
}
