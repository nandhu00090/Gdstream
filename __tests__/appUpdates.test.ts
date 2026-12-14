import {changelogSections, compareVersions, parseUpdatePayload, releaseHighlights} from '../src/updates/release';

const payload = {currentVersion: '1.0', latestVersion: 'v1.10', updateAvailable: true,
  releaseNotes: '## Highlights\n- **Improved seeking**\n- Playback fixes',
  apkSizeBytes: 151000000, apkUrl: 'https://github.com/nandhu00090/onyx-releases/releases/download/v1.10/GDStream.apk'};

test.each([
  ['1.0', '1.5', -1], ['1.5', 'v1.10', -1], ['1.10', '2.0', -1],
  ['v2.0', '1.10', 1], ['v1.0', '1.0', 0], ['1.5.0', '1.5', 0], ['1.5.1', '1.5', 1],
])('compares %s and %s numerically', (a, b, expected) => {
  expect(compareVersions(String(a), String(b))).toBe(expected);
});

it('offers the 2.0.0 APK as an upgrade from 1.9.109', () => {
  const apkUrl = 'https://github.com/nandhu00090/onyx-releases/releases/download/v2.0.0/Onyx-v2.0.0.apk';
  expect(compareVersions('1.9.109', 'v2.0.0')).toBe(-1);
  expect(parseUpdatePayload({...payload, currentVersion: '1.9.109', latestVersion: 'v2.0.0', apkUrl}))
    .toMatchObject({latestVersion: '2.0.0', updateAvailable: true, apkUrl});
});

it('parses the native release response and formats GitHub notes', () => {
  expect(parseUpdatePayload(payload)).toEqual({...payload, latestVersion: '1.10'});
  expect(releaseHighlights(payload.releaseNotes)).toEqual(['Highlights', 'Improved seeking', 'Playback fixes']);
  expect(parseUpdatePayload({...payload, latestVersion: '1.0', updateAvailable: false, apkSizeBytes: 0, apkUrl: ''}).updateAvailable).toBe(false);
});

it('offers a signed-channel APK to a client already on the public channel', () => {
  const apkUrl = 'https://github.com/nandhu00090/onyx-releases/releases/download/v1.9.6/Onyx-v1.9.6.apk';
  expect(parseUpdatePayload({...payload, currentVersion: '1.9.5', latestVersion: 'v1.9.6', apkUrl})).toMatchObject({
    currentVersion: '1.9.5', latestVersion: '1.9.6', updateAvailable: true, apkUrl,
  });
});

test.each([
  {latestVersion: 'v1.beta'}, {updateAvailable: false}, {apkSizeBytes: -1},
  {apkUrl: payload.apkUrl.replace('onyx-releases', 'Gdstream')},
  {apkUrl: 'https://github.com/other/repo/releases/download/v1.10/GDStream.apk'},
  {apkUrl: payload.apkUrl.replace('v1.10', 'v1.5')}, {apkUrl: 'file:///data/local/tmp/GDStream.apk'},
])('rejects malformed or mismatched release data %p', changes => {
  expect(() => parseUpdatePayload({...payload, ...changes})).toThrow();
});

it('groups release bullets under readable studio categories', () => {
  expect(changelogSections('### New\n- **Picture fit**\n### Fixed\n* Clearer [controls](https://onyx.example)'))
    .toEqual([{title: 'New', items: ['Picture fit']}, {title: 'Fixed', items: ['Clearer controls']}]);
});

it('normalizes numbered and pasted changelog bullets without duplicating their markers', () => {
  expect(changelogSections('## Changes\n• **Cleaner controls**\n2. Updated MediaInfo sheet\n+ [Notes](https://example.com)'))
    .toEqual([{title: 'Changes', items: ['Cleaner controls', 'Updated MediaInfo sheet', 'Notes']}]);
});
