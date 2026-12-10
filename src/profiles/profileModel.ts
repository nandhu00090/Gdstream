import {
  HISTORY_LIMIT,
  mergeChanges,
  mergeWatchFields,
  type WatchEntry,
  type MyListEntry,
} from '../auth/cloudSync';

export const MAX_PROFILES = 5;
export const PROFILE_AVATARS = [
  ['ruby-obsidian', 'Ruby Obsidian', '#DC345F', '#24101B', '#FF7894'],
  ['liquid-silver', 'Liquid Silver', '#B8C2D2', '#1B202A', '#F2F6FF'],
  ['amber-noir', 'Amber Noir', '#E9A745', '#261D14', '#FFDA91'],
  ['emerald-pulse', 'Emerald Pulse', '#44BB91', '#112321', '#92F3C9'],
  ['cobalt-night', 'Cobalt Night', '#5388E5', '#131C33', '#96C8FF'],
  ['violet-dusk', 'Violet Dusk', '#AE88DC', '#241C31', '#DAC3FF'],
  ['crimson-gold', 'Crimson Gold', '#C44A61', '#291820', '#F8CE83'],
  ['slate-mono', 'Slate Mono', '#909AA7', '#191B21', '#CFD4DC'],
].map(([id, label, accentColor, secondaryColor, glowColor]) => ({
  id,
  label,
  accentColor,
  secondaryColor,
  glowColor,
}));

export interface ProfileData {
  myList: MyListEntry[]; // Membership and its optional reaction share a timestamp/tombstone.
  continueWatching: WatchEntry[];
  // Older native/JS saves only identify a filename. Keep these until its Drive path is known.
  resume: Record<string, { seconds: number; duration: number }>;
}
export type Preferences = { preferredAudioLang?: string; preferredSubtitleLang?: string };
export interface Profile extends ProfileData {
  id: string;
  name: string;
  avatarId: string;
  pinHash: string | null;
  preferences: Preferences;
  createdAt: number;
  updatedAt: number;
}
export interface Account {
  profiles: Profile[];
  legacyMigrationDone: boolean;
  firstProfileId?: string;
}
export const emptyAccount = (): Account => ({ profiles: [], legacyMigrationDone: false });
export const emptyData = (): ProfileData => ({ myList: [], continueWatching: [], resume: {} });
export type Mutation =
  | { kind: 'create'; id: string; profile: Profile; seed: ProfileData }
  | {
      kind: 'edit';
      id: string;
      at: number;
      patch: Partial<Pick<Profile, 'name' | 'avatarId' | 'preferences' | 'pinHash'>>;
      priorPin?: string | null;
    }
  | { kind: 'delete'; id: string }
  | { kind: 'importLegacy'; id: string; data: ProfileData }
  | { kind: 'rows'; id: string; myList?: MyListEntry[]; continueWatching?: WatchEntry[] };

export function mergeData(a: ProfileData, b: Partial<ProfileData>, historyLimit = Infinity): ProfileData {
  const resume = { ...a.resume, ...b.resume };
  const history = mergeChanges(a.continueWatching, b.continueWatching || [], historyLimit, mergeWatchFields);
  for (const row of history) delete resume[row.fileName];
  return {
    myList: mergeChanges(a.myList, b.myList || []),
    continueWatching: history,
    resume,
  };
}

export function applyMutation(state: Account, op: Mutation, cloudLegacy?: ProfileData): Account {
  const profile = state.profiles.find(p => p.id === op.id);
  if (op.kind === 'create') {
    if (profile) return state; // The commit succeeded but its response was lost.
    if (state.profiles.length >= MAX_PROFILES) throw new Error('This account already has five profiles.');
    const first = !state.legacyMigrationDone && !state.profiles.length;
    const created = first ? { ...op.profile, ...mergeData(op.seed, cloudLegacy || {}) } : op.profile;
    return {
      ...state,
      profiles: [...state.profiles, created],
      legacyMigrationDone: true,
      firstProfileId: first ? op.id : state.firstProfileId,
    };
  }
  if (op.kind === 'delete') {
    if (!profile) return state;
    if (state.profiles.length === 1) throw new Error('Keep at least one profile on this account.');
    return { ...state, profiles: state.profiles.filter(p => p !== profile) };
  }
  if (op.kind === 'importLegacy') {
    // The first profile may have been deleted deliberately while this device was offline.
    if (!profile || profile.id !== state.firstProfileId) return state;
    const updated = { ...profile, ...mergeData(op.data, profile) };
    return { ...state, profiles: state.profiles.map(p => (p.id === profile.id ? updated : p)) };
  }
  if (!profile) throw new Error('This profile no longer exists.');
  let updated: Profile;
  if (op.kind === 'edit') {
    if (op.priorPin !== undefined && profile.pinHash !== op.priorPin && profile.pinHash !== op.patch.pinHash)
      throw new Error('The profile PIN changed on another device.');
    updated = {
      ...profile,
      ...op.patch,
      preferences: { ...profile.preferences, ...op.patch.preferences },
      updatedAt: Math.max(profile.updatedAt, op.at),
    };
  } else {
    // Match the existing Continue Watching window; preserve larger libraries imported
    // from legacy devices while keeping future routine progress writes bounded.
    updated = { ...profile, ...mergeData(profile, op, Math.max(HISTORY_LIMIT, profile.continueWatching.length)) };
  }
  return { ...state, profiles: state.profiles.map(p => (p === profile ? updated : p)) };
}

export function getLaunchProfileRoute(
  profiles: Profile[],
  activeProfileId: string | null,
  rememberLastProfile: boolean,
) {
  if (!profiles.length) return 'create-first';
  const selected =
    profiles.length === 1 ? profiles[0] : rememberLastProfile && profiles.find(p => p.id === activeProfileId);
  return selected && !selected.pinHash ? 'home' : 'picker';
}
