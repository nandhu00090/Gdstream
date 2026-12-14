#!/usr/bin/env node
import {spawnSync} from 'node:child_process';
import {createHash, randomUUID, sign} from 'node:crypto';
import {chmodSync, closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync,
  openSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {fileURLToPath} from 'node:url';

const directory = '/root/.config/onyx-admin';
const accountPath = join(directory, 'firebase-sa.json');
const statePath = join(directory, 'allowed-uids.json');
const root = fileURLToPath(new URL('../', import.meta.url));
const tokenUrl = 'https://oauth2.googleapis.com/token';
const workers = ['movies-and-series', 'onyx-tmdb-proxy'];
const help = `Manage Onyx Firebase users and Cloudflare access

  onyx-user add <email>              Prompt for password and optional display name
  onyx-user remove <email-or-uid>    Disable the account and revoke access
  onyx-user remove <email-or-uid> --delete
                                     Permanently delete the account and revoke access
  onyx-user list                     Look up allowed accounts in Firebase
  onyx-user sync                     Retry both Worker allowlist updates

Private configuration lives in /root/.config/onyx-admin/.
Sign in to Wrangler before running add, remove or sync.`;

class AdminError extends Error {}
function check(condition, message) {
  if (!condition) throw new AdminError(message);
}

function privateJson(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    check(info.isFile() && info.uid === process.getuid() && (info.mode & 0o777) === 0o600,
      'Expected a private file with mode 0600 at ' + path);
    return JSON.parse(readFileSync(fd, 'utf8'));
  } catch (error) {
    if (error instanceof AdminError) throw error;
    throw new AdminError('Missing or invalid JSON at ' + path);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function allowlist(ids, add, remove) {
  check(Array.isArray(ids), 'Expected an array in allowed-uids.json.');
  const values = new Set(ids);
  if (add !== undefined) values.add(add);
  for (const id of values) {
    check(typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id &&
      !/[\x00-\x1f\x7f]/.test(id), 'Invalid Firebase UID.');
  }
  values.delete(remove);
  return [...values];
}

function save(ids, target = statePath) {
  const tmp = join(dirname(target), '.pending-' + randomUUID());
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(ids, null, 2) + '\n');
    fsyncSync(fd);
    renameSync(tmp, target);
  } finally {
    closeSync(fd);
    rmSync(tmp, {force: true});
  }
}

export function assertion(account, now = Math.floor(Date.now() / 1000)) {
  const encode = item => Buffer.from(JSON.stringify(item)).toString('base64url');
  const head = encode({alg: 'RS256', typ: 'JWT'});
  const claims = encode({iss: account.client_email, aud: tokenUrl,
    scope: 'https://www.googleapis.com/auth/identitytoolkit', iat: now, exp: now + 3600});
  const input = head + '.' + claims;
  return input + '.' + sign('RSA-SHA256', Buffer.from(input), account.private_key).toString('base64url');
}

async function post(url, body, headers, transport) {
  let response, data;
  try {
    response = await transport(url, {method: 'POST', body, headers,
      signal: AbortSignal.timeout(30000), redirect: 'error'});
    data = await response.json();
  } catch {
    throw new AdminError('Google request failed. Check connectivity and account status before retrying.');
  }
  // Remote errors can include credentials or account data. Report only known categories.
  if (!response.ok) {
    const code = data?.error?.message?.split(' ')[0];
    if (code === 'EMAIL_EXISTS') throw new AdminError('That email already exists. No allowlist changes made.');
    if (code === 'INVALID_EMAIL') throw new AdminError('Firebase rejected the email address.');
    if (code === 'WEAK_PASSWORD') throw new AdminError('Password does not meet the Firebase policy.');
    if (code === 'USER_NOT_FOUND') throw new AdminError('Firebase account not found.');
    throw new AdminError('Google rejected the request (HTTP ' + response.status + '). Check service account access.');
  }
  return data;
}

export async function firebase(account, transport = fetch) {
  check(account?.type === 'service_account' && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(account.project_id) &&
    account.client_email && account.private_key, 'Invalid Firebase service account.');
  const grant = new URLSearchParams({grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: assertion(account)});
  const token = await post(tokenUrl, grant, {}, transport);
  check(token?.access_token, 'Google did not issue an access token.');
  const url = 'https://identitytoolkit.googleapis.com/v1/projects/' + account.project_id + '/accounts';
  return (action, payload) => post(url + action, JSON.stringify(payload),
    {'Content-Type': 'application/json', Authorization: 'Bearer ' + token.access_token}, transport);
}

function wranglerEnvironment() {
  const env = {CI: 'true', WRANGLER_WRITE_LOGS: 'false', WRANGLER_LOG_SANITIZE: 'true',
    WRANGLER_SEND_METRICS: 'false', npm_config_logs_max: '0', npm_config_offline: 'true'};
  for (const name of ['PATH', 'HOME', 'XDG_CONFIG_HOME', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_API_KEY', 'CLOUDFLARE_EMAIL', 'WRANGLER_HOME']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env;
}

// One digest binds acknowledgements to the exact list. A changed list or a
// deliberate sync after a completed run always updates both destinations.
export function syncWorkers(ids, run = spawnSync, dir = directory) {
  const input = JSON.stringify(allowlist(ids));
  const revision = createHash('sha256').update(input).digest('hex');
  const path = join(dir, 'worker-sync.json');
  const prior = lstatSync(path, {throwIfNoEntry: false}) ? privateJson(path) : null;
  const resume = prior?.revision === revision && workers.some(w => prior.status?.[w] !== 'updated');
  const status = Object.fromEntries(workers.map(w =>
    [w, resume && prior.status?.[w] === 'updated' ? 'updated' : 'pending']));
  const record = () => save({revision, status}, path);
  record();
  const failed = [];
  for (const worker of workers) {
    if (status[worker] === 'updated') continue;
    const cwd = join(root, 'workers', worker);
    try {
      const config = readFileSync(join(cwd, 'wrangler.toml'), 'utf8');
      if (!config.split(/\r?\n/).some(line => line.trim() === 'name = "' + worker + '"')) {
        throw new AdminError('Worker config mismatch.');
      }
      const result = run('npx', ['wrangler@4.173.1', 'secret', 'put', 'FIREBASE_ALLOWED_UIDS'], {
        cwd, input, stdio: ['pipe', 'ignore', 'ignore'], timeout: 120000,
        env: wranglerEnvironment(),
      });
      status[worker] = result.status === 0 && !result.error ? 'updated' : 'failed';
    } catch {
      status[worker] = 'failed';
    }
    record();
    if (status[worker] === 'failed') failed.push(worker);
  }
  check(!failed.length, 'Allowlist sync failed for ' + failed.join(', ') +
    '. Check Wrangler login and run "onyx-user sync" to retry the saved list.');
}

async function prompt() {
  check(process.stdin.isTTY && process.stderr.isTTY, 'Run add in an interactive terminal.');
  let hidden = true;
  const output = new Writable({write(chunk, encoding, done) {
    if (!hidden) process.stderr.write(chunk);
    done();
  }});
  const rl = createInterface({input: process.stdin, output, terminal: true, historySize: 0});
  const cancel = new AbortController();
  rl.on('SIGINT', () => cancel.abort());
  rl.on('close', () => cancel.abort());
  try {
    process.stderr.write('Password (hidden, 6+ characters) > ');
    const password = await rl.question('', {signal: cancel.signal});
    process.stderr.write('\n');
    check(password.length >= 6, 'Password must contain at least 6 characters.');
    hidden = false;
    const displayName = (await rl.question('Display name (optional) > ', {signal: cancel.signal})).trim();
    return displayName ? {password, displayName} : {password};
  } finally {
    rl.close();
  }
}

export async function manage(args, ids, {api, ask = prompt, persist = save, sync = syncWorkers, print = console.log}) {
  const [command, identifier, flag] = args;
  if (command === 'list') {
    for (let i = 0; i < ids.length; i += 100) {
      const localId = ids.slice(i, i + 100);
      const result = await api(':lookup', {localId});
      const users = new Map((result.users ?? []).map(user => [user.localId, user]));
      for (const uid of localId) {
        const user = users.get(uid);
        print([uid, user?.email || '-', !user ? 'not found' : user.disabled ? 'disabled' : 'enabled'].join('\t'));
      }
    }
    print('Allowed UIDs: ' + ids.length);
    return;
  }

  let next = ids;
  if (command === 'add') {
    const details = await ask();
    const user = await api('', {email: identifier, ...details, returnSecureToken: false});
    check(user?.localId, 'Firebase returned no UID. Check the account before retrying.');
    next = allowlist(ids, user.localId);
    print('Created ' + identifier + ' (' + user.localId + ')');
  } else if (command === 'remove') {
    const byEmail = identifier.includes('@');
    const result = await api(':lookup', byEmail ? {email: [identifier]} : {localId: [identifier]});
    const user = result.users?.[0];
    check(result.users?.length === 1 && user.localId && (byEmail ?
      user.email?.toLowerCase() === identifier.toLowerCase() : user.localId === identifier),
      'No matching Firebase account. No changes made.');
    next = allowlist(ids, undefined, user.localId);
    const localId = user.localId;
    if (flag === '--delete') await api(':delete', {localId});
    else await api(':update', {localId, disableUser: true});
    print((flag ? 'Deleted ' : 'Disabled ') + (user.email || '-') + ' (' + localId + ')');
  }
  if (command !== 'sync') {
    try { persist(next); }
    catch { throw new AdminError('Firebase changed but local save failed. Repair allowed-uids.json before syncing.'); }
  }
  print('Allowed UIDs: ' + next.length);
  sync(next);
  print('Updated both Workers (' + workers.join(', ') + ').');
}

// Linux holds the advisory lock on this open file description. The kernel
// releases it even after SIGKILL. Never recursively remove another owner's lock.
export function lockAdmin(dir) {
  const fd = openSync(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const result = spawnSync('/usr/bin/flock', ['-n', '3'], {
      stdio: ['ignore', 'ignore', 'ignore', fd], env: {},
    });
    check(result.status === 0, 'Cannot lock admin state. Check for another running onyx-user command.');
    const legacy = join(dir, '.busy');
    const old = lstatSync(legacy, {throwIfNoEntry: false});
    if (old) {
      // The previous CLI made an empty directory without recording a PID.
      check(old.isDirectory() && old.uid === process.getuid() && Date.now() - old.mtimeMs > 3600000,
        'Recent or invalid legacy admin lock. Check for an active command.');
      rmdirSync(legacy); // Only recover an empty abandoned directory.
    }
    return () => closeSync(fd);
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

async function main(args) {
  if (!args.length || ['help', '--help', '-h'].includes(args[0])) return console.log(help);
  const [cmd, id, flag] = args;
  check((['list', 'sync'].includes(cmd) && args.length === 1) ||
    (cmd === 'add' && args.length === 2 && /^[^\s@]+@[^\s@]+$/.test(id)) ||
    (cmd === 'remove' && id && !id.startsWith('-') && (args.length === 2 ||
      (args.length === 3 && flag === '--delete'))), 'Invalid command. Run onyx-user --help.');
  process.umask(0o077);
  const dir = lstatSync(directory);
  check(dir.isDirectory() && dir.uid === process.getuid(), 'Expected a private admin directory.');
  chmodSync(directory, 0o700);
  const unlock = lockAdmin(directory);
  try {
    const ids = allowlist(privateJson(statePath));
    const api = cmd === 'sync' ? undefined : await firebase(privateJson(accountPath));
    await manage(args, ids, {api});
  } finally {
    unlock();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof AdminError ? error.message : 'Command failed or cancelled. Check private admin configuration.');
    process.exitCode = 1;
  });
}
