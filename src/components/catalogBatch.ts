// Coalesce completed lookups. Flush at the end of a scan even when moving to
// another directory, since completed entries have already been marked fetched.
export function catalogBatch<T>(publish: (entries: Record<string, T>) => void) {
  let pending: Record<string, T> = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    const entries = pending;
    pending = {};
    publish(entries);
  };
  return {
    add(entries: Record<string, T>) {
      Object.assign(pending, entries);
      timer ??= setTimeout(flush, 300);
    },
    flush,
  };
}
