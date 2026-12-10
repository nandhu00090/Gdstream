import { firestoreDocuments as documents } from '../auth/cloudSync';
import {
  applyMutation,
  emptyData,
  type Account,
  type Mutation,
  type Profile,
  type ProfileData,
} from './profileModel';

const endpoint = 'https://firestore.googleapis.com/v1/' + documents;
type Field = { stringValue: string } | { timestampValue: string };
type Doc = { fields: Record<string, Field>; updateTime: string };
class Conflict extends Error {}
function payload<T>(doc: Doc | null, fallback: T): T {
  if (!doc) return fallback;
  const value = doc.fields.payloadJson;
  if (!value || !('stringValue' in value)) throw new Error('Unreadable profile data.');
  return JSON.parse(value.stringValue);
}

export class ProfileCloudSync {
  constructor(private uid: string, private token: () => string | undefined) {}
  private async request(path: string, body?: object) {
    const token = this.token();
    if (!token) throw new Error('Sign in to sync profiles.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(endpoint + path, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        signal: controller.signal,
        ...(body && { body: JSON.stringify(body) }),
      });
      if (!body && response.status === 404) return null;
      if (!response.ok) {
        if (
          [409, 412].includes(response.status) ||
          (response.status === 400 && (await response.json()).error?.status === 'FAILED_PRECONDITION')
        )
          throw new Conflict();
        throw new Error('Profile sync unavailable (HTTP ' + response.status + ').');
      }
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }
  private read(path: string, transaction?: string): Promise<Doc | null> {
    return this.request(
      '/users/' +
        encodeURIComponent(this.uid) +
        '/' +
        path +
        (transaction ? '?transaction=' + encodeURIComponent(transaction) : ''),
    );
  }
  async legacy(transaction?: string): Promise<ProfileData> {
    const [list, history] = await Promise.all(
      ['myList', 'watchHistory'].map(key => this.read('userData/' + key, transaction)),
    );
    return { ...emptyData(), myList: payload(list, []), continueWatching: payload(history, []) };
  }

  async sync(base: Account, ops: Mutation[], refresh: boolean) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.syncOnce(base, ops, refresh);
      } catch (error) {
        if (!(error instanceof Conflict) || attempt >= 3) throw error;
      }
    }
  }
  private async syncOnce(base: Account, ops: Mutation[], refresh: boolean) {
    // First creation includes both legacy reads and the migration marker in one transaction.
    const transaction: string | undefined = ops.some(op => op.kind === 'create')
      ? (await this.request(':beginTransaction', { options: { readWrite: {} } })).transaction
      : undefined;
    const metaDoc = await this.read('userData/profileMeta', transaction);
    const meta = payload<{ ids: string[]; legacyMigrationDone: boolean; firstProfileId?: string }>(metaDoc, {
      ids: [],
      legacyMigrationDone: false,
    });
    const touched = new Set(ops.map(op => op.id));
    const versions = new Map<string, Doc | null>();
    const profiles = await Promise.all(
      meta.ids.map(async id => {
        const cached = base.profiles.find(p => p.id === id);
        if (cached && !refresh && !touched.has(id)) return cached;
        const doc = await this.read('profiles/' + encodeURIComponent(id), transaction);
        if (!doc) throw new Conflict();
        versions.set(id, doc);
        const profile = payload<Profile | null>(doc, null);
        if (profile?.id !== id) throw new Error('Invalid cloud profile.');
        return profile;
      }),
    );
    let account: Account = {
      profiles,
      legacyMigrationDone: meta.legacyMigrationDone,
      firstProfileId: meta.firstProfileId,
    };
    const seed =
      transaction && !profiles.length && !meta.legacyMigrationDone ? await this.legacy(transaction) : undefined;
    let rejection: string | null = null;
    for (const op of ops) {
      try {
        account = applyMutation(account, op, seed);
      } catch (error) {
        rejection = (error as Error).message;
      }
    }
    const name = documents + '/users/' + this.uid + '/';
    const writes: object[] = [];
    function put(path: string, data: unknown, prev?: Doc | null) {
      writes.push({
        update: {
          name: name + path,
          fields: {
            payloadJson: { stringValue: JSON.stringify(data) },
            updatedAt: { timestampValue: new Date().toISOString() },
          },
        },
        currentDocument: prev ? { updateTime: prev.updateTime } : { exists: false },
      });
    }
    for (const id of touched) {
      const next = account.profiles.find(p => p.id === id),
        before = profiles.find(p => p.id === id);
      if (next === before) continue;
      const doc = versions.get(id);
      if (next) put('profiles/' + id, next, doc);
      else if (doc)
        writes.push({ delete: name + 'profiles/' + id, currentDocument: { updateTime: doc.updateTime } });
    }
    const ids = account.profiles.map(p => p.id);
    if (ids.join(',') !== meta.ids.join(',') || meta.legacyMigrationDone !== account.legacyMigrationDone)
      put(
        'userData/profileMeta',
        { ids, legacyMigrationDone: account.legacyMigrationDone, firstProfileId: account.firstProfileId },
        metaDoc,
      );
    if (writes.length || transaction)
      await this.request(':commit', { writes, ...(transaction && { transaction }) });
    return { account, rejection };
  }
}
