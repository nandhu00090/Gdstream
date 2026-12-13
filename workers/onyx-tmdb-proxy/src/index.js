import {binding, protectedFetch, requireOk} from '../../shared/security.js';

const apiPath = /^\/3\/(?:search\/(?:movie|tv|multi|collection|person)|(?:movie|tv|collection|person)\/\d+(?:\/season\/\d+(?:\/episode\/\d+)?)?(?:\/(?:images|videos|credits|release_dates|content_ratings|recommendations|similar|external_ids))?)$/;
const imagePath = /^\/t\/p\/(?:original|[wh]\d{2,4})\/[\w-]+\.(?:jpg|jpeg|png|webp)$/i;
const parameters = new Set(['query', 'year', 'first_air_date_year', 'primary_release_year', 'page',
  'language', 'region', 'include_adult', 'append_to_response', 'include_image_language',
  'include_video_language', 'include_null_first_air_dates']);

export default {
  async fetch(request, env) {
    return protectedFetch(request, env, ['GET', 'HEAD'], async (url, headers) => {
      const credential = binding(env.TMDB_READ_TOKEN || env.TMDB_API_KEY);
      const path = url.pathname;
      const image = imagePath.test(path);
      requireOk(!/[\\%]|\.\./.test(request.url.split('?')[0]), 400);
      requireOk(image || apiPath.test(path), 404);

      // Build the destination from constants. Never forward inbound auth or redirects.
      const target = new URL(image ? 'https://image.tmdb.org' : 'https://api.themoviedb.org');
      target.pathname = path;
      const upstream = new Headers();
      for (const [name, value] of url.searchParams) {
        if (['api_key', '_', '_t', 'refresh'].includes(name)) continue;
        requireOk(!image && parameters.has(name) && value.length <= 512, 400);
        target.searchParams.set(name, value);
      }
      if (!image) {
        if (env.TMDB_READ_TOKEN) upstream.set('Authorization', 'Bearer ' + credential);
        else target.searchParams.set('api_key', credential);
      }
      const reload = url.searchParams.has('_t') || url.searchParams.has('refresh') ||
        request.headers.get('Cache-Control')?.includes('no-cache');
      const response = await fetch(target.href, {
        method: request.method, headers: upstream, redirect: 'manual',
        cf: {cacheEverything: !reload, cacheTtl: reload ? 0 : image ? 86400 : 900},
      });
      requireOk(response.ok, [404, 429].includes(response.status) ? response.status : 503);
      const type = response.headers.get('content-type')?.split(';')[0];
      requireOk(image ? /^image\/(jpeg|png|webp)$/i.test(type) : type === 'application/json');
      headers.set('Content-Type', type);
      if (image) headers.set('Cache-Control', 'private, max-age=86400');
      if (request.method === 'HEAD') return new Response(null, {headers});
      if (image) return new Response(response.body, {headers});

      const json = JSON.stringify(await response.json());
      requireOk(![env.TMDB_API_KEY, env.TMDB_READ_TOKEN].some(value => value && json.includes(value)));
      return new Response(json, {headers});
    });
  },
};
