/** @jest-environment node */
const {generateKeyPairSync, randomBytes, sign, createCipheriv, createHmac} = require('node:crypto');
const drive = require('../movies-and-series/src/index').default;
const tmdb = require('../onyx-tmdb-proxy/src/index').default;

const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
const random = () => randomBytes(16).toString('hex');
const user = random();
const project = random();
const kid = random();
const now = Math.floor(Date.now() / 1000);
const jsonPart = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
function token(overrides = {}, header = {}) {
  const claims = {iat: now - 60, exp: now + 3000, sub: user, aud: project,
    iss: 'https://securetoken.google.com/' + project, ...overrides};
  const data = jsonPart({kid, alg: 'RS256', ...header}) + '.' + jsonPart(claims);
  return data + '.' + sign('sha256', Buffer.from(data), privateKey).toString('base64url');
}
const valid = token();
const originalFetch = global.fetch;
const upstream = jest.fn();
let env;
beforeEach(() => {
  env = {
    FIREBASE_PROJECT_ID: project, FIREBASE_ALLOWED_UIDS: JSON.stringify([user]),
    GOOGLE_CLIENT_ID: random(), GOOGLE_CLIENT_SECRET: random(), GOOGLE_REFRESH_TOKEN: random(),
    DRIVE_ROOT_IDS: JSON.stringify(['first', 'second']), WORKER_SHIELD_TOKEN: random(),
    CRYPTO_BASE_KEY: random(), HMAC_BASE_KEY: random(), TMDB_API_KEY: random(),
  };
  upstream.mockReset();
  global.fetch = jest.fn(async (url, init) => {
    if (url.startsWith('https://www.googleapis.com/service_accounts/')) {
      return Response.json({keys: [{...publicKey.export({format: 'jwk'}), alg: 'RS256', use: 'sig', kid}]});
    }
    if (url === 'https://oauth2.googleapis.com/token') {
      if (init.body.get('refresh_token') !== env.GOOGLE_REFRESH_TOKEN) return new Response(null, {status: 400});
      return Response.json({access_token: random(), expires_in: 3600});
    }
    return upstream(new URL(url), init);
  });
});
afterEach(() => { global.fetch = originalFetch; });

function call(worker, path, {jwt = valid, method = 'GET', headers = {}, body, signal} = {}) {
  const request = new Request('https://worker.example' + path, {
    method, signal, headers: {...(jwt && {Authorization: 'Bearer ' + jwt}), ...headers}, body,
  });
  return worker.fetch(request, env, {waitUntil() {}});
}
const post = (path, data) => call(drive, path, {method: 'POST',
  headers: {'X-GD-Shield': env.WORKER_SHIELD_TOKEN}, body: JSON.stringify(data)});

test('a cold authenticated listing works with the deployed Workers redirect modes', async () => {
  let cold;
  jest.isolateModules(() => { cold = require('../movies-and-series/src/index').default; });
  const network = global.fetch;
  const modes = [];
  global.fetch = (url, init) => {
    modes.push(init.redirect);
    // The 2025-09-01 Workers runtime rejects this mode before any network I/O.
    if (init.redirect === 'error') throw new TypeError('Unsupported redirect mode');
    return network(url, init);
  };
  upstream.mockImplementation(() => Response.json({files: []}));
  const response = await call(cold, '/0:/', {method: 'POST', body: JSON.stringify({page_index: 0}),
    headers: {'X-GD-Shield': env.WORKER_SHIELD_TOKEN, 'Content-Type': 'application/json'}});
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({data: {files: []}});
  // JWKS, token exchange, then both Drive roots. Never follow a Location.
  expect(modes).toEqual(['manual', 'manual', 'manual', 'manual']);
});

test.each(['JWKS', 'OAuth'])('a %s redirect fails closed before any Drive request', async stage => {
  let cold;
  jest.isolateModules(() => { cold = require('../movies-and-series/src/index').default; });
  const network = global.fetch;
  const modes = [];
  global.fetch = (url, init) => {
    modes.push(init.redirect);
    if (stage === 'JWKS' || url === 'https://oauth2.googleapis.com/token') {
      return Response.redirect('https://other.example/', 307);
    }
    return network(url, init);
  };
  const response = await call(cold, '/0:/', {method: 'POST', body: '{}',
    headers: {'X-GD-Shield': env.WORKER_SHIELD_TOKEN}});
  expect(response.status).toBe(503);
  expect(response.headers.has('Location')).toBe(false);
  expect(modes).toEqual(stage === 'JWKS' ? ['manual'] : ['manual', 'manual']);
  expect(upstream).not.toHaveBeenCalled();
});

test.each([
  [drive, '/login', 'POST'], [drive, '/0:/', 'POST'], [drive, '/0:search', 'POST'],
  [drive, '/0:/file', 'POST'], [drive, '/1:/file', 'GET'], [drive, '/0:/file', 'HEAD'],
  [drive, '/download.aspx', 'GET'], [drive, '/copy', 'POST'], [drive, '/', 'GET'],
  [tmdb, '/3/movie/10', 'GET'], [tmdb, '/t/p/w500/test.jpg', 'HEAD'],
])('protects %s %s %s even with query credentials', async (worker, path, method) => {
  const response = await call(worker, path + '?token=' + valid, {method, jwt: null});
  expect(response.status).toBe(401);
  expect(global.fetch).not.toHaveBeenCalled();
});

test.each([drive, tmdb])('denies invalid tokens, other projects and unlisted users', async worker => {
  const forged = valid.split('.').slice(0, 2).join('.') + '.' + randomBytes(256).toString('base64url');
  for (const jwt of [forged, token({}, {alg: 'none'}), token({}, {kid: random()}),
    token({exp: now - 1}), token({iat: now + 600}), token({iat: undefined}),
    token({sub: ''}), token({iss: random()}), token({aud: random()})]) {
    expect((await call(worker, '/', {jwt})).status).toBe(401);
  }
  expect((await call(worker, '/', {jwt: token({sub: random()})})).status).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
  delete env.FIREBASE_ALLOWED_UIDS;
  expect((await call(worker, '/')).status).toBe(503);
});

test('login and directory POST require the shield as well as Firebase', async () => {
  expect((await post('/login', {})).status).toBe(200);
  expect((await call(drive, '/0:/', {method: 'POST'})).status).toBe(403);
  expect((await call(drive, '/0:/file?token=' + valid)).status).toBe(400);
  delete env.GOOGLE_CLIENT_SECRET;
  env = {...env};
  expect((await post('/0:/', {})).status).toBe(503);
  expect(upstream).not.toHaveBeenCalled();
});

const movie = {name: 'Feature #1.iso', id: 'private-id', size: '12', mimeType: 'application/octet-stream'};
const partial = () => new Response(new Uint8Array([1, 2, 3]), {
  status: 206, headers: {'Content-Range': 'bytes 9-11/12', 'Content-Length': '3', 'Set-Cookie': random()},
});
test('merged Drive pagination, opaque metadata and direct streaming preserve the native contract', async () => {
  upstream.mockImplementation(url => {
    if (url.searchParams.has('pageToken')) return Response.json({files: []});
    return Response.json(url.searchParams.get('q').includes("'second' in parents")
      ? {files: [movie], nextPageToken: 'next'} : {files: []});
  });
  const response = await post('/0:/', {page_index: 0});
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  const page = await response.json();
  expect(page.data.files).toHaveLength(1);
  expect(JSON.stringify(page)).not.toContain(movie.id);
  const link = page.data.files[0].link;
  expect(link).toBe('/1:/Feature%20%231.iso');
  const next = await (await post('/0:/', {page_index: 1, page_token: page.nextPageToken})).json();
  expect(next).toMatchObject({curPageIndex: 1, nextPageToken: null, data: {files: []}});
  expect(upstream).toHaveBeenCalledTimes(3);
  expect((await (await post(link, {})).json()).name).toBe(movie.name);
  upstream.mockReset().mockImplementation(partial);
  const result = await call(drive, link, {headers: {Range: 'bytes=9-11', Cookie: random()}});
  expect(result.status).toBe(206);
  expect(result.headers.get('Content-Range')).toBe('bytes 9-11/12');
  expect(result.headers.get('Content-Length')).toBe('3');
  expect(result.headers.has('Set-Cookie')).toBe(false);
  expect([...new Uint8Array(await result.arrayBuffer())]).toEqual([1, 2, 3]);
  expect(upstream).toHaveBeenCalledTimes(1);
  const [url, init] = upstream.mock.calls[0];
  expect(url.searchParams.get('alt')).toBe('media');
  expect(init.headers.get('Range')).toBe('bytes=9-11');
  expect(init.headers.get('Authorization')).not.toContain(valid);
  expect(init.headers.has('Cookie')).toBe(false);
});

test('legacy cached download links still require valid MAC, expiration and Firebase', async () => {
  const encrypt = value => {
    const iv = randomBytes(16);
    const cipher = createCipheriv('aes-256-cbc', Buffer.from(env.CRYPTO_BASE_KEY), iv);
    return Buffer.concat([iv, cipher.update(value), cipher.final()]).toString('base64');
  };
  const link = expiry => '/download.aspx?' + new URLSearchParams({
    file: encrypt(movie.id), expiry: encrypt(String(expiry)),
    mac: createHmac('sha256', env.HMAC_BASE_KEY).update(movie.id + '|' + expiry).digest('hex'),
  });
  const url = link(Date.now() + 60000);
  expect((await call(drive, url, {jwt: null})).status).toBe(401);
  expect((await call(drive, url + '1')).status).toBe(403);
  expect((await call(drive, link(Date.now() - 1))).status).toBe(403);
  upstream.mockImplementation(partial);
  expect((await call(drive, url, {headers: {Range: 'bytes=9-11'}})).status).toBe(206);
  expect(upstream).toHaveBeenCalledTimes(1);
});

test.each([[403, 503], [429, 429]])('Drive %i returns safe %i', async (status, expected) => {
  upstream.mockResolvedValue(new Response(env.GOOGLE_CLIENT_SECRET, {status}));
  const result = await post('/0:/', {});
  expect(result.status).toBe(expected);
  expect(await result.text()).not.toContain(env.GOOGLE_CLIENT_SECRET);
});

test('TMDB ignores caller credentials, injects the binding and isolates image requests', async () => {
  upstream.mockResolvedValueOnce(Response.json({title: 'Title'}))
    .mockResolvedValueOnce(new Response('image', {headers: {'Content-Type': 'image/jpeg'}}));
  const response = await call(tmdb, '/3/movie/1?api_key=ignored&language=en');
  expect(await response.json()).toEqual({title: 'Title'});
  const [url, init] = upstream.mock.calls[0];
  expect(url.origin).toBe('https://api.themoviedb.org');
  expect(url.searchParams.get('api_key')).toBe(env.TMDB_API_KEY);
  expect(init.headers.has('Authorization')).toBe(false);
  expect(init.redirect).toBe('manual');
  expect((await call(tmdb, '/t/p/original/a.jpg')).status).toBe(200);
  expect(upstream.mock.calls[1][0].href).toBe('https://image.tmdb.org/t/p/original/a.jpg');
  expect(upstream.mock.calls[1][1].headers.has('Authorization')).toBe(false);
});

test.each(['movie', 'tv'])('TMDB accepts localized %s notification image queries', async kind => {
  const path = '/3/' + kind + '/123/images';
  upstream.mockResolvedValueOnce(Response.json({backdrops: []}));
  const result = await call(tmdb, path + '?include_image_language=en%2Cta%2Cnull');
  expect(result.status).toBe(200);
  const [url, init] = upstream.mock.calls[0];
  expect(url.pathname).toBe(path);
  expect(url.searchParams.get('include_image_language')).toBe('en,ta,null');
  expect(init.redirect).toBe('manual');
  expect(init.headers.has('Authorization')).toBe(false);
});

test('TMDB denies arbitrary destinations, traversal, redirects, unsupported methods and cross-site access', async () => {
  for (const path of ['//other.example', '/3/https://other.example', '/3/../private', '/3/%252e%252e/private',
    '/3/movie/1?url=http://127.0.0.1', '/t/p/w500/localhost/1.jpg', '/3/movie/1?target=http://10.0.0.1']) {
    expect([400, 404]).toContain((await call(tmdb, path)).status);
  }
  expect((await call(tmdb, '/3/movie/1', {method: 'POST'})).status).toBe(405);
  expect((await call(tmdb, '/3/movie/1', {headers: {Origin: 'https://other.example'}})).status).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
  upstream.mockResolvedValueOnce(Response.redirect('https://other.example'));
  expect((await call(tmdb, '/3/movie/1')).status).toBe(503);
  expect(upstream).toHaveBeenCalledTimes(1);
});

test('TMDB read token is confined to upstream, including error and reflected bodies', async () => {
  env.TMDB_READ_TOKEN = random();
  for (const status of [200, 403, 429]) {
    upstream.mockResolvedValueOnce(Response.json({detail: env.TMDB_READ_TOKEN}, {status}));
    const response = await call(tmdb, '/3/movie/1');
    expect(response.status).toBe(status === 429 ? 429 : 503);
    expect(await response.text()).not.toContain(env.TMDB_READ_TOKEN);
    expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
  }
  const [url, init] = upstream.mock.calls[0];
  expect(url.searchParams.has('api_key')).toBe(false);
  expect(init.headers.get('Authorization')).toBe('Bearer ' + env.TMDB_READ_TOKEN);
  delete env.TMDB_READ_TOKEN;
  delete env.TMDB_API_KEY;
  expect((await call(tmdb, '/3/movie/1')).status).toBe(503);
});

test('Worker tree has no embedded credentials and the scanner detects representative leaks', () => {
  const {scan, rules} = require('../check-secrets.cjs');
  expect(scan()).toEqual([]);
  for (const specimen of ['1//' + random(), 'GOCSPX-' + random(), random(), 'Bearer ' + random(),
    'client_secret: "' + random().slice(0, 12) + '"', 'TMDB_API_KEY = "' + random().slice(0, 15) + '"']) {
    expect(Object.values(rules).some(rule => rule.test(specimen))).toBe(true);
  }
});

test('six ISO lanes share cold path resolution across both roots but stream independently', async () => {
  upstream.mockImplementation(url => {
    if (url.searchParams.has('alt')) return partial();
    const second = url.searchParams.get('q').includes("'second' in parents");
    return Response.json({files: second ? [movie] : []});
  });
  const lane = () => call(drive, '/0:/Feature%20%231.iso', {headers: {Range: 'bytes=9-11'}});
  const responses = await Promise.all(Array.from({length: 6}, lane));
  expect(responses.every(r => r.status === 206)).toBe(true);
  expect(upstream).toHaveBeenCalledTimes(8);
  expect((await lane()).status).toBe(206);
  expect(upstream).toHaveBeenCalledTimes(9);
});

test('search remains parent-scoped, escapes terms and omits private Drive fields', async () => {
  upstream.mockResolvedValueOnce(Response.json({files: [{...movie, webContentLink: random()}]}));
  const result = await post('/1:search', {q: "A'B"});
  expect(result.status).toBe(200);
  const q = upstream.mock.calls[0][0].searchParams.get('q');
  expect(q).toContain("'second' in parents");
  expect(q).toContain("name contains 'A\\'B'");
  expect(await result.text()).not.toContain('webContentLink');
});

test('only the Android push build skips Worker changes and manual dispatch remains enabled', () => {
  const fs = require('node:fs');
  const {parse} = require('yaml');
  const triggers = parse(fs.readFileSync('.github/workflows/build.yml', 'utf8')).on;
  expect(triggers.push['paths-ignore']).toContain('workers/**');
  expect(triggers).toHaveProperty('workflow_dispatch');
});

const discPath = '/0:/Feature%20%231.iso';
const isoHeaders = start => ({
  Range: 'bytes=' + start + '-' + (start + 2), 'Cache-Control': 'no-cache', 'Accept-Encoding': 'identity',
});

test('Android ISO seek cancels only old streams and reuses the path across staggered ranges and reopen', async () => {
  const requests = [];
  const cancels = [];
  let listings = 0;
  upstream.mockImplementation((url, init) => {
    if (!url.searchParams.has('alt')) {
      listings++;
      const second = url.searchParams.get('q').includes("'second' in parents");
      return Response.json({files: second ? [movie] : []});
    }
    const range = init.headers.get('Range');
    requests.push(range);
    return new Response(new ReadableStream({cancel() { cancels.push(range); }}), {status: 206});
  });
  const wave = offset => Promise.all(Array.from({length: 6}, (_, i) =>
    call(drive, discPath, {headers: isoHeaders(offset + i * 3)})));
  const initial = await wave(0);
  const canceled = Promise.all(initial.map(response => response.body.cancel()));
  const seek = await wave(300);
  await canceled;
  expect(cancels).toHaveLength(6);
  expect(seek.every(response => response.status === 206)).toBe(true);
  await Promise.all(seek.map(response => response.body.cancel()));
  for (const offset of [318, 321, 0]) {
    const response = await call(drive, discPath, {headers: isoHeaders(offset)});
    expect(response.status).toBe(206);
    await response.body.cancel();
  }
  expect(listings).toBe(2);
  expect(requests).toHaveLength(15);
  expect(requests.slice(-3)).toEqual(['bytes=318-320', 'bytes=321-323', 'bytes=0-2']);
  expect(global.fetch.mock.calls.filter(([url]) => url.endsWith('/token'))).toHaveLength(1);
});

test('an Android no-cache Range still refreshes stale file IDs once on 404', async () => {
  upstream.mockResolvedValueOnce(Response.json({files: [movie]}))
    .mockResolvedValueOnce(new Response(null, {status: 404}))
    .mockResolvedValueOnce(Response.json({files: [{...movie, id: 'replacement'}]}))
    .mockResolvedValueOnce(partial());
  const response = await call(drive, discPath, {headers: isoHeaders(9)});
  expect(response.status).toBe(206);
  expect(upstream.mock.calls[3][0].pathname.endsWith('/replacement')).toBe(true);
});

test('a transient Drive error retries only the affected range with identical bounds', async () => {
  upstream.mockResolvedValueOnce(Response.json({files: [movie]}))
    .mockResolvedValueOnce(new Response(null, {status: 502})).mockResolvedValueOnce(partial());
  const response = await call(drive, discPath, {headers: isoHeaders(9)});
  expect(response.status).toBe(206);
  expect(upstream.mock.calls.slice(1).map(([, init]) => init.headers.get('Range')))
    .toEqual(['bytes=9-11', 'bytes=9-11']);
});

function mockAccounts(...refreshTokens) {
  const network = global.fetch;
  const access = refreshTokens.map(() => random());
  const exchanges = [];
  global.fetch = jest.fn(async (url, init) => {
    if (!url.endsWith('/token')) return network(url, init);
    const index = refreshTokens.indexOf(init.body.get('refresh_token'));
    exchanges.push(index);
    if (index < 0 || init.body.get('client_id') !== env.GOOGLE_CLIENT_ID ||
        init.body.get('client_secret') !== env.GOOGLE_CLIENT_SECRET) return new Response(null, {status: 400});
    return Response.json({access_token: access[index], expires_in: 3600});
  });
  const accounts = () => upstream.mock.calls.map(([, init]) =>
    access.findIndex(value => init.headers.get('Authorization') === 'Bearer ' + value));
  return {accounts, exchanges};
}

const quota = (status, reason) => Response.json({error: {errors: [{reason}], message: env.GOOGLE_CLIENT_SECRET}},
  {status, headers: {'Retry-After': '2'}});
const feature = '/1:/Feature%20%231.iso';

test.each([[403, 'rateLimitExceeded'], [403, 'userRateLimitExceeded'], [403, 'downloadQuotaExceeded'],
  [429, 'rateLimitExceeded']])('Drive %i %s immediately replays the range and cools only that account', async (status, reason) => {
  env.GOOGLE_REFRESH_TOKEN_2 = random();
  const {accounts, exchanges} = mockAccounts(env.GOOGLE_REFRESH_TOKEN, env.GOOGLE_REFRESH_TOKEN_2);
  const second = {...movie, id: 'other', name: 'Other.iso'};
  upstream.mockResolvedValueOnce(Response.json({files: [movie, second]}))
    .mockResolvedValueOnce(quota(status, reason)).mockImplementation(url =>
      url.searchParams.has('alt') ? partial() : Response.json({files: [movie, second]}));
  await post('/1:/', {});
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  try {
    const result = await call(drive, feature, {headers: {...isoHeaders(9), Cookie: random()}});
    expect(result.status).toBe(206);
    expect(result.headers.get('Content-Range')).toBe('bytes 9-11/12');
    expect(result.headers.has('Set-Cookie')).toBe(false);
    expect([...new Uint8Array(await result.arrayBuffer())]).toEqual([1, 2, 3]);
    const [[url, first], [replayUrl, replay]] = upstream.mock.calls.slice(1);
    expect(replayUrl.href).toBe(url.href);
    expect(replay.method).toBe('GET');
    expect(replay.signal).toBe(first.signal);
    expect(replay.redirect).toBe('manual');
    expect([...replay.headers.keys()]).toEqual(['authorization', 'range']);
    for (const init of [first, replay]) expect(init.headers.get('Range')).toBe('bytes=9-11');
    clock.mockReturnValue(now + 1799999);
    expect((await call(drive, '/1:/Other.iso', {headers: isoHeaders(9)})).status).toBe(206);
    // Lookup and media requests both skip the cooling primary.
    expect(accounts()).toEqual([0, 0, 1, 1, 1]);
    clock.mockReturnValue(now + 1800000);
    expect((await call(drive, feature, {headers: isoHeaders(9)})).status).toBe(206);
    // The directory cache has also expired. Both calls use the warm primary again.
    expect(accounts()).toEqual([0, 0, 1, 1, 1, 0, 0]);
    expect(exchanges).toEqual([0, 1]);
  } finally { clock.mockRestore(); }
});

test('numbered, sparse and legacy backups retry the identical listing once per unique token', async () => {
  env.GOOGLE_REFRESH_TOKEN_10 = random();
  env.GDRIVE_REFRESH_TOKEN_2 = random();
  env.GOOGLE_REFRESH_TOKEN_3 = '';
  const legacy = random();
  env.GOOGLE_EXTRA_REFRESH_TOKENS = JSON.stringify([env.GOOGLE_REFRESH_TOKEN, env.GDRIVE_REFRESH_TOKEN_2, legacy]);
  const {accounts, exchanges} = mockAccounts(env.GOOGLE_REFRESH_TOKEN, env.GDRIVE_REFRESH_TOKEN_2,
    env.GOOGLE_REFRESH_TOKEN_10, legacy);
  upstream.mockResolvedValueOnce(quota(403, 'quotaExceeded')).mockResolvedValueOnce(new Response(null, {status: 429}))
    .mockResolvedValueOnce(quota(403, 'dailyLimitExceeded')).mockResolvedValueOnce(Response.json({files: [movie]}));
  const response = await post('/1:search', {q: 'Feature'});
  expect(response.status).toBe(200);
  expect(accounts()).toEqual([0, 1, 2, 3]);
  expect(exchanges).toEqual([0, 1, 2, 3]);
  expect(new Set(upstream.mock.calls.map(([url]) => url.href)).size).toBe(1);
});

test('HEAD without a Google error body fails over and preserves suffix ranges', async () => {
  env.GDRIVE_REFRESH_TOKEN_3 = random();
  const {accounts} = mockAccounts(env.GOOGLE_REFRESH_TOKEN, env.GDRIVE_REFRESH_TOKEN_3);
  upstream.mockResolvedValueOnce(Response.json({files: [movie]}))
    .mockResolvedValueOnce(new Response(null, {status: 403}))
    .mockResolvedValueOnce(new Response(null, {status: 206, headers: {'Content-Range': 'bytes 9-11/12'}}));
  const result = await call(drive, feature, {method: 'HEAD', headers: {Range: 'bytes=-3'}});
  expect(result.status).toBe(206);
  expect(result.body).toBeNull();
  expect(accounts()).toEqual([0, 0, 1]);
  for (const [, init] of upstream.mock.calls.slice(1)) {
    expect(init.method).toBe('HEAD');
    expect(init.headers.get('Range')).toBe('bytes=-3');
  }
});

test('exhausted accounts return a safe cooldown without reissuing Drive or OAuth requests', async () => {
  env.GOOGLE_REFRESH_TOKEN_2 = random();
  const {accounts, exchanges} = mockAccounts(env.GOOGLE_REFRESH_TOKEN, env.GOOGLE_REFRESH_TOKEN_2);
  upstream.mockResolvedValueOnce(Response.json({files: [movie]}))
    .mockResolvedValueOnce(quota(403, 'downloadQuotaExceeded')).mockResolvedValueOnce(quota(429, 'rateLimitExceeded'));
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now());
  try {
    const first = await call(drive, feature, {headers: isoHeaders(0)});
    expect(first.status).toBe(429);
    expect(first.headers.get('Retry-After')).toBe('1800');
    expect(first.headers.get('X-Onyx-Upstream')).toBe('media-403-downloadQuotaExceeded');
    expect(await first.text()).not.toContain(env.GOOGLE_CLIENT_SECRET);
    clock.mockReturnValue(Date.now() + 8000);
    const later = await post('/1:/', {});
    expect(later.status).toBe(429);
    expect(later.headers.get('Retry-After')).toBe('1792');
    expect(accounts()).toEqual([0, 0, 1]);
    expect(exchanges).toEqual([0, 1]);
  } finally { clock.mockRestore(); }
});

test('explicit permission denials keep the primary and never use a backup', async () => {
  env.GOOGLE_REFRESH_TOKEN_2 = random();
  const {accounts, exchanges} = mockAccounts(env.GOOGLE_REFRESH_TOKEN, env.GOOGLE_REFRESH_TOKEN_2);
  upstream.mockResolvedValueOnce(Response.json({files: [movie]}))
    .mockResolvedValueOnce(quota(403, 'insufficientFilePermissions')).mockImplementation(partial);
  expect((await call(drive, feature)).status).toBe(403);
  expect((await call(drive, feature)).status).toBe(206);
  expect(accounts()).toEqual([0, 0, 0]);
  expect(exchanges).toEqual([0]);
});

test('a rate-limited token exchange skips the primary, then a 401 refreshes only the backup', async () => {
  env.GOOGLE_REFRESH_TOKEN_2 = random();
  const {accounts, exchanges} = mockAccounts(env.GOOGLE_REFRESH_TOKEN, env.GOOGLE_REFRESH_TOKEN_2);
  const network = global.fetch;
  global.fetch = async (url, init) => {
    if (url.endsWith('/token') && init.body.get('refresh_token') === env.GOOGLE_REFRESH_TOKEN)
      return new Response(null, {status: 429});
    return network(url, init);
  };
  upstream.mockResolvedValueOnce(Response.json({files: [movie]}))
    .mockResolvedValueOnce(new Response(null, {status: 401})).mockImplementation(partial);
  expect((await call(drive, feature, {headers: isoHeaders(9)})).status).toBe(206);
  expect(accounts()).toEqual([1, 1, 1]);
  expect(exchanges).toEqual([1, 1]);
});

test('a canceled range never starts the next account', async () => {
  env.GOOGLE_REFRESH_TOKEN_2 = random();
  const {exchanges} = mockAccounts(env.GOOGLE_REFRESH_TOKEN, env.GOOGLE_REFRESH_TOKEN_2);
  const controller = new AbortController();
  upstream.mockResolvedValueOnce(Response.json({files: [movie]})).mockImplementationOnce(() => {
    controller.abort();
    return quota(429, 'userRateLimitExceeded');
  });
  const result = await call(drive, feature, {headers: isoHeaders(9), signal: controller.signal});
  expect(result.ok).toBe(false);
  expect(exchanges).toEqual([0]);
  expect(upstream).toHaveBeenCalledTimes(2);
});

test('six concurrent 429s share one backup exchange and preserve independent byte ranges', async () => {
  env.GOOGLE_REFRESH_TOKEN_2 = random();
  const {accounts, exchanges} = mockAccounts(env.GOOGLE_REFRESH_TOKEN, env.GOOGLE_REFRESH_TOKEN_2);
  const pending = [];
  upstream.mockResolvedValueOnce(Response.json({files: [movie]})).mockImplementation(() => {
    if (pending.length === 6) return partial();
    return new Promise(resolve => {
      pending.push(resolve);
      if (pending.length === 6) pending.forEach(done => done(quota(429, 'rateLimitExceeded')));
    });
  });
  const bounds = Array.from({length: 6}, (_, i) => isoHeaders(i * 3));
  const results = await Promise.all(bounds.map(headers => call(drive, feature, {headers})));
  expect(results.every(r => r.status === 206)).toBe(true);
  expect(exchanges).toEqual([0, 1]);
  expect(accounts().slice(-6)).toEqual([1, 1, 1, 1, 1, 1]);
  expect(upstream.mock.calls.slice(-6).map(([, init]) => init.headers.get('Range')).sort())
    .toEqual(bounds.map(headers => headers.Range).sort());
});

test('disconnect during media fetch aborts that lane without retrying or poisoning the next seek', async () => {
  const controller = new AbortController();
  let started;
  const waiting = new Promise(resolve => { started = resolve; });
  upstream.mockResolvedValueOnce(Response.json({files: [movie]}))
    .mockImplementationOnce((url, {signal}) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {once: true});
      started();
    })).mockResolvedValueOnce(partial());
  const old = call(drive, discPath, {headers: isoHeaders(0), signal: controller.signal});
  await waiting;
  controller.abort();
  const next = await call(drive, discPath, {headers: isoHeaders(9)});
  expect((await old).ok).toBe(false);
  expect(next.status).toBe(206);
  expect(upstream).toHaveBeenCalledTimes(3);
});

test('six stale media credentials share one refresh and replay each range just once', async () => {
  const old = [];
  upstream.mockResolvedValueOnce(Response.json({files: [movie]}))
    .mockImplementation(() => {
      if (old.length === 6) return partial();
      return new Promise(resolve => {
        old.push(resolve);
        if (old.length === 6) old.forEach(done => done(new Response(null, {status: 401})));
      });
    });
  const replies = await Promise.all(Array.from({length: 6}, (_, i) =>
    call(drive, discPath, {headers: isoHeaders(i * 3)})));
  expect(replies.every(reply => reply.status === 206)).toBe(true);
  expect(global.fetch.mock.calls.filter(([url]) => url.endsWith('/token'))).toHaveLength(2);
  expect(upstream).toHaveBeenCalledTimes(13);
});

test('media redirects fail closed and only expose a safe stage and status', async () => {
  upstream.mockResolvedValueOnce(Response.json({files: [movie]}))
    .mockResolvedValueOnce(Response.redirect('https://other.example/', 307));
  const response = await call(drive, discPath, {headers: isoHeaders(0)});
  expect(response.status).toBe(503);
  expect(response.headers.get('X-Onyx-Upstream')).toBe('media-307');
  expect(response.headers.has('Location')).toBe(false);
  expect(upstream.mock.calls[1][1].redirect).toBe('manual');
  expect(upstream).toHaveBeenCalledTimes(2);
});

test('cold metadata timeout starts after OAuth and a failed lookup never sticks to a file', async () => {
  const events = [];
  const timeout = jest.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    events.push('timeout');
    return new AbortController().signal;
  });
  const network = global.fetch;
  global.fetch = async (url, init) => {
    const response = await network(url, init);
    if (url.endsWith('/token')) events.push('authorized');
    return response;
  };
  try {
    upstream.mockRejectedValueOnce(new DOMException('Timeout', 'TimeoutError'))
      .mockResolvedValueOnce(Response.json({files: [movie]}))
      .mockResolvedValueOnce(partial());
    const first = await call(drive, discPath, {headers: isoHeaders(0)});
    expect(events).toEqual(['timeout', 'authorized', 'timeout']);
    expect(first.headers.get('X-Onyx-Upstream')).toBe('list-timeout');
    const reopen = await call(drive, discPath, {headers: isoHeaders(0)});
    expect(reopen.status).toBe(206);
    expect(events).toHaveLength(4);
  } finally {
    timeout.mockRestore();
  }
});

test('TMDB rollout probe and artwork challenge anonymous clients without contacting TMDB', async () => {
  for (const path of ['/', '/3/movie/17', '/t/p/w500/poster.jpg']) {
    const reply = await call(tmdb, path, {jwt: null});
    expect(reply.status).toBe(401);
    expect(await reply.text()).toBe('{"error":"Sign in required"}');
  }
  expect(global.fetch).not.toHaveBeenCalled();
});

test.each(['/3/movie/17', '/t/p/w500/poster.jpg'])('TMDB %s is bearer-only and rejects upstream redirects', async path => {
  upstream.mockResolvedValueOnce(Response.redirect('https://other.example/', 302));
  const response = await call(tmdb, path);
  expect(response.status).toBe(503);
  expect(response.headers.has('Location')).toBe(false);
  expect(upstream).toHaveBeenCalledTimes(1);
  const [, options] = upstream.mock.calls[0];
  expect(options.redirect).toBe('manual');
  expect(options.headers.has('Authorization')).toBe(false);
});

test.each([drive, tmdb])('explicit empty allowlist denies all, malformed configuration fails closed %#', async worker => {
  for (const value of [[], '[]']) {
    env.FIREBASE_ALLOWED_UIDS = value;
    expect((await call(worker, '/')).status).toBe(403);
  }
  for (const value of [undefined, '', '{', 'null', '{}', '[null]', '[" "]']) {
    env.FIREBASE_ALLOWED_UIDS = value;
    expect((await call(worker, '/')).status).toBe(503);
  }
  expect(global.fetch).not.toHaveBeenCalled();
});

test('a timed-out JWKS fetch fails closed, releases the shared flight and can be retried', async () => {
  let cold;
  jest.isolateModules(() => { cold = require('../onyx-tmdb-proxy/src/index').default; });
  const timeout = jest.spyOn(AbortSignal, 'timeout');
  try {
    global.fetch.mockImplementationOnce(async (_url, init) => {
      if (!init.signal) throw new Error('Expected timeout');
      throw new DOMException('timeout', 'TimeoutError');
    });
    const responses = await Promise.all([call(cold, '/'), call(cold, '/')]);
    expect(responses.map(r => r.status)).toEqual([503, 503]);
    expect(timeout).toHaveBeenCalledWith(5000);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect((await call(cold, '/')).status).toBe(404);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  } finally { timeout.mockRestore(); }
});

test('listing caps bytes during streaming even without Content-Length', async () => {
  const cancel = jest.fn();
  const chunk = new TextEncoder().encode('é'.repeat(16385));
  const body = new ReadableStream({pull(controller) { controller.enqueue(chunk); }, cancel});
  const request = new Request('https://worker.example/0:/', {
    method: 'POST', headers: {Authorization: 'Bearer ' + valid, 'X-GD-Shield': env.WORKER_SHIELD_TOKEN},
    body, duplex: 'half',
  });
  expect(request.headers.has('Content-Length')).toBe(false);
  expect((await drive.fetch(request, env, {})).status).toBe(400);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(upstream).not.toHaveBeenCalled();
});

function pushStore() {
  const state = new Map();
  env.ONYX_PUSH_KV = {
    get: async key => JSON.parse(state.get(key) || 'null'),
    put: async (key, value) => { state.set(key, value); },
  };
  return env.ONYX_PUSH_KV;
}

const pushCall = (verb, device, jwt = valid) => call(drive, '/api/push/' + verb,
  {method: 'POST', jwt, body: JSON.stringify(device)});

test.each(['register', 'unregister'])('push %s requires an allowlisted signed subject and a bounded body', async verb => {
  const kv = pushStore();
  const device = {deviceId: random(), token: random()};
  expect((await pushCall(verb, device, null)).status).toBe(401);
  expect((await pushCall(verb, device, token({sub: random()}))).status).toBe(403);
  for (const bad of [{}, {...device, uid: user}, {...device, token: 'bad'}, {...device, token: 'a'.repeat(5000)}]) {
    expect((await pushCall(verb, bad)).status).toBe(400);
  }
  expect(await kv.get('push:' + user)).toBeNull();
  expect(upstream).not.toHaveBeenCalled();
});

test('push rotates one installation, bounds devices and ignores stale unregister', async () => {
  const kv = pushStore();
  const device = {deviceId: random(), token: random()};
  const rotated = {...device, token: random()};
  for (let i = 0; i < 9; i++) await pushCall('register', {deviceId: random(), token: random()});
  for (const d of [device, rotated, rotated]) expect((await pushCall('register', d)).status).toBe(200);
  await pushCall('unregister', device);
  expect(await kv.get('push:' + user)).toHaveLength(8);
  await pushCall('unregister', rotated);
  expect(await kv.get('push:' + user)).toHaveLength(7);
});

test('push jobs are inert without KV or credentials', async () => {
  await drive.scheduled({}, {...env, FCM_SERVICE_ACCOUNT_JSON: '{}'}, {});
  expect((await pushCall('register', {deviceId: random(), token: random()})).status).toBe(503);
  pushStore();
  await drive.scheduled({}, env, {});
  expect(upstream).not.toHaveBeenCalled();
});

test.each(['UNREGISTERED', 'INVALID_ARGUMENT'])('Cron silently seeds and prunes %s only for allowed recipients', async code => {
  const kv = pushStore();
  const stale = {deviceId: random(), token: random()};
  const good = {deviceId: 'device-test', token: random()};
  for (const item of [stale, good]) await pushCall('register', item);
  await kv.put('push:' + random(), JSON.stringify([{deviceId: random(), token: random()}]));
  env.FCM_SERVICE_ACCOUNT_JSON = JSON.stringify({project_id: project, client_email: random(),
    private_key: privateKey.export({type: 'pkcs8', format: 'pem'})});
  const initial = [{name: 'Initial.mkv', id: random()}];
  const files = [];
  const children = [];
  const sent = [];
  const real = global.fetch;
  global.fetch = async (url, init) => {
    if (url === 'https://oauth2.googleapis.com/token' && init.body.has('assertion')) {
      const claims = JSON.parse(Buffer.from(init.body.get('assertion').split('.')[1], 'base64url'));
      expect(claims.scope).toBe('https://www.googleapis.com/auth/firebase.messaging');
      expect(init.redirect).toBe('manual');
      return Response.json({access_token: random()});
    }
    return real(url, init);
  };
  upstream.mockImplementation((url, init) => {
    if (url.hostname === 'www.googleapis.com') {
      const fields = url.searchParams.get('fields');
      if (fields === 'name') return Response.json({name: 'Library'});
      if (fields.includes('parents')) return Response.json({files: children.filter(file =>
        url.searchParams.get('q').includes(file.parents[0]))});
      return Response.json(url.searchParams.has('pageToken') ? {files} : {files: initial, nextPageToken: 'next'});
    }
    expect(url.hostname).toBe('fcm.googleapis.com');
    expect(init.redirect).toBe('manual');
    const {message} = JSON.parse(init.body);
    sent.push(message);
    if (message.token === stale.token) return Response.json({error: {details: [
      {'@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: code}]}}, {status: 400});
    return Response.json({});
  });
  const sync = () => drive.scheduled({}, env, {waitUntil() {}});
  await sync();
  expect(sent).toHaveLength(0);
  expect(await kv.get('catalog_snapshot')).toHaveLength(1);
  files.push({name: 'Movie.2026.2160p.DV.mkv', id: random()}, {name: 'https://example.invalid/file.mkv', id: random()});
  await sync();
  await sync();
  expect(sent).toHaveLength(2);
  expect(await kv.get('push:' + user)).toHaveLength(1);
  const message = sent.find(m => m.token === good.token);
  expect(message.android.priority).toBe('HIGH');
  expect(message.notification).toBeUndefined();
  expect(message.data).toMatchObject({type: 'new_titles', installation: 'adf84c9a7fa59296', count: '1'});
  const [title] = JSON.parse(message.data.titles);
  expect(title).toMatchObject({title: 'Movie', mediaType: 'movie', series: false, year: '2026', quality: '4K • DV', id: expect.stringMatching(/^[a-f0-9]{16}$/)});
  for (const secret of [valid, files[0].id, good.token, env.WORKER_SHIELD_TOKEN, 'https:'])
    expect(JSON.stringify(message.data).includes(secret)).toBe(false);
  // Upgrade the old bare-ID snapshot without re-announcing earlier titles.
  await kv.put('catalog_snapshot', JSON.stringify((await kv.get('catalog_snapshot')).map(row => row.id)));
  const show = {name: 'VisionQuest', id: random(), mimeType: 'application/vnd.google-apps.folder'};
  files.push(show);
  const season = {...show, name: 'Season 1', id: random(), parents: [show.id]};
  const nested = code === 'UNREGISTERED';
  if (nested) children.push(season);
  for (let i = 1; i <= 8; i++) children.push({
    name: 'VisionQuest_S01E0' + i + '_2026_4K_WEB-DL_DDP_Atmos.mkv', id: random(), parents: [nested ? season.id : show.id],
  });
  await sync();
  await sync();
  expect(sent).toHaveLength(3);
  const [series] = JSON.parse(sent[2].data.titles);
  expect(sent[2].data.count).toBe('1');
  expect(series).toMatchObject({title: 'VisionQuest', year: '2026', quality: '4K', mediaType: 'series', series: true});
  expect(await kv.get('catalog_snapshot')).toContainEqual({id: series.id, mediaType: 'series'});
  env.FIREBASE_ALLOWED_UIDS = JSON.stringify([]);
  files.push({name: 'Other.mkv', id: random()});
  await sync();
  expect(sent).toHaveLength(3);
});

test('Cron batches subfolders, flattens collections, and retains a complete snapshot on a failed page', async () => {
  const kv = pushStore();
  env.FCM_SERVICE_ACCOUNT_JSON = '{}';
  const folder = 'application/vnd.google-apps.folder';
  const show = {name: 'Show', id: random(), mimeType: folder};
  const group = {name: 'Collection', id: random(), mimeType: folder};
  const one = {name: 'One.mp4', id: random(), parents: [group.id]};
  const two = {name: 'Two.mkv', id: random(), parents: [group.id]};
  const episode = {name: 'Show S01E01.mp4', id: random(), parents: [show.id]};
  let complete = true;
  upstream.mockImplementation(url => url.searchParams.get('fields').includes('parents')
    ? Response.json({files: [one, two, episode], incompleteSearch: !complete})
    : Response.json({files: [show, group]}));
  await drive.scheduled({}, env, {});
  expect(upstream).toHaveBeenCalledTimes(5); // Two names, two listings, one batched child lookup.
  const baseline = await kv.get('catalog_snapshot');
  expect(baseline).toHaveLength(3);
  complete = false;
  await expect(drive.scheduled({}, env, {})).rejects.toThrow('Catalog push sync failed');
  expect(await kv.get('catalog_snapshot')).toEqual(baseline);
});

test('Cron distinguishes a series root from a multi-quality movie folder regardless of root order', async () => {
  const kv = pushStore();
  env.FCM_SERVICE_ACCOUNT_JSON = '{}';
  const folder = 'application/vnd.google-apps.folder';
  const film = {name: 'Feature (2026)', id: random(), mimeType: folder};
  const show = {name: 'VisionQuest', id: random(), mimeType: folder};
  upstream.mockImplementation(url => {
    const fields = url.searchParams.get('fields');
    if (fields === 'name') return Response.json({name: url.pathname.endsWith('/first') ? 'TV Shows' : 'Movies'});
    if (fields.includes('parents')) return Response.json({files: [
      ...['1080p', '4K'].map(tag => ({name: 'Feature.2026.' + tag + '.mkv', parents: [film.id], id: random()})),
      ...['Pilot', 'Return'].map(name => ({name: name + '.mkv', parents: [show.id], id: random()})),
    ]});
    return Response.json({files: [url.searchParams.get('q').includes('first') ? show : film]});
  });
  await drive.scheduled({}, env, {});
  expect((await kv.get('catalog_snapshot')).map(row => row.mediaType).sort()).toEqual(['movie', 'series']);
});
