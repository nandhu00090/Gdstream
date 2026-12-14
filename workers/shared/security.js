const JWKS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const algorithm = {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'};
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true});
let keys = new Map();
let expires = 0;
let refreshed = 0;
let pending;

export class Failure extends Error {
  constructor(status, upstream, retryAfter) {
    super();
    this.status = status;
    this.upstream = upstream;
    this.retryAfter = retryAfter;
  }
}

export function requireOk(condition, status = 503) {
  if (!condition) throw new Failure(status);
}

export function binding(value) {
  requireOk(typeof value === 'string' && value.trim());
  return value;
}

export function arrayBinding(value) {
  const items = typeof value === 'string' ? JSON.parse(value) : value;
  requireOk(Array.isArray(items) && items.length);
  return items;
}

async function refreshKeys() {
  const response = await fetch(JWKS, {redirect: 'manual', signal: AbortSignal.timeout(5000)});
  requireOk(response.ok);
  const jwks = await response.json();
  const next = new Map();
  for (const key of jwks.keys) {
    if (key.kty === 'RSA' && key.alg === 'RS256' && key.use === 'sig' && key.kid) {
      next.set(key.kid, await crypto.subtle.importKey('jwk', key, algorithm, false, ['verify']));
    }
  }
  requireOk(next.size);
  const age = response.headers.get('cache-control')?.match(/\bmax-age=(\d+)/i);
  refreshed = Date.now();
  expires = refreshed + 1000 * Math.min(Number(age?.[1] ?? 300), 3600);
  keys = next;
}

function decode(value) {
  const base = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base), c => c.charCodeAt(0));
}

export function allowedUsers(env) {
  const configured = env.FIREBASE_ALLOWED_UIDS;
  const allowed = typeof configured === 'string' ? JSON.parse(configured) : configured;
  requireOk(Array.isArray(allowed));
  requireOk(allowed.every(id => typeof id === 'string' && id.trim() === id && id.length && id.length <= 128 && !/[\x00-\x1f\x7f]/.test(id)));
  return [...new Set(allowed)];
}

async function authenticate(request, env) {
  const project = binding(env.FIREBASE_PROJECT_ID);
  const allowed = allowedUsers(env);
  requireOk(allowed.length > 0, 403);
  const auth = request.headers.get('Authorization') || '';
  const match = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/i.exec(auth);
  requireOk(match && auth.length < 16384, 401);
  let header, claims, signature;
  try {
    header = JSON.parse(decoder.decode(decode(match[1])));
    claims = JSON.parse(decoder.decode(decode(match[2])));
    signature = decode(match[3]);
  } catch {
    throw new Failure(401);
  }
  requireOk(header?.alg === 'RS256' && typeof header.kid === 'string' && header.kid && !header.crit, 401);
  const now = Math.floor(Date.now() / 1000);
  requireOk(claims?.aud === project && claims.iss === 'https://securetoken.google.com/' + project &&
    Number.isSafeInteger(claims.iat) && claims.iat > 0 && claims.iat <= now &&
    Number.isSafeInteger(claims.exp) && claims.exp > now && claims.exp - claims.iat <= 3600 &&
    typeof claims.sub === 'string' && claims.sub.trim() && claims.sub.length <= 128 &&
    (claims.auth_time === undefined || (Number.isSafeInteger(claims.auth_time) &&
      claims.auth_time > 0 && claims.auth_time <= claims.iat)), 401);

  // Coalesce rotations and bound refreshes induced by unknown key IDs.
  if (Date.now() >= expires || (!keys.has(header.kid) && Date.now() - refreshed >= 30000)) {
    pending ??= refreshKeys().finally(() => { pending = undefined; });
    await pending;
  }
  const key = keys.get(header.kid);
  requireOk(key && await crypto.subtle.verify(algorithm, key, signature,
    encoder.encode(match[1] + '.' + match[2])), 401);
  requireOk(allowed.includes(claims.sub), 403);
  return claims.sub;
}

// Native requests carry no Origin. No browser origin receives cross-site access.
export async function protectedFetch(request, env, methods, handle) {
  const headers = new Headers({'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'});
  try {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    requireOk(url.protocol === 'https:' && (!origin || origin === url.origin), 403);
    if (request.method === 'OPTIONS') {
      headers.set('Allow', methods.join(', ') + ', OPTIONS');
      return new Response(null, {status: 204, headers});
    }
    const uid = await authenticate(request, env);
    requireOk(methods.includes(request.method), 405);
    return await handle(url, headers, uid);
  } catch (error) {
    const status = error instanceof Failure ? error.status : 503;
    if (error instanceof Failure) {
      if (error.upstream) headers.set('X-Onyx-Upstream', error.upstream);
      if (error.retryAfter) headers.set('Retry-After', String(error.retryAfter));
    }
    const message = {400: 'Invalid request', 401: 'Sign in required', 403: 'Access denied',
      404: 'Not found', 405: 'Method not allowed', 416: 'Invalid range', 429: 'Rate limited'}[status];
    return Response.json({error: message || 'Service unavailable'}, {status, headers});
  }
}
