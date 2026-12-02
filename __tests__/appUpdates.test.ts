import {changelogSections, compareVersions, parseUpdatePayload, releaseHighlights} from '../src/updates/release';

const payload = {currentVersion: '1.0', latestVersion: 'v1.10', updateAvailable: true,
  releaseNotes: '## Highlights\n- **Improved seeking**\n- Playback fixes',
  apkSizeBytes: 151000000, apkUrl: 'https://github.com/nandhu00090/Gdstream/releases/download/v1.10/GDStream.apk'};

test.each([
  ['1.0', '1.5', -1], ['1.5', 'v1.10', -1], ['1.10', '2.0', -1],
  ['v2.0', '1.10', 1], ['v1.0', '1.0', 0], ['1.5.0', '1.5', 0], ['1.5.1', '1.5', 1],
])('compares %s and %s numerically', (a, b, expected) => {
  expect(compareVersions(String(a), String(b))).toBe(expected);
});

it('parses the native release response and formats GitHub notes', () => {
  expect(parseUpdatePayload(payload)).toEqual({...payload, latestVersion: '1.10'});
  expect(releaseHighlights(payload.releaseNotes)).toEqual(['Highlights', 'Improved seeking', 'Playback fixes']);
  expect(parseUpdatePayload({...payload, latestVersion: '1.0', updateAvailable: false, apkSizeBytes: 0, apkUrl: ''}).updateAvailable).toBe(false);
});

it('offers the versioned Onyx APK to an installed v1.0 client', () => {
  const apkUrl = 'https://github.com/nandhu00090/Gdstream/releases/download/v1.1/Onyx-v1.1.apk';
  expect(parseUpdatePayload({...payload, latestVersion: 'v1.1', apkUrl})).toMatchObject({
    currentVersion: '1.0', latestVersion: '1.1', updateAvailable: true, apkUrl,
  });
});

test.each([
  {latestVersion: 'v1.beta'}, {updateAvailable: false}, {apkSizeBytes: -1},
  {apkUrl: 'https://github.com/other/repo/releases/download/v1.10/GDStream.apk'},
  {apkUrl: payload.apkUrl.replace('v1.10', 'v1.5')}, {apkUrl: 'file:///data/local/tmp/GDStream.apk'},
])('rejects malformed or mismatched release data %p', changes => {
  expect(() => parseUpdatePayload({...payload, ...changes})).toThrow();
});

it('groups release bullets under readable studio categories', () => {
  expect(changelogSections('### New\n- **Picture fit**\n### Fixed\n* Clearer [controls](https://onyx.example)'))
    .toEqual([{title: 'New', items: ['Picture fit']}, {title: 'Fixed', items: ['Clearer controls']}]);
});
