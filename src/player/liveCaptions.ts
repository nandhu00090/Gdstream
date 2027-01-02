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
