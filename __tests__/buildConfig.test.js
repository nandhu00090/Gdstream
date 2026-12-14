/** @jest-environment node */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {parseEnv} = require('node:util');
const {parse} = require('yaml');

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
    config.WORKER_SHIELD_TOKEN = 'synthetic = # $ secret';
    for (const key of ['WORKER_USERNAME', 'WORKER_PASSWORD', 'TMDB_API_KEY']) expect(config).not.toHaveProperty(key);
    const run = (args, env = {}) => spawnSync(process.execPath, args, {cwd: dir, env, encoding: 'utf8'});
    const invalid = run([script, 'from-actions'], {...config, FIREBASE_API_KEY: ''});
    expect(invalid.status).not.toBe(0);
    expect(invalid.stderr).toContain('FIREBASE_API_KEY');
    expect(invalid.stderr).not.toContain(config.WORKER_SHIELD_TOKEN);
    expect(fs.existsSync(path.join(dir, '.env'))).toBe(false);
    expect(run([script, 'from-actions'], config).status).toBe(0);
    expect(parseEnv(fs.readFileSync(path.join(dir, '.env'), 'utf8'))).toEqual(config);
    expect(run([script, 'android']).status).toBe(0);
    expect(run(['-e', "require('./scripts/build-config.cjs').writeFirebase()"]).status).toBe(0);
    const js = fs.readFileSync(path.join(dir, 'src/auth/firebaseConfig.js'), 'utf8');
    expect(js).toContain(config.FIREBASE_API_KEY);
    expect(js).toContain(config.FIREBASE_PROJECT_ID);
    expect(js).not.toContain(config.FIREBASE_ANDROID_API_KEY);
    const sdk = JSON.parse(fs.readFileSync(path.join(dir, ".onyx-build/firebase.json"), "utf8"));
    expect(sdk.FIREBASE_ANDROID_API_KEY).toBe(config.FIREBASE_ANDROID_API_KEY);
    expect(sdk.FIREBASE_ANDROID_APP_ID).toBe(config.FIREBASE_ANDROID_APP_ID);
    for (const [name, value] of Object.entries(config)) {
      if (!name.startsWith('FIREBASE_')) expect(js).not.toContain(value);
    }
    expect(fs.readFileSync(path.join(dir, '.onyx-build/release.keystore'))).toEqual(Buffer.from(config.ANDROID_RELEASE_KEYSTORE_BASE64, 'base64'));
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('release assembly uses the Gradle cache and skips vital lint on every attempt', () => {
  const workflow = parse(fs.readFileSync(path.join(__dirname, '../.github/workflows/build.yml'), 'utf8'));
  const steps = workflow.jobs.build.steps;
  const buildIndex = steps.findIndex(step => step.run?.includes('assembleRelease'));
  const setup = steps.slice(0, buildIndex);
  expect(setup.some(step => step.uses?.startsWith('gradle/actions/setup-gradle@'))).toBe(true);
  expect(setup.find(step => step.uses?.startsWith('actions/setup-java@')).with.cache).toBeUndefined();

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onyx-assembly-test-'));
  try {
    const android = path.join(dir, 'android');
    fs.mkdirSync(android);
    // Record the workflow's arguments and make only its third attempt succeed.
    fs.writeFileSync(path.join(android, 'gradlew'), '#!/bin/sh\necho "$*" >> calls\ntest "$(wc -l < calls)" -eq 3\n');
    const result = spawnSync('bash', ['-ec', 'sleep() { :; }\n' + steps[buildIndex].run], {cwd: dir});
    expect(result.status).toBe(0);
    const calls = fs.readFileSync(path.join(android, 'calls'), 'utf8').trim().split('\n');
    const args = 'assembleRelease --build-cache -x lintVitalRelease -x lintVitalAnalyzeRelease';
    expect(calls).toEqual([args, args + ' --refresh-dependencies', args + ' --refresh-dependencies']);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('the activity and React Native modal themes both opt into dark navigation with light controls', () => {
  const main = path.join(__dirname, '../android/app/src/main');
  const xml = fs.readFileSync(path.join(main, 'res/values/styles.xml'), 'utf8');
  for (const name of ['AppTheme', 'Theme.FullScreenDialog']) {
    const theme = xml.split('<style name="' + name + '"')[1].split('</style>')[0];
    expect(theme).toContain('name="android:navigationBarColor">#05060A');
    expect(theme).toContain('name="android:windowLightNavigationBar">false');
    expect(theme).toContain('name="android:enforceNavigationBarContrast">false');
  }
  const activity = fs.readFileSync(path.join(main, 'java/com/gdstream/MainActivity.kt'), 'utf8');
  expect(activity).toContain('isAppearanceLightNavigationBars = false');
  expect(activity).toMatch(/onExtraWindowCreate\(window: Window\)\s*\{\s*window\.applyNavigationStyle\(\)/);
  expect(activity).toContain('removeExtraWindowEventListener(this)');
});
