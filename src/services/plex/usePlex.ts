import {useEffect, useRef, useState} from 'react';
import {Linking} from 'react-native';
import {activate, clientIdentifier, connect, createPin, discover, loadAccount, PlexError, saveAccount,
  waitForPin, type Account, type Pin, type Server, type Session} from './client';
import {Library} from './library';

type Linked = Account & {lists?: Record<string, string[]>};
type Sheet = 'sources' | 'manage' | 'libraries';

export function usePlex(scope: string) {
  const [sheet, setSheet] = useState<Sheet>();
  const [account, setAccount] = useState<Linked>();
  const [library, setLibrary] = useState<Library>();
  const [pin, setPin] = useState<Pin>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('all');
  const [tested, setTested] = useState<Session>();
  const pending = useRef<AbortController | null>(null);
  const selected = useRef<Library | undefined>(undefined);
  const writes = useRef(Promise.resolve());
  const mounted = useRef(false);
  const top = useRef<() => void>(() => {});
  const list = account?.lists?.[library?.session.server.id || ''] || [];

  function reset() {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setMessage('');
    setPin(undefined);
  }
  function close() { reset(); setSheet(undefined); }
  function change(next?: Library) {
    selected.current?.dispose();
    selected.current = next;
    setLibrary(next);
    setTab('all');
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.abort();
      selected.current?.dispose();
      if (selected.current) void activate();
      selected.current = undefined;
    };
  }, [scope]);
  useEffect(() => {
    setAccount(undefined);
    setTested(undefined);
    setLibrary(undefined);
    setTab('all');
    close();
  }, [scope]);

  function run(task: (signal: AbortSignal) => Promise<void>) {
    reset();
    const job = new AbortController();
    pending.current = job;
    setBusy(true);
    void task(job.signal).catch(error => {
      if (!job.signal.aborted) {
        setPin(undefined);
        setMessage(error instanceof PlexError ? error.message : 'Plex operation failed. Try again.');
      }
    }).finally(() => { if (!job.signal.aborted) setBusy(false); });
  }

  function persist(value?: Linked) {
    const write = writes.current.then(() => saveAccount(scope, value));
    writes.current = write.catch(() => {});
    return write;
  }

  function show(page: Sheet) {
    setSheet(page);
    reset();
    if (!account) run(async signal => {
      await writes.current;
      const saved = await loadAccount(scope);
      if (!signal.aborted) setAccount(saved);
    });
  }

  function login(strong: boolean) {
    run(async signal => {
      const id = await clientIdentifier();
      let token = account?.authToken;
      if (!token) {
        const created = await createPin(id, signal, strong);
        if (signal.aborted) return;
        setPin(created);
        if (strong) void Linking.openURL(created.url).catch(() => {});
        token = await waitForPin(id, created, signal);
        if (signal.aborted) return;
        setPin(undefined);
      }
      const linked = {...await discover(id, token, signal), lists: account?.lists};
      if (signal.aborted) return;
      await persist(linked);
      if (!signal.aborted) {
        setAccount(linked);
        setTested(undefined);
        setSheet('manage');
      }
    });
  }
  function select(server: Server, test = false) {
    run(async signal => {
      const session = await connect(await clientIdentifier(), server, signal);
      if (signal.aborted) return;
      if (!session.sections.length) throw new PlexError('No video libraries available.');
      setTested(session);
      if (test) {
        setMessage('Connected • ' + (session.relay ? 'Relay' : 'Direct HTTPS'));
        return;
      }
      await activate(session);
      if (signal.aborted) { await activate(selected.current?.session); return; }
      change(new Library(session));
      close();
    });
  }
  function drive(disconnect = false) {
    run(async signal => {
      await activate();
      if (signal.aborted) { await activate(selected.current?.session); return; }
      change();
      if (disconnect) {
        setTested(undefined);
        setAccount(undefined);
        await persist();
      }
      if (!signal.aborted) close();
    });
  }
  function filter(keys: string[]) {
    if (!library) return;
    const sections = library.available.filter(s => keys.includes(s.key));
    if (!sections.length) return;
    change(new Library({...library.session, sections}, library.available));
    setTab(tab);
    close();
  }
  function toggle(id: string) {
    if (!library || !account) return;
    const ids = list.includes(id) ? list.filter(key => key !== id) : [id, ...list];
    const updated = {...account, lists: {...account.lists, [library.session.server.id]: ids}};
    setAccount(updated);
    void persist(updated).catch(() => { if (mounted.current) setMessage('Could not save My List.'); });
  }
  return {filter, sheet, show, close, pin, busy, message, login, select, drive, tested, library, account, tab, setTab, top, list, toggle};
}

export type PlexState = ReturnType<typeof usePlex>;
