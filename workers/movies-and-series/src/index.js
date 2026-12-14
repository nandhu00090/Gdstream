import {binding, protectedFetch, requireOk} from '../../shared/security.js';
import {pushRegistration, scanTitles} from './push.js';
import {driveClient} from './drive.js';

const folder = 'application/vnd.google-apps.folder';
const encoder = new TextEncoder();
const utf8 = text => encoder.encode(text);

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', utf8(binding(secret)), {name: 'HMAC', hash: 'SHA-256'},
    false, ['sign', 'verify']);
}

async function checkShield(request, key, secret) {
  const provided = request.headers.get('X-GD-Shield');
  requireOk(provided, 403);
  const expected = await crypto.subtle.sign('HMAC', key, utf8(secret));
  requireOk(await crypto.subtle.verify('HMAC', key, expected, utf8(provided)), 403);
}

// Retain the old AES-CBC + HMAC format solely for existing cached links.
// The MAC covers the plaintext, so all decode/expiry/MAC failures must look alike.
async function legacyId(params, aes, mac) {
  async function decrypt(name) {
    const raw = Uint8Array.from(atob(params.get(name)), c => c.charCodeAt(0));
    const plain = await crypto.subtle.decrypt({name: 'AES-CBC', iv: raw.slice(0, 16)}, aes, raw.slice(16));
    return new TextDecoder().decode(plain);
  }
  try {
    const tag = params.get('mac');
    requireOk(/^[a-f\d]{64}$/i.test(tag));
    const [id, expires] = await Promise.all([decrypt('file'), decrypt('expiry')]);
    const signature = Uint8Array.from(tag.match(/../g), hex => parseInt(hex, 16));
    const valid = await crypto.subtle.verify('HMAC', mac, signature, utf8(id + '|' + expires));
    requireOk(valid && /^[\w-]+$/.test(id) && /^\d+$/.test(expires) && Number(expires) > Date.now());
    return id;
  } catch {
    requireOk(false, 403);
  }
}

async function describe(file, parentPath, key) {
  const {name, size, mimeType, modifiedTime, kind, fileExtension} = file;
  const opaque = async value => {
    const bytes = await crypto.subtle.sign('HMAC', key, utf8('id:' + (value || '')));
    return btoa(String.fromCharCode(...new Uint8Array(bytes)));
  };
  // Path links stay valid across catalog cache restores and require fresh bearer
  // auth on every request. Never give the client a Drive URL or an OAuth token.
  return {name, size, mimeType, modifiedTime, kind, fileExtension,
    id: await opaque(file.id), driveId: await opaque(file.driveId),
    link: mimeType === folder ? null : parentPath + encodeURIComponent(name)};
}

function parsePath(path) {
  const match = /^\/(\d+):(search|\/.*)$/.exec(path);
  requireOk(match, 404);
  const search = match[2] === 'search';
  const directory = search || path.endsWith('/');
  const parts = search ? [] : match[2].slice(1).split('/');
  if (directory && !search) parts.pop();
  try {
    const decoded = parts.map(decodeURIComponent);
    requireOk(decoded.length <= 20 && decoded.every(name =>
      name && !/[/\x00-\x1f]/.test(name) && !['.', '..', '.password'].includes(name)), 400);
    return {index: Number(match[1]), parts: decoded, directory, search};
  } catch {
    requireOk(false, 400);
  }
}

const MAX_LISTING_BYTES = 64 * 1024;

async function listingBody(request, limit = MAX_LISTING_BYTES) {
  requireOk(request.body && Number(request.headers.get('Content-Length')) <= limit, 400);
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let length = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      if (value.byteLength > bytes.length - length) {
        reader.cancel().catch(() => {});
        throw new Error('Listing too large');
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(0, length)));
  } catch {
    requireOk(false, 400);
  } finally {
    reader.releaseLock();
  }
}

async function listing(body, headers, path, parents, drive, key) {
  const query = path.search ? body?.q : '';
  requireOk(typeof query === 'string' && query.length <= 256, 400);
  let tokens = parents.map(() => '');
  if (body?.page_token) {
    try {
      requireOk(body.page_token.startsWith('multi:'));
      tokens = JSON.parse(atob(body.page_token.slice(6)));
      requireOk(Array.isArray(tokens) && tokens.length === parents.length &&
        tokens.every(token => token === null || typeof token === 'string'));
    } catch {
      requireOk(false, 400);
    }
  }
  const pages = await Promise.all(parents.map((parent, index) =>
    parent?.mimeType === folder && tokens[index] !== null
      ? drive.directory(parent.id, query, tokens[index]) : null));
  const next = pages.map(page => page?.nextPageToken || null);
  const seen = new Set();
  const files = [];
  const prefix = path.parts.map(name => encodeURIComponent(name) + '/').join('');
  for (const [index, page] of pages.entries()) {
    for (const file of page?.files || []) {
      if (seen.has(file.id)) continue;
      seen.add(file.id);
      files.push(describe(file, '/' + (path.index || index) + ':/' + prefix, key));
    }
  }
  const rows = await Promise.all(files);
  rows.sort((a, b) => Number(b.mimeType === folder) - Number(a.mimeType === folder) ||
    a.name.localeCompare(b.name, 'en', {sensitivity: 'base'}));
  return Response.json({nextPageToken: next.some(Boolean) ? 'multi:' + btoa(JSON.stringify(next)) : null,
    curPageIndex: Number(body?.page_index) || 0, data: {files: rows}}, {headers});
}

async function stream(request, headers, drive, file) {
  const range = request.headers.get('Range');
  requireOk(!range || /^bytes=(?:\d+-\d*|-\d+)$/i.test(range), 416);
  const response = await drive.media(file.id, range, request.method, request.signal);
  for (const name of ['Content-Type', 'Content-Range', 'Content-Length', 'Last-Modified', 'ETag']) {
    if (response.headers.has(name)) headers.set(name, response.headers.get(name));
  }
  headers.set('Accept-Ranges', 'bytes');
  if (file.name) headers.set('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(file.name));
  return new Response(request.method === 'HEAD' ? null : response.body, {status: response.status, headers});
}

export default {
  async scheduled(event, env, ctx) {
    if (!env.ONYX_PUSH_KV || !env.FCM_SERVICE_ACCOUNT_JSON) return;
    try {
      const key = await hmacKey(env.HMAC_BASE_KEY);
      await scanTitles(env, driveClient(env, ctx), file => describe(file, '', key));
    } catch {
      // Never propagate provider responses or request data into Cron logs.
      throw new Error('Catalog push sync failed');
    }
  },
  async fetch(request, env, ctx) {
    return protectedFetch(request, env, ['POST', 'GET', 'HEAD'], async (url, headers, uid) => {
      if (url.pathname === '/api/push/register' || url.pathname === '/api/push/unregister') {
        requireOk(request.method === 'POST', 405);
        requireOk(!url.search, 400);
        return pushRegistration(env, uid, await listingBody(request, 4096), url.pathname.endsWith('/register'), headers);
      }
      const drive = driveClient(env, ctx);
      const key = await hmacKey(env.HMAC_BASE_KEY);
      const aes = await crypto.subtle.importKey('raw', utf8(binding(env.CRYPTO_BASE_KEY)),
        'AES-CBC', false, ['decrypt']);
      const shield = binding(env.WORKER_SHIELD_TOKEN);
      const post = request.method === 'POST';
      if (post) await checkShield(request, key, shield);
      const params = url.searchParams;
      for (const name of params.keys()) {
        requireOk(!/^(?:authorization|auth|bearer|token|access_token|id_token|key|api_key)$/i.test(name), 400);
      }
      if (url.pathname === '/login') {
        requireOk(post, 405);
        // The native handshake no longer grants a separate password/cookie session.
        return Response.json({ok: true}, {headers});
      }
      if (url.pathname === '/download.aspx') {
        requireOk(!post, 405);
        return stream(request, headers, drive, {id: await legacyId(params, aes, key)});
      }

      const path = parsePath(url.pathname);
      requireOk(path.index < drive.roots.length, 404);
      requireOk(!path.directory || post, 405);
      const roots = path.index === 0 ? drive.roots : [drive.roots[path.index]];
      // Android sends no-cache on every ISO range. It applies to the bytes,
      // not the Drive path lookup. Keep explicit directory refreshes intact.
      const reload = params.has('_t') || (post && request.headers.get('Cache-Control')?.includes('no-cache'));
      if (path.directory) {
        const body = await listingBody(request);
        const parents = await Promise.all(roots.map(root => drive.resolve(root, path.parts, reload)));
        return listing(body, headers, path, parents, drive, key);
      }
      for (const root of roots) {
        const file = await drive.resolve(root, path.parts, reload);
        if (!file || file.mimeType === folder) continue;
        if (post) {
          const parent = url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1);
          return Response.json(await describe(file, parent, key), {headers});
        }
        try {
          return await stream(request, headers, drive, file);
        } catch (error) {
          if (error.status !== 404 || reload) throw error;
          // A replaced file can have a new Drive ID under the same library path.
          const fresh = await drive.resolve(root, path.parts, true);
          if (fresh && fresh.mimeType !== folder && fresh.id !== file.id) {
            return stream(request, headers, drive, fresh);
          }
        }
      }
      requireOk(false, 404);
    });
  },
};
