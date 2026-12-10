import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  useState,
} from 'react';
import { AppState } from 'react-native';
import { ProfileStore } from './profileStorage';

const ProfileContext = createContext<{
  store: ProfileStore;
  awaitingCloud: boolean;
  authenticated: boolean;
} | null>(null);
type Props = {
  uid: string;
  token?: string;
  children: React.ReactNode;
};
export function ProfileProvider(props: Props) {
  return <AccountProvider key={props.uid} {...props} />;
}
function AccountProvider({ uid, token, children }: Props) {
  const [awaitingCloud, setAwaitingCloud] = useState(true);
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
    let live = true;
    if (token) {
      void store.hydrateProfilesFromCloud(uid).then(() => {
        if (live) setAwaitingCloud(false);
      });
    } else {
      void store.hydrateLocal();
    }
    return () => {
      live = false;
    };
  }, [token, store, uid]);
  const context = useMemo(
    () => ({ store, awaitingCloud, authenticated: !!token }),
    [store, awaitingCloud, token],
  );
  return <ProfileContext.Provider value={context}>{children}</ProfileContext.Provider>;
}
function useAccount() {
  const account = useContext(ProfileContext);
  if (!account) throw new Error('Profiles require an authenticated account.');
  return account;
}
export function useProfileStore() {
  return useAccount().store;
}
export function useProfiles() {
  const { store, awaitingCloud, authenticated } = useAccount();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return { store, ...state, isHydratingProfiles: awaitingCloud && (authenticated || !state.profiles.length) };
}
