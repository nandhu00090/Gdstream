import {TMDB_API} from '../../tmdbEndpoints';
import {catalogJson} from '../../catalogRequests';
import {buildTvSearchQueries, rankTmdbMatches, sequelSearchQueries, subtitleBase, validTmdbId} from '../../mediaClassification';

// Only emit fixed codes and numeric HTTP statuses. Transport messages can contain URLs.
export function tmdbFailureCode(error: unknown) {
  const status = (error as {status?: unknown} | null)?.status;
  if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599) return 'HTTP_' + status;
  if (error instanceof SyntaxError) return 'INVALID_JSON';
  if (error instanceof Error) {
    if (error.message === 'Catalog request timed out') return 'TIMEOUT';
    if (error.name === 'AbortError') return 'ABORTED';
    if (error.message === 'Incomplete TMDB search') return 'INVALID_SEARCH';
  }
  return 'NETWORK_ERROR';
}

export interface SearchHints {
  excludeId?: number;
  cast?: string[];
}

function queries(title: string, tv: boolean) {
  const words = title.normalize('NFKC').replace(/[._:–—-]+/g, ' ').replace(/\s+/g, ' ').trim() || title;
  const variants = new Set([words]);
  const base = subtitleBase(title);
  for (const name of [words, ...(base ? [base] : []), title]) {
    for (const query of sequelSearchQueries(name)) {
      variants.add(query);
      variants.add(query.replace(/\s*&\s*/g, ' and '));
      variants.add(query.replace(/\band\b/gi, '&'));
    }
  }
  if (tv) for (const query of buildTvSearchQueries(title)) variants.add(query);
  return variants;
}

// Search responses normally omit credits. Only spend extra requests when two
// plausible identities compete and the catalog already supplies cast names.
async function confirmCast(kind: 'movie' | 'tv', ranked: any[], cast?: string[]) {
  if (!cast?.length || ranked.length < 2) return ranked[0];
  const normalize = (name: string) => name.trim().toLowerCase();
  const known = new Set(cast.map(normalize));
  const matches = await Promise.all(ranked.slice(0, 2).map(async hit => {
    const credits = hit.credits ?? await catalogJson(TMDB_API + '/' + kind + '/' + hit.id + '/credits').catch(() => null);
    if (!Array.isArray(credits?.cast) || (credits.id && credits.id !== hit.id)) return 0;
    return credits.cast.filter((actor: any) => typeof actor?.name === 'string' && known.has(normalize(actor.name))).length;
  }));
  return ranked[matches[1] > matches[0] ? 1 : 0];
}

export async function searchTmdbTitle(kind: 'tv' | 'movie', metadataEnabled: boolean, title: string, year = '',
  language = '', mode?: 'reload', hints: SearchHints = {}) {
  if (!metadataEnabled) return null;
  const candidates = new Map<number, any>();
  const filter = kind === 'tv' ? '&first_air_date_year=' : '&year=';
  let first = true;
  for (const query of queries(title, kind === 'tv')) {
    if (!query.trim()) continue;
    const base = TMDB_API + '/search/' + kind + '?query=' + encodeURIComponent(query);
    for (const suffix of year && first ? [filter + encodeURIComponent(year), ''] : ['']) {
      const result = mode ? await catalogJson(base + suffix, mode) : await catalogJson(base + suffix);
      if (!Array.isArray(result?.results)) throw new Error('Incomplete TMDB search');
      for (const row of result.results) {
        if (validTmdbId(row?.id) && row.id !== hints.excludeId) candidates.set(row.id, row);
      }
      const ranked = rankTmdbMatches([...candidates.values()], kind, title, year, language);
      const hit = ranked[0];
      if (hit && (!suffix || (hit.release_date || hit.first_air_date || '').slice(0, 4) === year)) {
        return confirmCast(kind, ranked, hints.cast);
      }
    }
    first = false;
  }
  return null;
}
