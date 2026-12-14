import type {Session} from './firebaseAuth';

type Access = Pick<Session, 'uid' | 'idToken'>;
type Provider = {
  current: () => Access | null;
  verify: () => Promise<void>;
  refreshing?: Promise<void>;
};

let provider: Provider | undefined;

// LoginGate owns token rotation, native synchronization and sign-out. Never
// read a persisted session here or save credentials in request/cache keys.
export function bindTmdbSession(current: Provider['current'], verify: Provider['verify']) {
  const binding: Provider = {current, verify};
  provider = binding;
  return () => { if (provider === binding) provider = undefined; };
}

export function tmdbSession() {
  const binding = provider;
  const session = binding?.current();
  if (!binding || !session?.idToken) return null;
  return {
    token: session.idToken,
    async refresh() {
      if (binding !== provider || binding.current()?.uid !== session.uid) return null;
      // Parallel artwork/metadata failures share one Firebase refresh. A late
      // 401 for an already rotated token can use the new one immediately.
      if (binding.current()?.idToken === session.idToken) {
        binding.refreshing ??= binding.verify().finally(() => { binding.refreshing = undefined; });
        await binding.refreshing;
      }
      const fresh = binding.current();
      return provider === binding && fresh?.uid === session.uid ? fresh.idToken : null;
    },
  };
}
