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

type Word = {text: string; join?: boolean; start?: number; end?: number};
type Event = {type: 'partial'; open: Word[]; tail: Word[]} |
  {type: 'commit' | 'replace'; words: Word[]} | {type: 'eou'; at?: number; p?: number};

const sentenceEnd = /[.!?。！？؟।॥…]["'»”’）)\]]*$/u;
const abbreviation = /^(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|[A-Z])\.$/;

// A partial describes the entire uncommitted region. It can already contain
// several sentences, even before TinyASR freezes the first one.
function currentSentence(words: Word[]) {
  for (let i = words.length - 1; i > 0; i--) {
    const previous = words[i - 1];
    const start = words[i].start;
    const pause = start != null && previous.end != null && start - previous.end >= 1.2;
    if (pause || (sentenceEnd.test(previous.text) && !abbreviation.test(previous.text))) {
      return words.slice(i);
    }
  }
  return words;
}

// A commit can be followed by the next utterance in the same batch. Empty
// partials and VAD notifications alone must not erase a readable final.
export function captionCue(events: Event[], expiredThrough = -1) {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.type === 'eou') continue;
    const partial = event.type === 'partial';
    const region = partial ? [...event.open, ...event.tail] : event.words;
    // Open words can span a silence. Never restore the expired prefix when
    // the recognizer revises the next words or sends a slightly retimed final.
    const words = region.filter(w => w.end == null || w.end > expiredThrough + 0.12);
    if (words.length && partial && event.tail.length && /^[a-z]{1,2}$/i.test(words[words.length - 1].text)) words.pop();
    if (words.length) return {words: currentSentence(words), final: !partial};
  }
}

// Page forward from the start of the sentence. New words never shift the
// left edge of an existing page, and a long word is never cut into pieces.
export function captionPage(words: Word[], columns = 42) {
  let first = '';
  let line = '';
  let used = 0;
  for (const word of words) {
    const space = line && !word.join ? ' ' : '';
    const width = Array.from(word.text).length;
    const punctuation = word.join && /^[.,;:!?。！？、，؟।॥…]+$/u.test(word.text);
    if (line && !punctuation && used + space.length + width > columns) {
      first = first ? '' : line;
      line = word.text;
      used = width;
    } else {
      line += space + word.text;
      used += space.length + width;
    }
  }
  return first ? first + '\n' + line : line;
}
