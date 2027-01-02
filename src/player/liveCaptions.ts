import {validTmdbId} from '../../mediaClassification';
import {castMembers, type DiscoveryMeta} from '../components/titleMetadata';
import type {PlayerTrack} from './trackFingerprint';

export type Language = {code: string; name: string; iso3: string; ready: boolean; update?: boolean};

export function captionLanguage(languages: Language[], track?: PlayerTrack) {
  const tag = track?.language?.trim().toLowerCase().replace(/_/g, '-');
  const base = tag?.split('-')[0];
  const aliases: Record<string, string> = {fre: 'fr', ger: 'de', chi: 'zh', dut: 'nl', may: 'ms',
    gre: 'el', per: 'fa', rum: 'ro', cze: 'cs', slo: 'sk', bur: 'my', arm: 'hy', geo: 'ka'};
  const code = base && (aliases[base] || base);
  const candidates = languages.filter(l => l.code.split('-')[0] === code || l.iso3 === code && !!code ||
    l.name.toLowerCase() === code || l.name.toLowerCase() === track?.displayLanguage?.toLowerCase());
  if (tag && /^(zh|zho|chi)-(hant|tw|hk|mo)\b/.test(tag)) return candidates.find(l => l.code === 'zh-hant') || candidates[0];
  return candidates.find(l => l.code === tag) || candidates.find(l => l.code === code) || candidates[0];
}

type EpisodeContext = {
  id?: number; name?: string; episodeTitle?: string; series?: DiscoveryMeta;
};

// Only use metadata tied to the playing TMDB identity. A browsing selection,
// filename or plot summary must never become recognition context.
export function captionContext(playing: DiscoveryMeta, episode?: EpisodeContext) {
  const id = episode ? episode.id ?? (playing.mediaType === 'tv' ? playing.tmdbId : undefined) : playing.tmdbId;
  if (!validTmdbId(id)) return;
  const matches = (item?: DiscoveryMeta) => item?.tmdbId === id && (!episode || item.mediaType !== 'movie');
  const series = matches(episode?.series) ? episode?.series : undefined;
  const file = matches(playing) ? playing : undefined;
  const seen = new Set<string>();
  const clean = (raw?: string) => {
    if (!raw || raw.length > 160 || /https?:|www\.|@/i.test(raw)) return '';
    const term = raw.normalize('NFKC').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(/[^\p{L}\p{M}\p{N}'’-]+/gu, ' ').trim();
    const key = term.toLowerCase();
    if (term.length > 64 || !/\p{L}/u.test(term) || seen.has(key) ||
        /^(self|himself|herself|themselves|uncredited|voice|narrator|episode \d+)$/i.test(term)) return '';
    seen.add(key);
    return term;
  };
  const join = (terms: string[]) => terms.filter(Boolean).join('\n');
  const titles = join([clean(series?.title || episode?.name || file?.title), clean(episode?.episodeTitle)]);
  const people = castMembers(series?.cast || file?.cast).slice(0, 8);
  const characters = join(people.map(person => clean(person.character.split('/')[0])));
  const actors = join(people.slice(0, 4).map(person => clean(person.name)));
  return seen.size ? {characters, actors, titles} : undefined;
}
