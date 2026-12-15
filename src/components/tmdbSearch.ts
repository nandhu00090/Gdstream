import {TMDB_API} from '../../tmdbEndpoints';
import {catalogJson} from '../../catalogRequests';
import {buildTvSearchQueries, selectBestTmdbMovieMatch, selectBestTmdbTvMatch, sequelSearchQueries} from '../../mediaClassification';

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

export async function searchTmdbTitle(kind: 'tv' | 'movie', metadataEnabled: boolean, title: string, year = '', language = '', mode?: 'reload') {
  if (!metadataEnabled) return null;
  // File systems often substitute a dash for a subtitle colon. Try the words first,
  // retaining the original spelling for punctuation-sensitive titles and sequels.
  const words = title.normalize('NFKC').replace(/[._:–—-]+/g, ' ').replace(/\s+/g, ' ').trim() || title;
  const variants = new Set([...sequelSearchQueries(words), ...sequelSearchQueries(title), ...(kind === 'tv' ? buildTvSearchQueries(title) : [])]);
  const candidates: any[] = [];
  for (const query of variants) {
    if (!query.trim()) continue;
    const base = TMDB_API + '/search/' + kind + '?query=' + encodeURIComponent(query);
    const yearFilter = kind === 'tv' ? '&first_air_date_year=' : '&year=';
    for (const suffix of year && query === words ? [yearFilter + encodeURIComponent(year), ''] : ['']) {
      const result = mode ? await catalogJson(base + suffix, mode) : await catalogJson(base + suffix);
      if (!Array.isArray(result?.results)) throw new Error('Incomplete TMDB search');
      candidates.push(...result.results);
      const hit = kind === 'movie' ? selectBestTmdbMovieMatch(candidates, title, year, language)
        : selectBestTmdbTvMatch(candidates, title, year, !!year, language);
      if (hit && (!suffix || (hit.release_date || hit.first_air_date || '').slice(0, 4) === year)) return hit;
    }
  }
  return null;
}
