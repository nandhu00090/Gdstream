import {arrayBinding, binding, Failure, requireOk} from '../../shared/security.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FILES = 'https://www.googleapis.com/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,mimeType,size,modifiedTime,driveId,kind,fileExtension';
const clients = new WeakMap();
const encoder = new TextEncoder();

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function assertion(account, scope = 'https://www.googleapis.com/auth/drive.readonly') {
  const pem = binding(account.private_key).replace(/-----[\w ]+-----|\s/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
    {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const encode = value => base64url(encoder.encode(JSON.stringify(value)));
  const payload = encode({alg: 'RS256', typ: 'JWT'}) + '.' + encode({
    iss: binding(account.client_email), aud: TOKEN_URL, iat: now, exp: now + 3600,
    scope,
  });
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(payload));
  return payload + '.' + base64url(new Uint8Array(signature));
}

function credentialSlots(env) {
  if (env.GOOGLE_SERVICE_ACCOUNTS) {
    return arrayBinding(env.GOOGLE_SERVICE_ACCOUNTS).map(account => {
      binding(account.client_email);
      binding(account.private_key);
      return {account};
    });
  }
  binding(env.GOOGLE_CLIENT_ID);
  binding(env.GOOGLE_CLIENT_SECRET);
  const extra = env.GOOGLE_EXTRA_REFRESH_TOKENS || [];
  const tokens = typeof extra === 'string' ? JSON.parse(extra) : extra;
  requireOk(Array.isArray(tokens));
  return [env.GOOGLE_REFRESH_TOKEN, ...tokens].map(value => ({refresh: binding(value)}));
}

async function exchange(slot, env) {
  const params = slot.account
    ? {grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: await assertion(slot.account)}
    : {grant_type: 'refresh_token', client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: slot.refresh};
  let response, data;
  try {
    response = await fetch(TOKEN_URL, {method: 'POST', body: new URLSearchParams(params),
      redirect: 'manual', signal: AbortSignal.timeout(12000)});
    if (!response.ok) {
      await response.body?.cancel();
      throw new Failure(response.status === 429 ? 429 : 503, 'oauth-' + response.status);
    }
    data = await response.json();
  } catch (error) {
    if (error instanceof Failure) throw error;
    throw new Failure(503, error?.name === 'TimeoutError' ? 'oauth-timeout' : 'oauth-network');
  }
  slot.access = binding(data.access_token);
  slot.until = Date.now() + 1000 * (Math.min(data.expires_in || 3600, 3600) - 60);
}

function escapeTerm(term) {
  return term.replace(/['\\]/g, char => '\\' + char);
}

function driveId(value) {
  requireOk(typeof value === 'string' && /^[\w-]+$/.test(value));
  return value;
}

// Expose only known categories, never Google messages, identifiers or Locations.
const limits = new Set(['userRateLimitExceeded', 'rateLimitExceeded', 'downloadQuotaExceeded',
  'dailyLimitExceeded', 'quotaExceeded']);

async function driveFailure(response, stage) {
  const status = response.status;
  let reason;
  if (status === 403 || status === 429) {
    const data = await response.json().catch(() => null);
    reason = data?.error?.errors?.[0]?.reason;
  } else {
    await response.body?.cancel();
  }
  const limited = status === 429 || limits.has(reason);
  const denied = ['insufficientFilePermissions', 'cannotDownloadAbusiveFile', 'fileNotDownloadable'].includes(reason);
  const upstream = stage + '-' + status + (limits.has(reason) || denied ? '-' + reason : '');
  const error = new Failure(limited ? 429 : denied ? 403 : [404, 416].includes(status) ? status : 503, upstream);
  if (limited) {
    const delay = Number(response.headers.get('Retry-After'));
    error.retryAfter = Number.isInteger(delay) && delay > 0 ? Math.min(delay, 60)
      : reason === 'downloadQuotaExceeded' ? 30 : 2;
  }
  return error;
}

export function driveClient(env, ctx) {
  // Keep only plain metadata, credentials and bounded pending work in the isolate.
  // A request's context, AbortSignal and media stream must never be cached.
  if (!clients.has(env)) {
    clients.set(env, {
      roots: arrayBinding(env.DRIVE_ROOT_IDS).map(driveId), slots: credentialSlots(env), cursor: 0,
      cache: new Map(), lookups: new Map(), throttles: new Map(),
    });
  }
  const state = clients.get(env);
  const {roots, slots, cache, lookups, throttles} = state;

  function shared(task) {
    // A seek can disconnect the lane which started a lookup needed by its siblings.
    ctx?.waitUntil?.(task.catch(() => {}));
    return task;
  }

  async function google(url, options = {}, mediaId) {
    const slot = slots[state.cursor++ % slots.length];
    let refreshed = false;
    let retried = false;
    while (true) {
      options.signal?.throwIfAborted();
      if (mediaId) {
        const throttle = throttles.get(mediaId);
        const remaining = throttle?.until - Date.now();
        if (remaining > 0) {
          throw new Failure(429, throttle.upstream, Math.ceil(remaining / 1000));
        }
        throttles.delete(mediaId);
      }
      if (!slot.access || slot.until <= Date.now()) {
        slot.loading ??= shared(exchange(slot, env).finally(() => { slot.loading = undefined; }));
        await slot.loading;
      }
      options.signal?.throwIfAborted();
      const token = slot.access;
      const headers = new Headers(options.headers);
      headers.set('Authorization', 'Bearer ' + token);
      let response;
      try {
        // Start the metadata budget *after* any cold OAuth exchange. Never
        // attach a fixed timeout to a streaming body.
        const signal = mediaId ? options.signal : AbortSignal.timeout(15000);
        response = await fetch(url, {...options, headers, redirect: 'manual', signal});
      } catch (error) {
        if (options.signal?.aborted) throw error;
        if (error?.name === 'TimeoutError') throw new Failure(503, mediaId ? 'media-timeout' : 'list-timeout');
      }
      if (response?.ok) return response;
      if (response?.status === 401 && !refreshed) {
        await response.body?.cancel();
        if (token === slot.access) slot.access = null;
        refreshed = true;
        continue;
      }

      // One jittered retry for transport or server errors before the client's
      // own retry budget. Rate limits and permanent denials never spin here.
      if (!response || response.status === 408 || response.status >= 500) {
        if (!retried) {
          retried = true;
          await response?.body?.cancel();
          await new Promise(resolve => setTimeout(resolve, 200 + Math.random() * 250));
          continue;
        }
        if (!response) {
          throw new Failure(503, mediaId ? 'media-network' : 'list-network');
        }
      }
      const failure = await driveFailure(response, mediaId ? 'media' : 'list');
      if (mediaId && failure.retryAfter) {
        if (throttles.size >= 128) throttles.delete(throttles.keys().next().value);
        throttles.set(mediaId, {until: Date.now() + failure.retryAfter * 1000, upstream: failure.upstream});
      }
      throw failure;
    }
  }

  async function list(parent, filter, pageToken) {
    const batch = Array.isArray(parent);
    const parents = batch ? parent : [parent];
    const clause = parents.map(id => "'" + driveId(id) + "' in parents").join(' or ');
    const params = new URLSearchParams({
      includeItemsFromAllDrives: 'true', supportsAllDrives: 'true', pageSize: batch ? '1000' : '100',
      fields: 'nextPageToken,incompleteSearch,files(' + FIELDS + (batch ? ',parents)' : ')'), orderBy: 'folder,name,modifiedTime desc',
      q: (batch ? '(' + clause + ')' : clause) + " and trashed = false and name != '.password' " +
        "and mimeType != 'application/vnd.google-apps.shortcut'" + filter,
    });
    if (pageToken) params.set('pageToken', pageToken);
    const result = await (await google(FILES + '?' + params)).json();
    requireOk(!result.incompleteSearch && Array.isArray(result.files));
    return result;
  }

  function remember(parent, name, file) {
    if (file) driveId(file.id);
    if (cache.size >= 1024) cache.delete(cache.keys().next().value);
    cache.set(parent + '/' + name, {file, until: Date.now() + (file ? 300000 : 15000)});
  }

  async function resolve(root, parts, reload) {
    let file = {id: root, mimeType: FOLDER};
    for (const name of parts) {
      if (file?.mimeType !== FOLDER) return null;
      const parent = file.id;
      const key = parent + '/' + name;
      const saved = cache.get(key);
      if (!reload && saved?.until > Date.now()) {
        file = saved.file;
        continue;
      }
      // A cold six-lane ISO seek should incur one directory lookup, even
      // when the title is in a later root and the first lookup is a miss.
      if (!lookups.has(key)) {
        const pending = list(parent, " and name = '" + escapeTerm(name) + "'").then(result => {
          const found = result.files.find(entry => entry.name === name) || null;
          remember(parent, name, found);
          return found;
        }).finally(() => lookups.delete(key));
        lookups.set(key, shared(pending));
      }
      file = await lookups.get(key);
    }
    return file;
  }

  async function directory(parent, query, pageToken) {
    const filter = query ? " and name contains '" + escapeTerm(query) + "'" : '';
    const result = await list(parent, filter, pageToken);
    for (const file of result.files) remember(parent, file.name, file);
    return result;
  }

  function media(id, range, method, signal) {
    return google(FILES + '/' + driveId(id) + '?alt=media&supportsAllDrives=true', {
      method, signal, headers: range ? {Range: range} : {},
    }, id);
  }

  // Root IDs carry no type or stable positional convention. Only Cron needs
  // the display name to recognize a library dedicated to TV shows.
  async function rootName(root) {
    const response = await google(FILES + '/' + driveId(root) + '?fields=name&supportsAllDrives=true');
    return (await response.json()).name || '';
  }

  return {roots, rootName, resolve, directory, media, children: (parents, cursor) => list(parents, '', cursor)};
}
