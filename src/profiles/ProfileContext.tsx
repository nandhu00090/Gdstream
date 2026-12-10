import React, { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { ProfileStore } from './profileStorage';

const ProfileContext = createContext<ProfileStore | null>(null);
export function ProfileProvider({
  uid,
  token,
  children,
}: {
  uid: string;
  token?: string;
  children: React.ReactNode;
}) {
  const current = useRef(token);
  current.current = token;
  const store = useMemo(() => new ProfileStore(uid, () => current.current), [uid]);
  useEffect(() => {
    store.open();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active' && current.current) void store.hydrateProfilesFromCloud();
      if (state === 'background') void store.flush();
    });
    return () => {
      subscription.remove();
      store.close();
    };
  }, [store]);
  useEffect(() => {
    if (token) void store.hydrateProfilesFromCloud();
  }, [token, store]);
  return <ProfileContext.Provider value={store}>{children}</ProfileContext.Provider>;
}
export function useProfileStore() {
  const store = useContext(ProfileContext);
  if (!store) throw new Error('Profiles require an authenticated account.');
  return store;
}
export function useProfiles() {
  const store = useProfileStore();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return { store, ...state };
}
