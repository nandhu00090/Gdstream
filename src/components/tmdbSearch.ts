import {TMDB_API} from '../../tmdbEndpoints';
import {catalogJson} from '../../catalogRequests';
import {buildTvSearchQueries, rankTmdbMatches, sequelSearchQueries, subtitleBase, titleIdentity, validTmdbId} from '../../mediaClassification';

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

// These are search probes, not accepted title aliases. In particular a
// matching two-word prefix alone is not enough to identify a show.
function tvParents(title: string) {
  const words = title.replace(/[._:–—-]+/g, ' ').trim().split(/\s+/);
  const parents = new Set<string>();
  const split = title.split(/\s+(?:and|&)\s+the\s+/i);
  if (split.length > 1) parents.add(split[0].trim());
  for (const size of [3, 2]) {
    const prefix = words.slice(0, size).join(' ');
    if (words.length > size && !/\b(?:and|the)$/i.test(prefix)) parents.add(prefix);
  }
  return parents;
}

export function matchesSeason(title: string, seasons?: {name?: string}[]) {
  const wanted = titleIdentity(title);
  return Array.isArray(seasons) && seasons.some(season =>
    typeof season?.name === 'string' && titleIdentity(season.name) === wanted);
}

export async function searchTmdbTitle(kind: 'tv' | 'movie', metadataEnabled: boolean, title: string, year = '',
  language = '', mode?: 'reload', hints: SearchHints = {}) {
  if (!metadataEnabled) return null;
  const candidates = new Map<number, any>();
  const tv = kind === 'tv';
  const filter = tv ? '&first_air_date_year=' : '&year=';
  const variants = queries(title, tv);
  const parents = tv ? tvParents(title) : new Set<string>();
  const checked = new Map<number, boolean>();
  let first = true;
  for (const query of new Set([...variants, ...parents])) {
    if (!query.trim()) continue;
    const base = TMDB_API + '/search/' + kind + '?query=' + encodeURIComponent(query);
    const shortened = tv && titleIdentity(query) !== titleIdentity(title);
    for (const suffix of year && (first || shortened) ? [filter + encodeURIComponent(year), ''] : ['']) {
      const result = mode ? await catalogJson(base + suffix, mode) : await catalogJson(base + suffix);
      if (!Array.isArray(result?.results)) throw new Error('Incomplete TMDB search');
      for (const row of result.results) {
        if (validTmdbId(row?.id) && row.id !== hints.excludeId && (!row.media_type || row.media_type === kind)) {
          candidates.set(row.id, row);
        }
      }
      const ranked = rankTmdbMatches([...candidates.values()], kind, title, year, language);
      const hit = ranked[0];
      const parentHit = tv && hit && ![hit.name, hit.original_name, hit.title].some(name =>
        name && titleIdentity(name) === titleIdentity(title));
      if (tv && (shortened || parentHit || ranked.length > 1)) {
        const sameYear = (row: any) => !!year && row.first_air_date?.slice(0, 4) === year;
        const plausible = shortened ? rankTmdbMatches(result.results, 'tv', query, '', language)
          .filter(row => row.id !== hints.excludeId)
          .sort((a, b) => Number(sameYear(b)) - Number(sameYear(a))) : ranked;
        // Search omits seasons. Bound verification work and reuse checks
        // across the year-filtered and unfiltered searches.
        for (const row of plausible.slice(0, 3)) {
          if (!checked.has(row.id)) {
            const detail = Array.isArray(row.seasons) ? row :
              await catalogJson(TMDB_API + '/tv/' + row.id, mode).catch(() => null);
            checked.set(row.id, detail?.id === row.id && (!detail.media_type || detail.media_type === 'tv') &&
              matchesSeason(title, detail.seasons));
          }
          if (checked.get(row.id)) return row;
        }
        // Explicit subtitle delimiters provide a stronger hint than an
        // arbitrary prefix. Require an unambiguous year if seasons are absent.
        if (query === title.split(/\s+(?:and|&)\s+the\s+/i)[0].trim() && parents.has(query)) {
          const exact = plausible.filter(sameYear);
          if (exact.length === 1) return exact[0];
        }
      }
      if (hit && (!suffix || (hit.release_date || hit.first_air_date || '').slice(0, 4) === year)) {
        return confirmCast(kind, ranked, hints.cast);
      }
    }
    first = false;
  }
  return null;
}
