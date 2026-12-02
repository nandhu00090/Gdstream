const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {parseEnv} = require('node:util');

test('CI config round-trips values and separates JS, vault and signing inputs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onyx-config-test-'));
  try {
    const script = path.join(dir, 'scripts/build-config.cjs');
    fs.mkdirSync(path.dirname(script));
    fs.copyFileSync(require.resolve('../scripts/build-config.cjs'), script);
    const schema = fs.readFileSync(path.join(__dirname, '../.env.example'), 'utf8');
    fs.writeFileSync(path.join(dir, '.env.example'), schema);
    const config = Object.fromEntries(Object.keys(parseEnv(schema)).map(name =>
      [name, name.endsWith('_BASE64') ? Buffer.from(name).toString('base64') : 'fixture-' + name]));
    config.WORKER_PASSWORD = 'synthetic = # $ secret';
    const run = (args, env = {}) => spawnSync(process.execPath, args, {cwd: dir, env, encoding: 'utf8'});
    const invalid = run([script, 'from-actions'], {...config, FIREBASE_API_KEY: ''});
    expect(invalid.status).not.toBe(0);
    expect(invalid.stderr).toContain('FIREBASE_API_KEY');
    expect(invalid.stderr).not.toContain(config.WORKER_PASSWORD);
    expect(fs.existsSync(path.join(dir, '.env'))).toBe(false);
    expect(run([script, 'from-actions'], config).status).toBe(0);
    expect(parseEnv(fs.readFileSync(path.join(dir, '.env'), 'utf8'))).toEqual(config);
    expect(run([script, 'android']).status).toBe(0);
    expect(run(['-e', "require('./scripts/build-config.cjs').writeFirebase()"]).status).toBe(0);
    const js = fs.readFileSync(path.join(dir, 'src/auth/firebaseConfig.js'), 'utf8');
    expect(js).toContain(config.FIREBASE_API_KEY);
    expect(js).toContain(config.FIREBASE_PROJECT_ID);
    for (const [name, value] of Object.entries(config)) {
      if (!name.startsWith('FIREBASE_')) expect(js).not.toContain(value);
    }
    expect(fs.readFileSync(path.join(dir, '.onyx-build/release.keystore'))).toEqual(Buffer.from(config.ANDROID_RELEASE_KEYSTORE_BASE64, 'base64'));
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});
