import type {PlayerTrack} from './trackFingerprint';

export type Language = {code: string; name: string; iso3: string; ready: boolean};

export function captionLanguage(languages: Language[], track?: PlayerTrack) {
  const tag = track?.language?.trim().toLowerCase().replace(/_/g, '-');
  const base = tag?.split('-')[0];
  const aliases: Record<string, string> = {fre: 'fr', ger: 'de', chi: 'zh', dut: 'nl', may: 'ms',
    gre: 'el', per: 'fa', rum: 'ro', cze: 'cs', slo: 'sk', bur: 'my', arm: 'hy', geo: 'ka'};
  const code = base && (aliases[base] || base);
  const candidates = languages.filter(l => l.code.split('-')[0] === code || l.iso3 === code && !!code ||
    l.name.toLowerCase() === code || l.name.toLowerCase() === track?.displayLanguage?.toLowerCase());
  if (tag && /^(zh|zho|chi)-(hant|tw|hk|mo)\b/.test(tag)) return candidates.find(l => l.code === 'zh-hant') || candidates[0];
  return candidates.find(l => l.code === tag) || candidates[0];
}

type Word = {text: string; join?: boolean};
type Event = {type: 'partial'; open: Word[]; tail: Word[]} |
  {type: 'commit' | 'replace'; words: Word[]} | {type: 'eou'};

function append(start: string, words: Word[]) {
  return words.reduce((s, w) => s + (s && !w.join ? ' ' : '') + w.text, start);
}

// The recognizer revises its open words. Keep only a short committed prefix
// for continuity when a partial becomes final in the middle of a line.
export class CaptionLine {
  private committed = '';
  private partial = '';

  update(events: Event[]) {
    if (!events.length) this.committed = this.partial = '';
    for (const event of events) {
      if (event.type === 'partial') {
        this.partial = append(append('', event.open), event.tail);
      } else if (event.type === 'commit' || event.type === 'replace') {
        this.committed = append(event.type === 'replace' ? '' : this.committed, event.words).slice(-180);
        this.partial = '';
      }
    }
    return [this.committed, this.partial].filter(Boolean).join(' ').trim();
  }
}

export function captionTail(text: string, limit: number) {
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  const tail = chars.slice(-limit).join('');
  if (chars[chars.length - limit - 1] === ' ') return tail;
  const space = tail.indexOf(' ');
  return space >= 0 && space < limit / 3 ? tail.slice(space + 1) : tail;
}
