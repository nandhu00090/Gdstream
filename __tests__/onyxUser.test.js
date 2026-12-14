/** @jest-environment node */
const {generateKeyPairSync, randomUUID, verify} = require('node:crypto');
const path = require('node:path');
// Use Node's ESM loader for the standalone CLI, outside Metro's transforms.
const {assertion, allowlist, firebase, manage, syncWorkers} =
  process.getBuiltinModule('module').createRequire(__filename)('../scripts/onyx-user.mjs');

const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
const account = {type: 'service_account', project_id: 'test-project', client_email: 'admin@example.org', private_key: privateKey};
const email = 'member@example.org';
const reply = (status, data) => ({ok: status === 200, status, json: async () => data});
function mocks() {
  return {ask: jest.fn(async () => ({password: randomUUID(), displayName: 'Member'})),
    api: jest.fn(), persist: jest.fn(), sync: jest.fn(), print: jest.fn()};
}

test('JWT has a valid RS256 signature and only requests Identity Toolkit for an hour', () => {
  const now = 1700000000;
  const [head, claims, sig] = assertion(account, now).split('.');
  const decode = part => JSON.parse(Buffer.from(part, 'base64url').toString());
  expect(decode(head)).toEqual({typ: 'JWT', alg: 'RS256'});
  expect(decode(claims)).toEqual({iss: account.client_email, aud: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/identitytoolkit', iat: now, exp: now + 3600});
  expect(verify('RSA-SHA256', Buffer.from(head + '.' + claims), publicKey, Buffer.from(sig, 'base64url'))).toBe(true);
});

test('create uses the project admin endpoint and saves the new UID before syncing', async () => {
  const old = randomUUID(), localId = randomUUID(), access = randomUUID();
  const transport = jest.fn().mockResolvedValueOnce(reply(200, {access_token: access}))
    .mockResolvedValueOnce(reply(200, {localId}));
  const deps = mocks();
  deps.api = await firebase(account, transport);
  await manage(['add', email], [old], deps);
  const [[endpoint, grant], [url, options]] = transport.mock.calls;
  expect(endpoint).toBe('https://oauth2.googleapis.com/token');
  expect(grant.body.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
  expect(grant.body.get('assertion').split('.')).toHaveLength(3);
  expect(url).toBe('https://identitytoolkit.googleapis.com/v1/projects/test-project/accounts');
  expect(options.method).toBe('POST');
  expect(options.redirect).toBe('error');
  expect(options.headers.Authorization === 'Bearer ' + access).toBe(true);
  const details = await deps.ask.mock.results[0].value;
  expect(JSON.parse(options.body)).toEqual({...details, email, returnSecureToken: false});
  expect(deps.persist).toHaveBeenCalledWith([old, localId]);
  expect(deps.sync).toHaveBeenCalledWith([old, localId]);
  expect(deps.persist.mock.invocationCallOrder[0]).toBeLessThan(deps.sync.mock.invocationCallOrder[0]);
  const logs = deps.print.mock.calls.flat().join(' ');
  expect(logs.includes(access) || logs.includes(details.password)).toBe(false);
});

test('duplicate emails do not write state or contact Wrangler', async () => {
  const deps = mocks();
  deps.api = await firebase(account, jest.fn().mockResolvedValueOnce(reply(200, {access_token: randomUUID()}))
    .mockResolvedValueOnce(reply(400, {error: {message: 'EMAIL_EXISTS'}})));
  await expect(manage(['add', email], [], deps)).rejects.toThrow(/already exists/);
  expect(deps.persist).not.toHaveBeenCalled();
  expect(deps.sync).not.toHaveBeenCalled();
});

test('allowlist deduplicates, removes, and rejects malformed state', () => {
  const id = randomUUID(), other = randomUUID();
  expect(allowlist([id, id], id)).toEqual([id]);
  expect(allowlist([id, other, id], undefined, id)).toEqual([other]);
  expect(() => allowlist([null])).toThrow();
  expect(() => allowlist({})).toThrow();
});

test.each([false, true])('remove looks up the right account, permanent deletion = %s', async permanent => {
  const deps = mocks();
  const localId = randomUUID(), other = randomUUID();
  deps.api.mockResolvedValueOnce({users: [{email, localId}]}).mockResolvedValueOnce({});
  const args = permanent ? ['remove', localId, '--delete'] : ['remove', email];
  await manage(args, [other, localId], deps);
  expect(deps.api.mock.calls).toEqual([
    [':lookup', permanent ? {localId: [localId]} : {email: [email]}],
    permanent ? [':delete', {localId}] : [':update', {localId, disableUser: true}],
  ]);
  expect(deps.persist).toHaveBeenCalledWith([other]);
  expect(deps.sync).toHaveBeenCalledWith([other]);
});

test('unknown users cannot modify the allowlist or other accounts', async () => {
  const deps = mocks();
  deps.api.mockResolvedValueOnce({});
  await expect(manage(['remove', email], [], deps)).rejects.toThrow(/No matching/);
  expect(deps.api).toHaveBeenCalledTimes(1);
  expect(deps.persist).not.toHaveBeenCalled();
  expect(deps.sync).not.toHaveBeenCalled();
});

test('list matches lookup results by UID, including disabled and missing accounts', async () => {
  const deps = mocks();
  const ids = Array.from({length: 101}, () => randomUUID());
  deps.api.mockResolvedValueOnce({users: [{localId: ids[1], email, disabled: true}]}).mockResolvedValueOnce({});
  await manage(['list'], ids, deps);
  expect(deps.api.mock.calls[0][1].localId).toHaveLength(100);
  expect(deps.api.mock.calls[1][1].localId).toEqual(ids.slice(100));
  expect(deps.print).toHaveBeenCalledWith(ids[1] + '\t' + email + '\tdisabled');
  expect(deps.print).toHaveBeenCalledWith(ids[0] + '\t-\tnot found');
  expect(deps.sync).not.toHaveBeenCalled();
});

test('sync uses stdin only, attempts both Workers on partial failure, and can retry without Firebase', async () => {
  const uid = randomUUID();
  const run = jest.fn().mockReturnValueOnce({status: 1}).mockReturnValue({status: 0});
  const deps = {...mocks(), sync: ids => syncWorkers(ids, run)};
  await expect(manage(['sync'], [uid], deps)).rejects.toThrow(/movies-and-series.*onyx-user sync/);
  expect(run).toHaveBeenCalledTimes(2);
  expect(run.mock.calls.map(([, , opts]) => path.basename(opts.cwd))).toEqual(['movies-and-series', 'onyx-tmdb-proxy']);
  for (const [exe, args, opts] of run.mock.calls) {
    expect(exe).toBe('npx');
    expect(args).toEqual(['wrangler', 'secret', 'put', 'FIREBASE_ALLOWED_UIDS']);
    expect(JSON.parse(opts.input)).toEqual([uid]);
    expect(opts.stdio).toEqual(['pipe', 'ignore', 'ignore']);
    expect(opts.env.WRANGLER_WRITE_LOGS).toBe('false');
  }
  await manage(['sync'], [uid], deps);
  expect(run).toHaveBeenCalledTimes(4);
  expect(deps.api).not.toHaveBeenCalled();
  expect(deps.persist).not.toHaveBeenCalled();
});
