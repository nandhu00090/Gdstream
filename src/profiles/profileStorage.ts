import AsyncStorage from '@react-native-async-storage/async-storage';
import { type MyListEntry, type WatchEntry, mergeChanges, mergeWatchFields } from '../auth/cloudSync';
import { ProfileCloudSync, logProfileSyncError } from './profileCloudSync';
import { readLegacyProfileData } from './legacyProfileData';
import { checkProfilePin, pinLockedUntil } from './pinAttempts';
import { hashProfilePin, legacyPinSalt, uniqueId } from './profilePin';
import {
  applyMutation,
  emptyAccount,
  emptyData,
  getLaunchProfileRoute,
  PROFILE_AVATARS,
  type Account,
  type Mutation,
  type Profile,
  type Preferences,
} from './profileModel';
export { MAX_PROFILES, PROFILE_AVATARS, getLaunchProfileRoute } from './profileModel';
export { hashProfilePin, verifyProfilePin } from './profilePin';

type Cache = { base: Account; pending: Mutation[]; activeProfileId: string | null; rememberLastProfile: boolean };
const writes = new Map<string, Promise<void>>();
function validateName(name: string) {
  const clean = name.trim();
  if (!clean || Array.from(clean).length > 20) throw new Error('Use a profile name between 1 and 20 characters.');
  return clean;
}
function validateAvatar(id: string) {
  if (!PROFILE_AVATARS.some(a => a.id === id)) throw new Error('Choose an Onyx avatar.');
  return id;
}

export class ProfileStore {
  private diskKey: string;
  private cache: Cache = { base: emptyAccount(), pending: [], activeProfileId: null, rememberLastProfile: false };
  private account = this.cache.base;
  private verified = new Map<string, string>(); // Memory only. A changed PIN invalidates the old selection.
  private listeners = new Set<() => void>();
  private ready?: Promise<void>;
  private sessionSelection = false;
  private syncing?: Promise<void>;
  private refreshNeeded = false;
  private flushAgain = false;
  private active = true;
  private timer?: ReturnType<typeof setTimeout>;
  private cloud: ProfileCloudSync;
  private inflight = new Set<Mutation>();
  private lastError: string | null = null;
  private snapshot = this.view();

  constructor(readonly uid: string, private token: () => string | undefined) {
    this.diskKey = 'gdstream.profiles.v1.' + encodeURIComponent(uid);
    this.cloud = new ProfileCloudSync(uid, token);
  }
  private view() {
    const { profiles } = this.account;
    const selected =
      profiles.find(p => p.id === this.cache.activeProfileId) || (profiles.length === 1 ? profiles[0] : null);
    const activeProfile =
      selected &&
      (profiles.length === 1 || this.cache.rememberLastProfile || this.sessionSelection) &&
      (!selected.pinHash || this.verified.get(selected.id) === selected.pinHash)
        ? selected
        : null;
    return {
      ...this.account,
      activeProfile,
      activeProfileId: selected?.id || null,
      rememberLastProfile: this.cache.rememberLastProfile,
      syncError: this.lastError,
    };
  }
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  // A floating player's journal stays current without invalidating every
  // profile subscriber. Real edits, profile changes and sync errors still publish.
  private pendingCheckpoint = false;
  watchRows(id?: string) {
    if (!id || this.snapshot.activeProfile?.id !== id) return;
    return this.account.profiles.find(profile => profile.id === id)?.continueWatching;
  }
  publishCheckpoint() {
    if (this.pendingCheckpoint) this.publish();
  }
  private publish() {
    this.pendingCheckpoint = false;
    this.snapshot = this.view();
    for (const listener of this.listeners) listener();
  }
  private rebuild() {
    const previous = this.account;
    this.account = this.cache.base;
    for (const op of this.cache.pending) {
      try {
        this.account = applyMutation(this.account, op);
      } catch {
        /* The authoritative replay resolves concurrent deletion/capacity conflicts. */
      }
    }
    // Acknowledging our own journal entry is not a new remote edit.
    if (this.pendingCheckpoint && this.lastError === this.snapshot.syncError &&
        previous.firstProfileId === this.account.firstProfileId &&
        previous.legacyMigrationDone === this.account.legacyMigrationDone &&
        previous.profiles.length === this.account.profiles.length &&
        previous.profiles.every((profile, i) => profile === this.account.profiles[i] ||
          JSON.stringify(profile) === JSON.stringify(this.account.profiles[i]))) return;
    this.publish();
  }
  private persist() {
    const value = JSON.stringify(this.cache);
    const pending = (writes.get(this.diskKey) || Promise.resolve())
      .catch(() => {})
      .then(() => AsyncStorage.setItem(this.diskKey, value));
    writes.set(this.diskKey, pending);
    void pending
      .finally(() => {
        if (writes.get(this.diskKey) === pending) writes.delete(this.diskKey);
      })
      .catch(() => {});
    return pending;
  }
  hydrateLocal() {
    return (this.ready ??= (async () => {
      await writes.get(this.diskKey);
      const raw = await AsyncStorage.getItem(this.diskKey);
      if (raw) {
        this.cache = JSON.parse(raw);
        this.rebuild();
      }
    })().catch(error => {
      logProfileSyncError(error);
      this.lastError = String(error);
      this.publish();
    }));
  }
  hydrateProfilesFromCloud = async (uid = this.uid) => {
    if (uid !== this.uid) throw new Error('Profile account mismatch.');
    this.refreshNeeded = true;
    await this.flush();
    return this.snapshot;
  };
  private schedule(delay: number) {
    if (this.active && !this.timer)
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.flush();
      }, delay);
  }
  open() {
    this.active = true;
  }
  close() {
    this.active = false;
    clearTimeout(this.timer);
    this.timer = undefined;
  }
  flush = async () => {
    await this.hydrateLocal();
    if (this.syncing) {
      this.flushAgain = true;
      return this.syncing;
    }
    clearTimeout(this.timer);
    this.timer = undefined;
    this.syncing = (async () => {
      do {
        this.flushAgain = false;
        const ops = [...this.cache.pending],
          refresh = this.refreshNeeded;
        if (!this.active || !this.token() || (!ops.length && !refresh)) return;
        this.refreshNeeded = false;
        this.inflight = new Set(ops);
        const requestToken = this.token();
        try {
          await writes.get(this.diskKey);
          const { account, rejection, repairError } = await this.cloud.sync(this.cache.base, ops, refresh);
          if (!this.active) return;
          let importLegacy: Mutation | undefined;
          const firstId = account.firstProfileId;
          if (
            !this.cache.base.legacyMigrationDone &&
            firstId &&
            account.profiles.some(p => p.id === firstId) &&
            !ops.some(op => op.kind === 'create' && op.id === firstId)
          ) {
            // Another device created the first profile. Contribute this installation's
            // offline rows once, including any progress that only has a filename.
            const data = await readLegacyProfileData(this.uid);
            if (data.myList.length || data.continueWatching.length || Object.keys(data.resume).length) {
              importLegacy = { kind: 'importLegacy', id: firstId, data };
            }
          }
          if (!this.active) return;
          const previousIds = this.cache.base.profiles.map(p => p.id);
          this.cache.base = account;
          this.cache.pending = this.cache.pending.filter(op => !this.inflight.has(op));
          if (importLegacy) {
            this.cache.pending.push(importLegacy);
            this.flushAgain = true;
          }
          this.lastError = repairError?.message ?? rejection;
          if (rejection) logProfileSyncError(rejection);
          this.rebuild();
          await this.persist();
          for (const id of previousIds.filter(old => !account.profiles.some(p => p.id === old))) {
            this.verified.delete(id);
            await AsyncStorage.removeItem('gdstream.profileTracks.' + encodeURIComponent(this.uid) + '.' + id);
          }
          if (repairError) {
            logProfileSyncError(repairError);
            this.refreshNeeded = true;
            this.schedule(60000);
            return;
          }
        } catch (error) {
          this.lastError = error instanceof Error ? error.message : String(error);
          logProfileSyncError(error);
          this.refreshNeeded ||= refresh;
          if (this.flushAgain && this.token() && this.token() !== requestToken) continue;
          this.publish();
          this.schedule(60000);
          return;
        } finally {
          this.inflight.clear();
        }
      } while (this.flushAgain || this.refreshNeeded);
    })().finally(() => {
      this.syncing = undefined;
    });
    return this.syncing;
  };

  // Apply synchronously to the mirror. Coalesce offline progress by profile/media,
  // keeping the batch currently being committed immutable until it is acknowledged.
  private mutate(op: Mutation, immediate = true, deferCheckpoint = false) {
    this.account = applyMutation(this.account, op);
    if (op.kind === 'rows') {
      const previous = this.cache.pending.find(p => p.kind === 'rows' && p.id === op.id && !this.inflight.has(p));
      if (previous?.kind === 'rows') {
        this.cache.pending = this.cache.pending.filter(p => p !== previous);
        op = {
          ...op,
          myList: mergeChanges(previous.myList || [], op.myList || []),
          continueWatching: mergeChanges(
            previous.continueWatching || [],
            op.continueWatching || [],
            Infinity,
            mergeWatchFields,
          ),
        };
      }
    }
    this.cache.pending.push(op);
    if (deferCheckpoint) this.pendingCheckpoint = true;
    else this.publish();
    const saved = this.persist();
    if (immediate) void saved.then(this.flush).catch(() => {});
    else this.schedule(30000);
    return saved;
  }
  hasLegacyUserData = async () => {
    await this.hydrateLocal();
    if (this.account.legacyMigrationDone) return false;
    const hasData = (data: ReturnType<typeof emptyData>) =>
      data.myList.some(r => !r.deleted) ||
      data.continueWatching.some(r => !r.deleted) ||
      !!Object.keys(data.resume).length;
    if (hasData(await readLegacyProfileData(this.uid))) return true;
    if (!this.token()) return false;
    try {
      return hasData(await this.cloud.legacy());
    } catch (error) {
      logProfileSyncError(error);
      return false;
    }
  };
  createProfile = async (name: string, avatarId = PROFILE_AVATARS[0].id, pin?: string) => {
    await this.hydrateLocal();
    const now = Date.now();
    const profile: Profile = {
      id: uniqueId(),
      name: validateName(name),
      avatarId: validateAvatar(avatarId),
      pinHash: pin === undefined ? null : await hashProfilePin(pin),
      createdAt: now,
      updatedAt: now,
      preferences: {},
      ...emptyData(),
    };
    const seed = !this.account.legacyMigrationDone ? await readLegacyProfileData(this.uid) : emptyData();
    if (!this.account.profiles.length) {
      this.cache.activeProfileId = profile.id;
      this.sessionSelection = true;
    }
    await this.mutate({ kind: 'create', id: profile.id, profile, seed });
    return profile.id;
  };
  updateProfile = async (
    id: string,
    changes: { name?: string; avatarId?: string; preferences?: Preferences },
  ) => {
    await this.hydrateLocal();
    const patch = {
      ...(changes.name !== undefined && { name: validateName(changes.name) }),
      ...(changes.avatarId !== undefined && { avatarId: validateAvatar(changes.avatarId) }),
      ...(changes.preferences && { preferences: changes.preferences }),
    };
    await this.mutate({ kind: 'edit', id, at: Date.now(), patch });
  };
  deleteProfile = async (id: string) => {
    await this.hydrateLocal();
    await this.mutate({ kind: 'delete', id });
    this.verified.delete(id);
  };
  switchActiveProfile = async (id: string, pin?: string) => {
    const profile = this.account.profiles.find(p => p.id === id);
    if (!profile) throw new Error('Choose an existing profile.');
    if (profile.pinHash) {
      const verified = await this.verifiedPinHash(id, pin || '');
      if (!verified) throw new Error('Incorrect profile PIN.');
      if (this.account.profiles.find(p => p.id === id)?.pinHash !== verified)
        throw new Error('Profile PIN changed.');
      this.verified.set(id, verified);
    }
    this.sessionSelection = true;
    this.cache.activeProfileId = id;
    this.publish();
    await this.persist();
    void this.flush();
  };
  setRememberLastProfile = async (remember: boolean) => {
    await this.hydrateLocal();
    this.cache.rememberLastProfile = remember;
    this.publish();
    await this.persist();
  };
  getLaunchProfileRoute = () =>
    getLaunchProfileRoute(this.account.profiles, this.cache.activeProfileId, this.cache.rememberLastProfile);
  pinLockedUntil = (id: string) => pinLockedUntil(this.uid, id);
  // Return the exact credential verified. Manage mode uses this proof to detect
  // remote PIN changes without invalidating an editor on our own format upgrade.
  verifiedPinHash = async (id: string, pin: string): Promise<string | null> => {
    const hash = this.account.profiles.find(p => p.id === id)?.pinHash;
    if (!hash || !(await checkProfilePin(this.uid, id, pin, hash))) return null;
    const salt = legacyPinSalt(hash);
    const next = salt ? await hashProfilePin(pin, salt) : hash;
    const current = this.account.profiles.find(p => p.id === id)?.pinHash;
    if (current === next) return next;
    if (current !== hash) return null;
    if (this.verified.get(id) === hash) this.verified.set(id, next);
    // mutate publishes immediately, then journals to disk and flushes the cloud
    // in the background. priorPin protects a concurrent PIN change on another device.
    void this.mutate({ kind: 'edit', id, at: Date.now(), priorPin: hash, patch: { pinHash: next } }).catch(error => {
      logProfileSyncError(error);
      this.lastError = String(error);
      this.publish();
    });
    return next;
  };
  verifyProfilePin = async (id: string, pin: string) => !!(await this.verifiedPinHash(id, pin));
  private async changePin(id: string, oldPin: string | null, newPin: string | null) {
    await this.hydrateLocal();
    const profile = this.account.profiles.find(p => p.id === id);
    if (
      !profile ||
      (profile.pinHash ? !(await checkProfilePin(this.uid, id, oldPin || '', profile.pinHash)) : oldPin !== null)
    )
      throw new Error('Incorrect profile PIN.');
    const pinHash = newPin === null ? null : await hashProfilePin(newPin);
    if (pinHash && this.snapshot.activeProfileId === id) this.verified.set(id, pinHash);
    await this.mutate({ kind: 'edit', id, at: Date.now(), patch: { pinHash }, priorPin: profile.pinHash });
  }
  setProfilePin = (id: string, pin: string) => this.changePin(id, null, pin);
  changeProfilePin = (id: string, oldPin: string, newPin: string) => this.changePin(id, oldPin, newPin);
  removeProfilePin = (id: string, oldPin: string) => this.changePin(id, oldPin, null);

  updateRows(id: string, rows: { myList?: MyListEntry[]; continueWatching?: WatchEntry[] }, immediate = false, deferCheckpoint = false) {
    if (id !== this.snapshot.activeProfile?.id || !(rows.myList?.length || rows.continueWatching?.length)) return;
    void this.mutate({ kind: 'rows', id, ...rows }, immediate, deferCheckpoint && !immediate && !rows.myList).catch(error => {
      logProfileSyncError(error);
      this.lastError = String(error);
      this.publish();
    });
  }
}
