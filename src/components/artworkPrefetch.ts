import {Image} from 'react-native';

// Replace queued work when the viewport moves. Multiple cells can share one poster or Hero image.
export class ArtworkPrefetch {
  constructor(private readonly concurrency = 4, private readonly limit = 256) {}
  private done = new Set<string>();
  has(uri: string) { return this.done.has(uri); }
  forget(uri: string) { this.done.delete(uri); }
  remember(uri: string) {
    this.done.delete(uri);
    this.done.add(uri);
    if (this.done.size > this.limit) this.done.delete(this.done.values().next().value!);
  }
  private pending = new Set<string>();
  private visible: string[] = [];
  update(uris: (string | undefined)[]) {
    this.visible = [...new Set(uris.filter((uri): uri is string => !!uri && /^https?:\/\//i.test(uri)))];
    this.drain();
  }
  private drain() {
    while (this.pending.size < this.concurrency && this.visible.length) {
      const uri = this.visible.shift()!;
      if (this.pending.has(uri) || this.done.has(uri)) continue;
      this.pending.add(uri);
      void Promise.resolve().then(() => Image.prefetch(uri)).then(ok => {
        if (ok) this.remember(uri);
      }).catch(() => {}).finally(() => { this.pending.delete(uri); this.drain(); });
    }
  }
}

// Share successful, display-sized landscape requests across the viewport and
// both Details screens. Fresco owns the bitmaps, this set holds only URLs.
export const loadedBackdrops = new ArtworkPrefetch(2, 128);
