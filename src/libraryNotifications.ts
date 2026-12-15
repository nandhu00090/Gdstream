import {useEffect, useLayoutEffect, useRef, useState} from 'react';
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
  library: StudioEntry[], describe: (entry: StudioEntry) => Presentation, route: (action: LibraryRoute) => boolean | 'opening', destinationReady = false) {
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

  // Detect the tap during the avatar dock. Only consume it after profile/PIN
  // and session checks, since other intents can also control downloads.
  const [preview, setPreview] = useState(false);
  const [pending, setPending] = useState<{scope: string; action: LibraryRoute; opening?: boolean}>();
  useLayoutEffect(() => {
    if (!bridge?.consumeLibraryIntent) return;
    let active = true;
    const consume = async () => {
      try {
        if (!ready) {
          const incoming = await bridge.hasPendingTitleIntent?.();
          if (active) setPreview(!!incoming);
          return;
        }
        const action: LibraryRoute | null = await bridge.consumeLibraryIntent();
        if (action) setPending({scope, action});
      } catch { /* An unavailable bridge cannot block navigation. */ }
      finally { if (active && ready) setPreview(false); }
    };
    const sub = DeviceEventEmitter.addListener('LibraryNotification', consume);
    void consume();
    return () => { active = false; sub.remove(); };
  }, [scope, ready, bridge]);

  // A stalled bridge or a failed vault initialization must not leave a cover
  // up indefinitely. This timer does not consume a locked profile's intent.
  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(() => setPreview(false), 20000);
    return () => clearTimeout(timer);
  }, [preview]);

  const current = pending?.scope === scope ? pending : undefined;
  useEffect(() => {
    if (!pending) return;
    if (!current || pending.opening) {
      if (!current || destinationReady) setPending(undefined);
    } else if (ready) {
      const result = route(pending.action);
      if (result === 'opening') setPending({...pending, opening: true});
      else if (result) setPending(undefined);
    }
  }, [current, pending, ready, route, destinationReady]);
  const action = current?.action;
  const title = action && ['details', 'play', 'savedDetails', 'savedPlay'].includes(action.kind);
  useEffect(() => {
    if (!title) return;
    // Bound catalog waits even on a stalled folder listing. Discard the
    // pending navigation so late syncs cannot redirect a user browsing Home.
    const timer = setTimeout(() => setPending(value => value?.action === action ? undefined : value), 20000);
    return () => clearTimeout(timer);
  }, [action, title]);
  return preview || (!!title && !(current?.opening && destinationReady));
}
