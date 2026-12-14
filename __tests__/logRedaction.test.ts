import {redactLog} from '../src/utils/debugMode';

test('redacts mixed-case headers including whole cookie lists and standalone tokens', () => {
  const result = redactLog([
    'authorization: Basic auth-secret', 'Cookie: first=cookie-secret; second=second-secret',
    'SET-cookie: sid=set-secret; Path=/', 'X-Onyx-Key: key-secret', 'Bearer bearer-secret',
    'token eyJheader.payload.jwt-secret HTTP 403',
  ].join('\r\n'));
  expect(result).not.toContain('-secret');
  expect(result).toContain('HTTP 403');
  expect(result.match(/\[redacted\]/g)).toHaveLength(6);
});

test.each(['token', 'auth', 'key', 'sig', 'Signature', 'expires', 'access_token', 'id_token', 'refresh_token'])(
  'keeps useful URL context when removing credentials and %s', field => {
    const url = 'https://user:pass@host/movie?part=7&' + field + '=secret%20value&part=9';
    const safe = 'https://[redacted]@host/movie?part=7&' + field + '=[redacted]&part=9';
    expect(redactLog(url)).toBe(safe);
    expect(redactLog(safe)).toBe(safe);
  });

test('redacts JSON credentials including escaped quotes and nested diagnostic JSON', () => {
  const raw = JSON.stringify({idToken: 'id-secret', refreshToken: 'refresh-secret', password: 'a "word, pass-secret',
    apiKey: 'api-secret', code: 401});
  const safe = redactLog(raw);
  expect(safe).not.toContain('-secret');
  expect(safe).toContain('"code":401');
  expect(redactLog(JSON.stringify({detail: raw}))).not.toContain('-secret');
});

test('pretty printed credentials are masked when the value is on the next line', () => {
  expect(redactLog('{"password":\n  "multiline-secret"}')).not.toContain('multiline-secret');
  expect(redactLog('{"X-Onyx-Key":\n  "header-secret"}')).not.toContain('header-secret');
});

test('redacts loopback grants from player diagnostics without losing the filename', () => {
  const token = 'onyx_' + 'ab'.repeat(16);
  const path = 'http://127.0.0.1:9090/hls/id/' + token + '/dvd.m3u8?muxed=1';
  expect(redactLog(path)).toBe('http://127.0.0.1:9090/hls/id/[redacted]/dvd.m3u8?muxed=1');
});

test.each(['X-GD-Shield: sample', 'x-gD-sHiElD=sample', '{"x-gd-shield":"sample"}',
  JSON.stringify(JSON.stringify({'X-GD-Shield': 'sample'}))])('redacts library shield form %#', input => {
  expect(redactLog(input)).not.toContain('sample');
  expect(redactLog(input)).toContain('[redacted]');
});
