// Scoped to the signed-in library. A restarted Details inspection can join the
// original native header/tail scan even if its first subscriber has gone away.
export class MediaInfoProbes<T> {
  private readonly pending = new Map<string, Promise<T>>();
  private readonly completed = new Map<string, T>();

  inspect(key: string, scan: () => Promise<T>, cacheable: (value: T) => boolean): Promise<T> {
    if (this.completed.has(key)) return Promise.resolve(this.completed.get(key)!);
    const existing = this.pending.get(key);
    if (existing) return existing;

    const result = Promise.resolve().then(scan).then(value => {
      if (cacheable(value)) {
        if (this.completed.size >= 32) this.completed.delete(this.completed.keys().next().value!);
        this.completed.set(key, value);
      }
      return value;
    }).finally(() => { this.pending.delete(key); });
    this.pending.set(key, result);
    return result;
  }
}

export const archiveRegistrationMissing = (error: unknown) =>
  (error as {code?: string} | null)?.code === 'E_ARCHIVE_REGISTRATION_404';

export async function inspectRegisteredMember<T>(url: string, inspect: (url: string) => Promise<T>,
  renew: (rejected: string) => Promise<string>): Promise<T> {
  try { return await inspect(url); } catch (error) {
    if (!archiveRegistrationMissing(error)) throw error;
    // A failed repair is terminal for this visit, even if the index itself was unavailable.
    const replacement = await renew(url).catch(() => { throw error; });
    if (replacement === url) throw error;
    return inspect(replacement);
  }
}
