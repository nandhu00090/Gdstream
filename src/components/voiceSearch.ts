export type VoiceTitle = {key: string; title: string};
type Command = 'play' | 'open';
export type VoiceResult = {query: string; keys: string[]; command?: Command};

export function parseVoice(input: string): {query: string; command?: Command} {
  const words = input.normalize('NFKC').replace(/['’]/g, '').match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  const query = words.join(' ');
  const prefix = /^(play|open) (.+)$/i.exec(query);
  if (prefix) return {query: prefix[2], command: prefix[1].toLowerCase() as Command};
  const suffix = /^(.+) (podu|play pannu|open pannu|pottu vidu)$/i.exec(query);
  if (suffix) return {query: suffix[1], command: /^open/i.test(suffix[2]) ? 'open' : 'play'};
  return {query};
}

// Preserve Indic vowel marks. Fold Latin diacritics and common English-ASR
// spellings of transliterated names, then compare both words and sound.
function phonetic(text: string) {
  return text.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f'’]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
    .replace(/zh/g, 'l').replace(/ph/g, 'f').replace(/([dt])h/g, '$1')
    .replace(/[cq]/g, 'k').replace(/w/g, 'v').replace(/iy([aeou])/g, 'i$1')
    .replace(/([a-z])\1+/g, '$1');
}

function similarity(a: string, b: string) {
  if (a === b) return 1;
  const length = Math.max(a.length, b.length);
  if (Math.min(a.length, b.length) < length * .55 || length > 160) return 0;
  const row = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + Number(a[i - 1] !== b[j - 1]));
      diagonal = old;
    }
  }
  return 1 - row[b.length] / length;
}

function confidence(query: string, title: string) {
  if (query === title) return 1;
  const a = query.replace(/ /g, ''), b = title.replace(/ /g, '');
  if (a === b) return .98;
  if (Math.min(a.length, b.length) < 4 || a.replace(/\D/g, '') !== b.replace(/\D/g, '')) return 0;
  const edit = similarity(a, b);
  if (edit < .55) return 0;
  const words = query.split(' '), target = title.split(' ');
  const overlap = words.reduce((sum, word, i) => sum + similarity(word, target[i] || ''), 0)
    / Math.max(words.length, target.length);
  const consonants = a.replace(/[aeiou]/g, '');
  const same = consonants.length >= 3 && consonants === b.replace(/[aeiou]/g, '');
  return Math.min(.96, .8 * edit + .2 * overlap + (same ? .10 : 0));
}

export function matchVoice(input: string, library: VoiceTitle[]): VoiceResult {
  const {query, command} = parseVoice(input);
  const spoken = phonetic(query);
  if (!spoken) return {query, keys: []};
  const ranked = library.map(item => ({...item, score: confidence(spoken, phonetic(item.title))}))
    .filter(item => item.score >= .68).sort((a, b) => b.score - a.score);
  const [top, second] = ranked;
  if (!top || top.score < .8) return {query, keys: []};
  const unique = !second || top.score - second.score >= .09;
  return {
    query: unique ? top.title : query,
    keys: ranked.filter(item => item.score >= top.score - .15).map(item => item.key),
    command: unique && top.score >= .87 ? command : undefined,
  };
}

// Bound the bridge payload as well as the native bias graph. Hermes has no
// guaranteed TextEncoder, so count UTF-8 bytes per Unicode scalar.
export function biasTitles(library: VoiceTitle[]) {
  const seen = new Set<string>();
  const titles: string[] = [];
  let budget = 4096;
  for (const {title} of library) {
    const term = title.replace(/[\s\0]+/g, ' ').trim();
    const key = term.toLowerCase();
    if (!key || seen.has(key)) continue;
    let size = titles.length ? 1 : 0;
    for (const char of term) {
      const point = char.codePointAt(0)!;
      size += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4;
    }
    if (size > budget) continue;
    titles.push(term);
    seen.add(key);
    budget -= size;
    if (budget < 2) break;
  }
  return titles.join('\n');
}
