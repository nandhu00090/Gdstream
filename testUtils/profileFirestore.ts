type Stored = { name: string; updateTime: string; fields: { payloadJson: { stringValue: string } } };
type TestWrite = {
  update?: Stored;
  delete?: string;
  verify?: string;
  currentDocument: { exists?: boolean; updateTime?: string };
};
const reply = (status: number, data: unknown) =>
  ({ ok: status < 300, status, json: async () => data } as Response);

export function profileFirestore() {
  const docs = new Map<string, Stored>();
  const commits: TestWrite[][] = [];
  let serial = 0;
  const fetch: typeof globalThis.fetch = async (input, opts) => {
    const url = new URL(String(input));
    const path = url.pathname.split('/documents/')[1];
    if (url.pathname.endsWith(':commit')) {
      const { writes }: { writes: TestWrite[] } = JSON.parse(String(opts?.body));
      const key = (w: TestWrite) => (w.update?.name || w.delete || w.verify)!.split('/documents/')[1];
      for (const w of writes) {
        const old = docs.get(key(w));
        if (w.currentDocument.exists === false ? !!old : old?.updateTime !== w.currentDocument.updateTime)
          return reply(409, { error: { status: 'ABORTED', message: 'Version changed' } });
      }
      for (const w of writes) {
        if (w.delete) docs.delete(key(w));
        if (w.update) docs.set(key(w), { ...w.update, updateTime: String(++serial) });
      }
      commits.push(writes);
      return reply(200, { writeResults: writes.map(() => ({})) });
    }
    if (path?.endsWith('/profiles')) {
      const items = [...docs].filter(([key]) => key.startsWith(path + '/'));
      const start = Number(url.searchParams.get('pageToken') || 0);
      return reply(200, {
        documents: items
          .slice(start, start + 2)
          .map(([key, doc]) => ({
            ...doc,
            name: url.pathname.slice(4) + '/' + key.split('/').pop(),
          })),
        ...(items.length > start + 2 && { nextPageToken: String(start + 2) }),
      });
    }
    const doc = docs.get(path);
    return reply(doc ? 200 : 404, doc || { error: { status: 'NOT_FOUND', message: 'Missing document' } });
  };
  function put(path: string, value: unknown) {
    docs.set(path, {
      name: path,
      updateTime: String(++serial),
      fields: { payloadJson: { stringValue: JSON.stringify(value) } },
    });
  }
  return { docs, commits, fetch, put };
}
