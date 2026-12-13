import {arrayBinding, binding, requireOk} from '../../shared/security.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FILES = 'https://www.googleapis.com/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,mimeType,size,modifiedTime,driveId,kind,fileExtension';
const clients = new WeakMap();
const encoder = new TextEncoder();

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function assertion(account) {
  const pem = binding(account.private_key).replace(/-----[\w ]+-----|\s/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
    {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const encode = value => base64url(encoder.encode(JSON.stringify(value)));
  const payload = encode({alg: 'RS256', typ: 'JWT'}) + '.' + encode({
    iss: binding(account.client_email), aud: TOKEN_URL, iat: now, exp: now + 3600,
    scope: 'https://www.googleapis.com/auth/drive.readonly',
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
  const response = await fetch(TOKEN_URL, {method: 'POST', body: new URLSearchParams(params), redirect: 'manual'});
  requireOk(response.ok, response.status === 429 ? 429 : 503);
  const data = await response.json();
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

export function driveClient(env) {
  if (clients.has(env)) return clients.get(env);
  const roots = arrayBinding(env.DRIVE_ROOT_IDS).map(driveId);
  const slots = credentialSlots(env);
  let cursor = 0;

  // Only cache metadata and tokens in this binding set's isolate. Media is never buffered.
  async function google(url, options = {}) {
    const slot = slots[cursor++ % slots.length];
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!slot.access || slot.until <= Date.now()) {
        slot.loading ??= exchange(slot, env).finally(() => { slot.loading = undefined; });
        await slot.loading;
      }
      const token = slot.access;
      const headers = new Headers(options.headers);
      headers.set('Authorization', 'Bearer ' + token);
      const response = await fetch(url, {...options, headers, redirect: 'manual'});
      if (response.ok) return response;
      await response.body?.cancel();
      if (response.status === 401 && !attempt) {
        if (token === slot.access) slot.access = null;
        continue;
      }
      // Never return a Google error body, Location or credentials to a client.
      requireOk(false, [404, 416, 429].includes(response.status) ? response.status : 503);
    }
  }

  async function list(parent, filter, pageToken) {
    const params = new URLSearchParams({
      includeItemsFromAllDrives: 'true', supportsAllDrives: 'true', pageSize: '100',
      fields: 'nextPageToken,files(' + FIELDS + ')', orderBy: 'folder,name,modifiedTime desc',
      q: "'" + driveId(parent) + "' in parents and trashed = false and name != '.password' " +
        "and mimeType != 'application/vnd.google-apps.shortcut'" + filter,
    });
    if (pageToken) params.set('pageToken', pageToken);
    const result = await (await google(FILES + '?' + params)).json();
    requireOk(Array.isArray(result.files));
    return result;
  }

  const cache = new Map();
  const lookups = new Map();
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
        lookups.set(key, pending);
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

  function media(id, range, method) {
    return google(FILES + '/' + driveId(id) + '?alt=media&supportsAllDrives=true', {
      method, headers: range ? {Range: range} : {},
    });
  }

  const client = {roots, resolve, directory, media};
  clients.set(env, client);
  return client;
}
