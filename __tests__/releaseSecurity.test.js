/** @jest-environment node */
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {parseDocument, visit} = require('yaml');

const root = path.resolve(__dirname, '..');
const workflows = path.join(root, '.github/workflows');
const read = file => fs.readFileSync(path.join(workflows, file), 'utf8');

function lintWorkflow(source) {
  const doc = parseDocument(source);
  expect(doc.errors).toEqual([]);
  const workflow = doc.toJS();
  expect(workflow.permissions).toEqual({contents: 'read'});
  for (const job of Object.values(workflow.jobs)) {
    if (job.permissions) expect(job.permissions).toEqual({contents: 'read'});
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
  '%s pins every remote action and limits repository credentials', file => lintWorkflow(read(file)),
);

test('floating action refs and reusable workflows fail the policy', () => {
  expect(() => lintWorkflow(read('build.yml').replace(/checkout@[a-f0-9]{40}/, 'checkout@v4'))).toThrow();
  expect(() => lintWorkflow('permissions: {contents: read}\njobs:\n  call:\n    uses: org/repo/.github/workflows/x.yml@main')).toThrow();
});

test('signed APK verification blocks both release publication and artifact upload', () => {
  const steps = parseDocument(read('build.yml')).toJS().jobs.build.steps;
  const build = steps.findIndex(step => step.run?.includes('assembleRelease'));
  const gate = steps.findIndex(step => step.run?.includes('python3 scripts/verify_release_apk.py "$APK"'));
  expect(build).toBeGreaterThan(0);
  expect(gate).toBe(build + 1);
  expect(steps[gate].run).toContain('app-release.apk "$APK"');
  expect(steps[gate]['continue-on-error']).toBeUndefined();
  expect(steps[gate].if).toBeUndefined();
  expect(steps.findIndex(step => step.run?.includes('gh release upload'))).toBeGreaterThan(gate);
  expect(steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'))).toBeGreaterThan(gate);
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
  [{attributes: {debuggable: 'true'}}, 'debuggable'],
  [{attributes: {allowBackup: 'true'}}, 'allowBackup'],
  [{attributes: {dataExtractionRules: ''}}, 'data_extraction_rules'],
  [{attributes: {fullBackupContent: 'false'}}, 'backup_rules'],
  [{removeDomain: true}, 'Incomplete backup exclusions'],
  [{attributes: {usesCleartextTraffic: 'true'}}, 'usesCleartextTraffic'],
  [{attributes: {networkSecurityConfig: ''}}, 'network_security_config'],
  [{remoteCleartext: true}, 'Remote traffic requires TLS'],
  [{signer: 'Signer #1 certificate DN: O=Android, CN=Android Debug, C=US'}, 'Debug signing'],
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
