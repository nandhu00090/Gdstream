import { NativeModules } from 'react-native';
import { firestoreDocuments as documents } from '../auth/cloudSync';
import {
  applyMutation,
  emptyData,
  mergeData,
  MAX_PROFILES,
  type Account,
  type Mutation,
  type Profile,
  type ProfileData,
} from './profileModel';

const endpoint = 'https://firestore.googleapis.com/v1/' + documents;
type Field = { stringValue: string } | { timestampValue: string };
type Doc = { name: string; fields: Record<string, Field>; updateTime: string };
type Meta = { ids: string[]; legacyMigrationDone: boolean; firstProfileId?: string; deletedIds?: string[] };
type Condition = { updateTime: string } | { exists: false };
type Write = { currentDocument: Condition } & (
  | { update: { name: string; fields: Record<string, Field> } }
  | { delete: string }
  | { verify: string }
);

function encode(value: unknown): string {
  // JSON omits undefined object members recursively. Remove undefined array
  // members as well, while preserving deliberate nulls (including a disabled PIN).
  return JSON.stringify(value, (_, item) => (Array.isArray(item) ? item.filter(v => v !== undefined) : item));
}
function condition(doc?: Doc | null): Condition {
  return doc ? { updateTime: doc.updateTime } : { exists: false };
}
function payload<T>(doc: Doc | null, fallback: T): T {
  if (!doc) return fallback;
  const field = doc.fields?.payloadJson;
  if (!field || !('stringValue' in field)) throw new Error('Unreadable Firestore profile document.');
  return JSON.parse(field.stringValue);
}
function profileFrom(doc: Doc, id: string): Profile {
  const profile = payload<Profile | null>(doc, null);
  if (!profile || profile.id !== id) throw new Error('Invalid Firestore profile identity.');
  return {
    ...profile,
    preferences: profile.preferences ?? {},
    myList: profile.myList ?? [],
    continueWatching: profile.continueWatching ?? [],
    resume: profile.resume ?? {},
    pinHash: profile.pinHash ?? null,
  };
}

class FirestoreError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, operation: string) {
    super(operation + ' HTTP ' + status + ' ' + code + ': ' + message);
  }
}
function isConflict(error: unknown) {
  return (
    error instanceof FirestoreError &&
    ([409, 412].includes(error.status) ||
      ['ABORTED', 'FAILED_PRECONDITION', 'ALREADY_EXISTS'].includes(error.code) ||
      (error.status === 404 && error.message.startsWith(':commit')))
  );
}
export function logProfileSyncError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (NativeModules.SecurityVault?.writeDebugLog)
    NativeModules.SecurityVault.writeDebugLog('PROFILE_SYNC', message);
  else console.warn('[PROFILE_SYNC]', message);
}

export class ProfileCloudSync {
  private readonly prefix: string;
  private readonly resource: string;
  constructor(private uid: string, private token: () => string | undefined) {
    this.prefix = '/users/' + encodeURIComponent(uid) + '/';
    this.resource = documents + '/users/' + uid + '/';
  }
  private async request(path: string, body?: object) {
    const token = this.token();
    if (!this.uid || !token) throw new Error('UNAUTHENTICATED: Sign in to sync profiles.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(endpoint + path, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        signal: controller.signal,
        ...(body && { body: encode(body) }),
      });
      if (!response.ok) {
        const detail = (await response.json().catch(() => null))?.error;
        throw new FirestoreError(
          response.status,
          detail?.status || 'UNKNOWN',
          detail?.message || response.statusText || 'Request failed',
          path.split('?')[0],
        );
      }
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }
  private async read(path: string): Promise<Doc | null> {
    try {
      return await this.request(this.prefix + path);
    } catch (error) {
      if (error instanceof FirestoreError && error.status === 404) return null;
      throw error;
    }
  }
  private async legacyDocs() {
    return Promise.all(['myList', 'watchHistory'].map(key => this.read('userData/' + key)));
  }
  private legacyData([list, history]: (Doc | null)[]): ProfileData {
    return { ...emptyData(), myList: payload(list, []), continueWatching: payload(history, []) };
  }
  async legacy(): Promise<ProfileData> {
    return this.legacyData(await this.legacyDocs());
  }
  private async listProfiles() {
    const found = new Map<string, Doc>();
    let page: string | undefined;
    do {
      const result = await this.request(
        this.prefix + 'profiles?pageSize=50' + (page ? '&pageToken=' + encodeURIComponent(page) : ''),
      );
      for (const doc of (result.documents || []) as Doc[]) {
        const id = doc.name.slice((this.resource + 'profiles/').length);
        if (!id || id.includes('/') || doc.name !== this.resource + 'profiles/' + id)
          throw new Error('Unexpected profile document path.');
        found.set(id, doc);
      }
      page = result.nextPageToken;
    } while (page);
    return found;
  }

  async sync(base: Account, ops: Mutation[], refresh: boolean) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.syncOnce(base, ops, refresh || attempt > 0);
      } catch (error) {
        if (!isConflict(error) || attempt >= 3) throw error;
        logProfileSyncError(error);
      }
    }
  }
  private async loadProfiles(
    base: Account,
    meta: Meta,
    ops: Mutation[],
    discover: boolean,
  ) {
    const touched = new Set(ops.map(op => op.id));
    const deleted = new Set(meta.deletedIds);
    let listed: Map<string, Doc> | undefined;
    let listDenied: FirestoreError | undefined;
    if (discover) {
      try {
        listed = await this.listProfiles();
      } catch (error) {
        // Older rules grant individual document gets. An existing index or
        // locally known IDs can still be read and repaired under those rules.
        if (!(error instanceof FirestoreError) || error.status !== 403) throw error;
        listDenied = error;
      }
    }
    const ids = new Set([
      ...meta.ids,
      ...(listed?.keys() || []),
      ...base.profiles.map(p => p.id),
      ...touched,
    ]);
    const versions = new Map<string, Doc | null>();
    const resolved = await Promise.all(
      [...ids]
        .filter(id => !deleted.has(id))
        .map(async id => {
          const local = base.profiles.find(p => p.id === id);
          if (!discover && local && meta.ids.includes(id) && !touched.has(id)) return local;
          const doc =
            listed?.get(id) ?? (listed ? null : await this.read('profiles/' + encodeURIComponent(id)));
          versions.set(id, doc);
          if (!doc) return local;
          const remote = profileFrom(doc, id);
          if (!local) return remote;
          const newer = local.updatedAt > remote.updatedAt ? local : remote;
          return { ...newer, ...mergeData(newer === local ? remote : local, newer) };
        }),
    );
    const profiles = resolved.filter((p): p is Profile => !!p);
    if (listDenied) {
      if (!profiles.length && !ops.some(op => op.kind === 'create')) throw listDenied;
      logProfileSyncError(listDenied);
    }
    if (profiles.length > MAX_PROFILES) throw new Error('Profile recovery exceeds the five-profile limit.');
    return { profiles, versions, touched, deleted };
  }
  private async syncOnce(base: Account, ops: Mutation[], refresh: boolean) {
    const metaDoc = await this.read('userData/profileMeta');
    const stored = payload<Partial<Meta>>(metaDoc, {});
    const meta: Meta = {
      ...stored,
      ids: stored.ids ?? [],
      legacyMigrationDone: stored.legacyMigrationDone ?? false,
    };
    const { profiles, versions, touched, deleted } = await this.loadProfiles(
      base,
      meta,
      ops,
      refresh || !metaDoc,
    );
    let account: Account = {
      profiles,
      legacyMigrationDone: meta.legacyMigrationDone || base.legacyMigrationDone || !!profiles.length,
      firstProfileId: meta.firstProfileId ?? base.firstProfileId,
    };
    const writes: Write[] = [];
    let seed: ProfileData | undefined;
    if (!account.legacyMigrationDone && ops.some(op => op.kind === 'create')) {
      const docs = await this.legacyDocs();
      seed = this.legacyData(docs);
      // Validate the legacy versions in the same commit as the first profile
      // and migration marker, including when a legacy document did not exist.
      ['myList', 'watchHistory'].forEach((key, i) =>
        writes.push({ verify: this.resource + 'userData/' + key, currentDocument: condition(docs[i]) }),
      );
    }
    let rejection: string | null = null;
    for (const op of ops) {
      try {
        if (deleted.has(op.id)) continue;
        if (op.kind === 'edit' && account.profiles.some(p => p.id === op.id && p.updatedAt > op.at)) continue;
        account = applyMutation(account, op, seed);
        if (op.kind === 'delete') deleted.add(op.id);
      } catch (error) {
        rejection = (error as Error).message;
      }
    }
    const put = (path: string, json: string, prev?: Doc | null) => {
      writes.push({
        update: {
          name: this.resource + path,
          fields: {
            payloadJson: { stringValue: json },
            updatedAt: { timestampValue: new Date().toISOString() },
          },
        },
        currentDocument: condition(prev),
      });
    };
    for (const profile of account.profiles) {
      if (!versions.has(profile.id) && !touched.has(profile.id)) continue;
      const doc = versions.get(profile.id);
      const json = encode({ ...profile, pinHash: profile.pinHash ?? null });
      if (doc && encode(profileFrom(doc, profile.id)) === json) continue;
      put('profiles/' + profile.id, json, doc);
    }
    for (const id of deleted) {
      const doc = versions.get(id);
      if (doc) writes.push({ delete: this.resource + 'profiles/' + id, currentDocument: condition(doc) });
    }
    const nextMeta: Meta = {
      ids: account.profiles.map(p => p.id),
      legacyMigrationDone: account.legacyMigrationDone,
      firstProfileId: account.firstProfileId,
      ...(deleted.size && { deletedIds: [...deleted] }),
    };
    if (encode(meta) !== encode(nextMeta)) put('userData/profileMeta', encode(nextMeta), metaDoc);
    else if (writes.length)
      writes.push({ verify: this.resource + 'userData/profileMeta', currentDocument: condition(metaDoc) });
    if (writes.length) {
      try {
        const ack = await this.request(':commit', { writes });
        if (ack.writeResults?.length !== writes.length)
          throw new Error('Firestore did not acknowledge all profile writes.');
      } catch (error) {
        // A denied index repair must not hide readable cloud profiles. Local
        // mutations, on the other hand, stay journaled until their commit succeeds.
        if (ops.length || !profiles.length || isConflict(error)) throw error;
        return { account, rejection, repairError: error instanceof Error ? error : new Error(String(error)) };
      }
    }
    return { account, rejection };
  }
}
