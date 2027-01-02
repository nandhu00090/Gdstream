/** @jest-environment node */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash, X509Certificate} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {parseDocument, visit} = require('yaml');

const approved = '463f400a38b87a4cbe4750f1528808fb8c7a0cac855688caa6d8cdd3a66f9b60';
const root = path.resolve(__dirname, '..');
const workflows = path.join(root, '.github/workflows');
const read = file => fs.readFileSync(path.join(workflows, file), 'utf8');

const drafts = [
  ['trailer', 'feat/portrait-trailer', 'v2.0.18-trailer.13'],
  ['tinyasr', 'feat/tinyasr-live-captions', 'v2.0.21-tinyasr.9'],
  ['motion', 'feat/open-ui-motion', 'v2.0.19-motion.20'],
];
function lintWorkflow(source, file) {
  const doc = parseDocument(source);
  expect(doc.errors).toEqual([]);
  const workflow = doc.toJS();
  expect(workflow.permissions).toEqual({contents: 'read'});
  for (const [name, job] of Object.entries(workflow.jobs)) {
    const draft = drafts.find(([jobName]) => name === jobName);
    if (file === 'build.yml' && draft) {
      expect(job.if).toBe(`github.ref == 'refs/heads/${draft[1]}'`);
      expect(job.permissions).toEqual({contents: 'write'});
    } else if (job.permissions) expect(job.permissions).toEqual({contents: 'read'});
    for (const step of job.steps || []) {
      if (/^actions\/checkout@/i.test(step.uses)) {
        expect(step.with?.['persist-credentials']).toBe(false);
      }
    }
  }
  // Visit reusable workflow calls as well as ordinary action steps.
  visit(doc, {Pair(_, pair) {
    if (pair.key.value !== 'uses' || pair.value.value?.startsWith('./')) return;
    expect(pair.value.value).toMatch(/^[\w.-]+\/[\w./-]+@[a-f0-9]{40}$/);
    expect(pair.value.comment?.trim()).toMatch(/^v\d+\.\d+\.\d+$/);
  }});
}

test.each(fs.readdirSync(workflows).filter(file => /\.ya?ml$/.test(file)))(
  '%s pins every remote action and limits repository credentials', file => lintWorkflow(read(file), file),
);

test('floating action refs and reusable workflows fail the policy', () => {
  expect(() => lintWorkflow(read('build.yml').replace(/checkout@[a-f0-9]{40}/, 'checkout@v4'), 'build.yml')).toThrow();
  expect(() => lintWorkflow('permissions: {contents: read}\njobs:\n  call:\n    uses: org/repo/.github/workflows/x.yml@main')).toThrow();
});

test('only main publishes production APKs to the public OTA channel', () => {
  const workflow = parseDocument(read('build.yml')).toJS();
  expect(workflow.on.push.branches).toEqual(['main', 'feat/portrait-trailer', 'feat/open-ui-motion', 'feat/tinyasr-live-captions']);
  expect(workflow.on.push['paths-ignore']).toContain('workers/**');
  expect(workflow.on).toHaveProperty('workflow_dispatch');
  expect(Object.keys(workflow.jobs)).toEqual(['build', 'trailer', 'motion', 'tinyasr']);
  const {steps} = workflow.jobs.build;
  const publish = steps.find(step => step.run?.includes('gh release create'));
  expect(publish.if).toBe("github.ref == 'refs/heads/main'");
  expect(publish.env).toEqual({
    GH_REPO: 'nandhu00090/onyx-releases',
    GH_TOKEN: '${{ secrets.RELEASES_REPO_TOKEN }}',
    TAG: '${{ steps.release.outputs.tag }}',
    APK: '${{ steps.release.outputs.apk }}',
  });
  expect(steps.find(step => step.id === 'release').run).toContain('python3 scripts/android-release.py');
  expect(publish.run).toContain('--draft=false --prerelease=false');
  expect(steps.filter(step => step.env?.GH_TOKEN)).toEqual([publish]);
  const artifacts = steps.filter(step => step.uses?.startsWith('actions/upload-artifact@'));
  expect(artifacts).toHaveLength(1);
  expect(artifacts[0].if).toBe(false);
  expect(artifacts[0].with['retention-days']).toBe(1);
});

test('main and drafts build locked TinyASR before packaging and main retains caption coverage', () => {
  const {jobs} = parseDocument(read('build.yml')).toJS();
  for (const [name, job] of Object.entries(jobs)) {
    const runs = job.steps.map(step => step.run || '');
    const rust = runs.findIndex(run => run.includes('scripts/build-tinyasr.sh'));
    expect(rust).toBeGreaterThan(0);
    expect(job.steps[rust - 1].with.key).toContain('scripts/tinyasr/Cargo.lock');
    expect(runs.findIndex(run => run.includes('assembleRelease'))).toBeGreaterThan(rust);
    expect(runs.some(run => run.includes('liveCaptions.test.tsx'))).toBe(true);
    if (name === 'build' || name === 'tinyasr') {
      expect(runs.some(run => run.includes('LiveCaptionsTest') && run.includes('CaptionBufferTest'))).toBe(true);
    }
  }
});

test('the Android release version matches the package, lockfile and release notes', () => {
  const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle'), 'utf8');
  const version = gradle.match(/^\s*versionName "([^"]+)"/m)?.[1];
  expect(version).toBeTruthy();
  expect(require('../package.json').version).toBe(version);
  const lock = require('../package-lock.json');
  expect(lock.version).toBe(version);
  expect(lock.packages[''].version).toBe(version);
  const notes = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  expect(notes.match(/^## \[(.+?)\]$/m)?.[1]).toBe(version);
});

test.each(drafts)('the %s job is branch-scoped and uploads only verified APKs to drafts', (job, branch, tag) => {
  const workflow = parseDocument(read('build.yml')).toJS();
  expect(workflow.on.push.branches).toContain(branch);
  const {build} = workflow.jobs;
  const draft = workflow.jobs[job];
  expect(build.if).toBe("github.ref != 'refs/heads/feat/portrait-trailer' && github.ref != 'refs/heads/feat/open-ui-motion' && github.ref != 'refs/heads/feat/tinyasr-live-captions'");
  const publisher = build.steps.find(step => step.run?.includes('gh release create'));
  expect(publisher.if).toBe("github.ref == 'refs/heads/main'");
  expect(build.steps.find(step => step.uses?.startsWith('actions/upload-artifact@')).with['retention-days']).toBe(1);
  if (job === 'tinyasr') {
    expect(JSON.stringify(draft)).toContain('scripts/tinyasr-dialogue.patch');
  }
  expect(draft.if).toBe(`github.ref == 'refs/heads/${branch}'`);
  expect(JSON.stringify(draft)).not.toMatch(/upload-artifact|onyx-releases|RELEASES_REPO_TOKEN|--draft=false|--prerelease=false|gh release (edit|delete)/);
  const steps = draft.steps;
  const upload = steps.at(-1);
  const gate = steps.at(-2);
  expect(steps.at(-3).run).toContain('assembleRelease');
  expect(gate).toEqual(build.steps.find(step => step.id === 'verify'));
  expect(gate.run).toContain('python3 scripts/verify_release_apk.py "$APK"');
  expect(gate.env.APK).toBe(upload.env.APK);
  expect(steps.slice(0, -1).some(step => step.env?.GH_TOKEN || /gh (api|release)/.test(step.run))).toBe(false);
  expect(upload.if).toBe("success() && steps.verify.outcome == 'success'");
  expect(upload.env).toEqual({
    GH_REPO: '${{ github.repository }}', GH_TOKEN: '${{ github.token }}',
    TAG: tag, APK: '${{ steps.release.outputs.apk }}',
  });
  expect(steps.find(step => step.id === 'release').run).toContain('apk=Onyx-' + upload.env.TAG + '.apk');
  expect(upload.run).toContain('(.draft and .prerelease)');
  expect(upload.run).not.toMatch(/--repo\b|\s-R\s|--latest/);
});

test.each([
  ['missing', '', 0, ['create', 'upload']],
  ['existing draft prerelease', 'true', 0, ['upload']],
  ['published or not a prerelease', 'false', 1, []],
  ['ambiguous', 'true\ntrue', 1, []],
  ['API failure', 'error', 1, []],
])('Trailer delivery handles %s without publishing or touching other releases', (_, state, status, commands) => {
  const jobs = parseDocument(read('build.yml')).toJS().jobs;
  const step = jobs.trailer.steps.at(-1);
  expect(jobs.motion.steps.at(-1).run).toBe(step.run);
  const tag = step.env.TAG;
  const apk = 'Onyx-' + tag + '.apk';
  // No network, credentials or external binaries. Exercise the actual workflow shell.
  const mock = [
    'gh() {',
    '  if [[ "$1" == api ]]; then',
    '    [[ "$STATE" != error ]] || return 1',
    '    printf "%s" "$STATE"',
    '  else printf "%s\\n" "$*"; fi',
    '}',
  ].join('\n');
  const result = spawnSync('/bin/bash', ['-c', mock + '\n' + step.run], {encoding: 'utf8', env: {
    PATH: '', STATE: state, APK: apk, TAG: tag, GH_REPO: 'example/private', GITHUB_SHA: 'abc',
    GITHUB_STEP_SUMMARY: '/dev/null', GITHUB_SERVER_URL: 'https://github.com',
  }});
  expect(result.status).toBe(status);
  const calls = result.stdout.split('\n').filter(line => line.startsWith('release '));
  expect(calls.map(line => line.split(' ')[1])).toEqual(commands);
  if (commands.includes('create')) expect(calls[0]).toContain('release create ' + tag + ' --draft --prerelease --target abc');
  if (commands.includes('upload')) expect(calls.at(-1)).toBe('release upload ' + tag + ' ' + apk + ' --clobber');
});

test('signed APK verification blocks both release publication and artifact upload', () => {
  const steps = parseDocument(read('build.yml')).toJS().jobs.build.steps;
  const build = steps.findIndex(step => step.run?.includes('assembleRelease'));
  const gate = steps.findIndex(step => step.run?.includes('python3 scripts/verify_release_apk.py "$APK"'));
  expect(build).toBeGreaterThan(0);
  expect(gate).toBe(build + 1);
  expect(steps[gate].run).toContain('app-release.apk "$APK"');
  expect(steps[gate].run).not.toMatch(/build-tools\/\d/);
  expect(steps[gate]['continue-on-error']).toBeUndefined();
  expect(steps[gate].if).toBeUndefined();
  expect(steps.findIndex(step => step.run?.includes('gh release upload'))).toBeGreaterThan(gate);
  expect(steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'))).toBeGreaterThan(gate);
  expect(JSON.stringify(steps)).not.toMatch(/--clobber|release delete-asset/);
  expect(read('release-policy.yml')).toContain('__tests__/onyxUser.test.js');
  expect(read('release-policy.yml')).not.toContain('secrets.');
});

// Feed the production parser binary-XML dump fixtures and an actual ZIP directory.
// Derive policy XML from the repo so dropping a real exclusion also breaks the test.
function verify(data) {
  return spawnSync('python3', ['-B', '-m', 'testUtils.releaseApkFixture'], {
    cwd: root, input: JSON.stringify(data), encoding: 'utf8',
  });
}

const jobService = '<service xmlns:android="http://schemas.android.com/apk/res/android" android:exported="true" ' +
  'android:name="androidx.work.impl.background.systemjob.SystemJobService" android:permission="android.permission.BIND_JOB_SERVICE" />';

test('the release manifest, protected scheduler and shortened XML filenames pass', () => {
  const result = verify({component: jobService});
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
});

test.each([
  'V2 Signer:',
  'V1 Signer #1:',
  'Signer (minSdkVersion=28)',
  'Signer #1 (minSdkVersion=28, maxSdkVersion=32)',
  'V3.0 Signer: (minSdkVersion=28, maxSdkVersion=2147483647)',
  'V3.1 Signer: (minSdkVersion=33 (dev release=true), maxSdkVersion=35)',
  'V3.2 Hybrid Classical Signer: (minSdkVersion=36, maxSdkVersion=37)',
])('accepts verified %s output', label => {
  const result = verify({signer: [
    '  ' + label + ' certificate DN: CN=Release, O=Onyx',
    label + ' certificate SHA-256 digest: ' + approved,
  ].join('\r\n')});
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
});

test('uses the newest complete SDK, reads stderr and never trusts output on a failed exit', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'onyx-sdk-'));
  const tool = (version, name, command) => {
    const dir = path.join(home, 'build-tools', version);
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(path.join(dir, name), '#!/bin/sh\n' + command + '\n', {mode: 0o755});
  };
  const check = () => spawnSync('python3', ['-B', path.join(root, 'scripts/verify_release_apk.py'), 'fixture.apk'], {
    cwd: home, env: {...process.env, ANDROID_HOME: home}, encoding: 'utf8',
  });
  try {
    fs.writeFileSync(path.join(home, 'fixture.apk'), '');
    tool('39.0.0', 'apksigner', 'exit 99');
    tool('38.0.0', 'aapt2', 'exit 99');
    expect(check().stderr).toContain('No build-tools installation');
    for (const version of ['37.9.0', '37.10.0-rc1', '37.10.0']) {
      tool(version, 'apksigner', 'exit 99');
      tool(version, 'aapt2', 'exit 99');
    }
    const signer = 'echo "V2 Signer: certificate DN: CN=private-value" >&2';
    tool('37.10.0', 'apksigner', signer + '\necho "private-error"\nexit 7');
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('37.10.0/apksigner exit=7, signer fields: DN');
    expect(result.stderr).not.toMatch(/private-value|private-error/);

    tool('37.10.0', 'apksigner', signer + '\necho "Signer #2 certificate DN: O=Android"');
    expect(check().stderr).toContain('Debug signing');
    tool('37.10.0', 'apksigner', signer);
    expect(check().stderr).toContain('Missing signer SHA-256 digest');
    tool('37.10.0', 'apksigner', signer + '\necho "V2 Signer: certificate SHA-256 digest: ' + approved + '"');
    expect(check().stderr).toContain('File is not a zip file');
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('digest-only output requires the matching non-debug certificate subject', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'onyx-cert-'));
  const cert = new X509Certificate(require('node:tls').rootCertificates[0]);
  const check = digest => spawnSync('python3', ['-B', '-c', [
    'from scripts import verify_release_apk as gate',
    'import os',
    'gate.APPROVED_SIGNERS = {os.environ["DIGEST"].replace(":", "").lower()}',
    'gate.verify_signature("./apksigner", "fixture.apk")',
  ].join('\n')], {cwd: home, encoding: 'utf8', env: {
    ...process.env, PYTHONPATH: root, DIGEST: digest, PEM: cert.toString(),
  }});
  try {
    fs.writeFileSync(path.join(home, 'apksigner'), [
      '#!/bin/sh',
      'if [ "$2" = --print-certs ]; then',
      '  echo "Signer #1 certificate SHA-256 digest: $DIGEST"',
      'else',
      '  echo "$PEM"',
      'fi',
    ].join('\n'), {mode: 0o755});
    expect(check(cert.fingerprint256).status).toBe(0);
    expect(check('ab'.repeat(32)).stderr).toContain('Could not verify signer subject');
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test.each([
  [{attributes: {debuggable: 'true'}}, 'debuggable'],
  [{attributes: {allowBackup: 'true'}}, 'allowBackup'],
  [{attributes: {dataExtractionRules: ''}}, 'data_extraction_rules'],
  [{attributes: {fullBackupContent: 'false'}}, 'backup_rules'],
  [{removeDomain: true}, 'Incomplete backup exclusions'],
  [{attributes: {usesCleartextTraffic: 'true'}}, 'usesCleartextTraffic'],
  [{attributes: {networkSecurityConfig: ''}}, 'network_security_config'],
  [{remoteCleartext: true}, 'Remote traffic requires TLS'],
  [{signer: 'Signer #1 certificate DN: O=Android, CN=Android Debug, C=US'}, 'Debug signing'],
  [{signer: 'V2 Signer: certificate DN: CN=Release\nV2 Signer #2: certificate DN: O=Android'}, 'Debug signing'],
  [{signer: 'V3.0 Signer: (minSdkVersion=28) certificate DN: CN = "Android Debug", C=US'}, 'Debug signing'],
  [{signer: 'Signer #1 certificate SHA-256 digest: abc'}, 'Invalid signer SHA-256'],
  [{signer: 'Source Stamp Signer: certificate DN: CN=Release'}, 'No verified signer'],
  [{signer: 'DOES NOT VERIFY\nV2 Signer: certificate DN: CN=Release'}, 'signature verification failed'],
  [{signer: 'Signer #1 certificate SHA-256 digest: ' + 'ab'.repeat(32)}, 'Unapproved release signer'],
  [{signer: 'Signer #1 certificate SHA-256 digest: ' + approved + '\nSigner #2 certificate SHA-256 digest: ' + 'cd'.repeat(32)}, 'Unapproved release signer'],
  [{signer: 'Signer #1 certificate DN: CN=Release'}, 'Missing signer'],
  [{signer: ''}, 'No verified signer'],
  [{component: '<receiver><intent-filter/></receiver>'}, 'Unexpected exported'],
  [{component: jobService.replace('BIND_JOB_SERVICE', 'INTERNET')}, 'Unexpected exported'],
  ...['activity', 'activity-alias', 'service', 'receiver', 'provider'].map(tag => [{
    component: jobService.replace('<service ', '<' + tag + ' ').replace('SystemJobService', 'Other'),
  }, 'Unexpected exported']),
  ...['bundle.js.map', 'sources.MAP', '.env', 'key.jks', 'test.keystore', 'secret.p12'].map(name => [
    {entries: ['assets/' + name]}, 'Forbidden source map or credential file',
  ]),
])('rejects unsafe APK %j', (data, message) => {
  const result = verify(data);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(message);
});

test('strips unused Google Sign-In components and rejects the exported revocation service if it returns', () => {
  const service = 'com.google.android.gms.auth.api.signin.RevocationBoundService';
  const activity = 'com.google.android.gms.auth.api.signin.internal.SignInHubActivity';
  const removals = spawnSync('python3', ['-B', '-c', [
    'import json, xml.etree.ElementTree as ET',
    'app = ET.parse("android/app/src/main/AndroidManifest.xml").find("application")',
    'print(json.dumps([(c.tag, c.get("{http://schemas.android.com/apk/res/android}name")) for c in app',
    '    if c.get("{http://schemas.android.com/tools}node") == "remove"]))',
  ].join('\n')], {cwd: root, encoding: 'utf8'});
  expect(removals.status).toBe(0);
  expect(JSON.parse(removals.stdout)).toEqual(expect.arrayContaining([['service', service], ['activity', activity]]));

  const result = verify({component: '<service xmlns:android="http://schemas.android.com/apk/res/android" ' +
    'android:name="' + service + '" android:exported="true" android:visibleToInstantApps="true" ' +
    'android:permission="com.google.android.gms.auth.api.signin.permission.REVOCATION_NOTIFICATION" />'});
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Unexpected exported component or permission: ' + service);
});

test('only the permission-protected SDK receiver may accept external FCM delivery', () => {
  const receiver = '<receiver xmlns:android="http://schemas.android.com/apk/res/android" android:exported="true" ' +
    'android:name="com.google.firebase.iid.FirebaseInstanceIdReceiver" android:permission="com.google.android.c2dm.permission.SEND">' +
    '<intent-filter><action android:name="com.google.android.c2dm.intent.RECEIVE"/></intent-filter></receiver>';
  expect(verify({component: receiver}).status).toBe(0);
  for (const component of [receiver.replace('permission.SEND', 'permission.RECEIVE'),
    receiver.replace('com.google.firebase.iid.FirebaseInstanceIdReceiver', '.OnyxMessagingService')]) {
    expect(verify({component}).status).not.toBe(0);
  }
});

test.each(['PATH', 'latest', '20.0', 'installed', 'failed'])(
  'TinyASR selects the pinned NDK and resolves sdkmanager (%s)', mode => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tinyasr-'));
    const sdk = path.join(dir, 'Android SDK');
    const ndk = path.join(sdk, 'ndk/27.1.12297006');
    const bin = path.join(dir, 'bin');
    const write = (file, body) => {
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, body, {mode: 0o755});
    };
    try {
      const source = fs.readFileSync(path.join(root, 'scripts/build-tinyasr.sh'), 'utf8');
      const script = path.join(dir, 'scripts/build-tinyasr.sh');
      write(script, source);
      const cache = path.join(dir, '.onyx-build/tinyasr');
      const patch = fs.readFileSync(path.join(root, 'scripts/tinyasr-dialogue.patch'));
      write(path.join(dir, 'scripts/tinyasr-dialogue.patch'), patch);
      const hash = createHash('sha256').update(patch);
      for (const file of ['ffi.patch', 'Cargo.lock']) {
        const bytes = fs.readFileSync(path.join(root, 'scripts/tinyasr', file));
        write(path.join(dir, 'scripts/tinyasr', file), bytes);
        hash.update(bytes);
      }
      const sha = hash.digest('hex');
      write(path.join(cache, 'source/Cargo.toml'), 'cached');
      write(path.join(cache, 'revision'), source.match(/^rev=(\w+)/m)[1] + '-' + sha);
      write(path.join(cache, 'libtinyasr.a'), 'cached');
      write(path.join(cache, 'tinyasr.h'), 'void tinyasr_session_set_context(...);');
      write(path.join(dir, '.cargo/bin/rustup'), '#!/bin/bash\necho "$*"');
      const tools = path.join(dir, 'tools/toolchains/llvm/prebuilt/linux-x86_64/bin');
      write(path.join(tools, 'llvm-nm'), '#!/bin/bash\necho "0000 T tinyasr_session_reset"\necho "0000 T tinyasr_session_last_voice"\necho "0000 T tinyasr_session_push"\necho "0000 T tinyasr_session_set_context"');
      write(path.join(tools, 'aarch64-linux-android24-clang'), '#!/bin/bash\nexit 1');
      const install = [
        '#!/bin/bash', 'set -eu', 'read -r answer', '[[ "$answer" == y ]]',
        '[[ "$(command -v sdkmanager)" == "$0" ]]',
        '[[ "$1" == "--sdk_root=$ANDROID_SDK_ROOT" && "$2" == "ndk;27.1.12297006" ]]',
        'echo "$0"', mode === 'failed' ? 'exit 42' : 'cp -r "$HOME/tools" "$ANDROID_NDK_HOME"',
      ].join('\n');
      fs.mkdirSync(path.dirname(ndk), {recursive: true});
      const latest = path.join(sdk, 'cmdline-tools/latest/bin/sdkmanager');
      const versioned = path.join(sdk, 'cmdline-tools/20.0/bin/sdkmanager');
      const onPath = path.join(bin, 'sdkmanager');
      write(versioned, install);
      if (mode !== '20.0') write(latest, install);
      if (mode === 'PATH') write(onPath, install);
      if (mode === 'installed') fs.symlinkSync(path.join(dir, 'tools'), ndk);
      const result = spawnSync('bash', [script], {encoding: 'utf8', timeout: 10000,
        env: {HOME: dir, ANDROID_SDK_ROOT: sdk, PATH: bin + ':/usr/bin:/bin'}});
      expect(result.status).toBe(mode === 'failed' ? 42 : 0);
      if (mode === 'failed') return;
      const output = result.stdout.trim().split('\n');
      expect(output.pop()).toContain('cargo test --locked --offline');
      expect(output.pop()).toContain('--component cargo --target aarch64-linux-android');
      expect(output).toEqual(mode === 'installed' ? [] : [mode === 'PATH' ? onPath : mode === '20.0' ? versioned : latest]);
    } finally {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  },
);
