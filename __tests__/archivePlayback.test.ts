import { resolveArchiveMember, isIsoArchiveUrl, withArchiveTimeout, playbackDuration, archiveSourceUrl, isoMovieDetails,
  getPlayableUrl, FILE_NOT_FOUND_MESSAGE, playbackErrorMessage, discInspectionErrorMessage } from '../archivePlayback';

test('encodes library names and listed paths once while retaining signed query bytes', () => {
  const base = 'https://library';
  expect(getPlayableUrl(base, '/0:/My Films/', 'A%20B #1? 50%.mkv')).toBe(
    'https://library/0:/My%20Films/A%20B%20%231%3F%2050%25.mkv');
  expect(getPlayableUrl(base, '/', 'Film #2?.mp4', '/0:/Film #2?.mp4?sig=x+y')).toBe(
    'https://library/0:/Film%20%232%3F.mp4?sig=x+y');
  for (const link of ['/0:/Tamil சினிமா/A%2FB 1.mp4', 'https://library/0:/Tamil சினிமா/A%2FB 1.mp4']) {
    expect(getPlayableUrl(base, '/', '', link + '?sig=a%2Fb+c#name=1')).toBe(
      base + '/0:/Tamil%20' + encodeURIComponent('சினிமா') + '/A%2FB%201.mp4?sig=a%2Fb+c#name=1');
  }
});

test('shows Refresh Library for terminal native and player HTTP 404 errors', () => {
  expect(playbackErrorMessage({ error: { errorCode: '22004', errorStackTrace: 'Caused by: InvalidResponseCodeException: Response code: 404' } }, 'failed')).toBe(FILE_NOT_FOUND_MESSAGE);
  expect(playbackErrorMessage(new Error('ISO upstream bytes=0-1 HTTP 404 attempt=4'), 'failed')).toBe(FILE_NOT_FOUND_MESSAGE);
  expect(playbackErrorMessage({ error: { errorStackTrace: 'Load failed at Player.java:404' } }, 'failed')).toBe('failed');
});

test.each([
  'Blu-ray seek failed: could not reopen byte 10848465552\nCaused by: InvalidResponseCodeException: Response code: 502',
  'Blu-ray seek failed: no nearby CLPI access point for requestedUs=2603919000 pointUs=4080355',
])('shows a retry action for an exhausted ISO resume: %s', errorStackTrace => {
  expect(playbackErrorMessage({ error: { errorStackTrace } }, 'Playback failed')).toBe(
    'Unable to resume this disc at the requested position. Reopen the title to retry.');
});

test('disc inspection offers recovery without exposing native diagnostics', () => {
  expect(discInspectionErrorMessage(new Error('ISO9660: HTTP=429 bytes=0-1'))).toMatch(/reach the stream server/);
  expect(discInspectionErrorMessage(new Error('Unknown parser: https://example.net/private/file?sig=xyz'))).toBe(
    'Could not inspect this disc. Tap Retry to try again.');
  expect(discInspectionErrorMessage(new Error('No playable video streams found'))).toMatch(/No playable title/);
  expect(discInspectionErrorMessage(new Error('HTTP 404 url=https://example.net/private/file'))).toBe(FILE_NOT_FOUND_MESSAGE);
});

test('selected feature duration overrides disclaimer probes and stale cached runtime', () => {
  const feature = { archiveFormat: 'ISO', durationSec: 9995 };
  expect(playbackDuration(feature, 14, 14)).toBe(9995);
  expect(playbackDuration(feature, -14)).toBe(9995);
  expect(playbackDuration(feature, NaN)).toBe(9995);
  expect(playbackDuration({ archiveFormat: 'ZIP' }, 3600, 14)).toBe(3600);
  expect(playbackDuration(undefined, -14)).toBe(0);
});

describe('ISO archive opening', () => {
  afterEach(() => jest.useRealTimers());

  test('recognizes direct URLs and named download.aspx links without treating ZIP/RAR as ISO', () => {
    expect(isIsoArchiveUrl('https://example/disc.ISO?token=abc')).toBe(true);
    expect(isIsoArchiveUrl('https://example/download.aspx?id=123#name=Aadhavan%20(2009).iso')).toBe(true);
    expect(isIsoArchiveUrl('https://example/disc.zip#name=disc.zip')).toBe(false);
    expect(isIsoArchiveUrl('https://example/disc.rar')).toBe(false);
  });

  test('reports a stalled native scan and ignores its late result', async () => {
    jest.useFakeTimers();
    let resolve!: (value: string) => void;
    const request = withArchiveTimeout(new Promise<string>(r => { resolve = r; }), 100);
    const failure = expect(request).rejects.toThrow('timed out');
    jest.advanceTimersByTime(100);
    await failure;
    resolve('late index');
    await expect(request).rejects.toThrow('timed out');
    expect(jest.getTimerCount()).toBe(0);
  });

  test('cleans up timeout on success and preserves native failures', async () => {
    jest.useFakeTimers();
    await expect(withArchiveTimeout(Promise.resolve('[]'))).resolves.toBe('[]');
    await expect(withArchiveTimeout(Promise.reject(new Error('Bad FSD')))).rejects.toThrow('Bad FSD');
    expect(jest.getTimerCount()).toBe(0);
  });
});


test('ISO reopening replaces cached signed links with a stable library source', () => {
  const expired = 'https://origin/download.aspx?expiry=1&mac=old%2Bsignature';
  const source = archiveSourceUrl('Aadhavan (2009).iso', 'https://library/', '/0:/Tamil/', expired);
  expect(source).toBe('https://library/0:/Tamil/Aadhavan%20(2009).iso');
  expect(isIsoArchiveUrl(source)).toBe(true);
  expect(archiveSourceUrl('disc.iso', 'https://library', '/0:/Tamil/', 'file:///disc.iso')).toBe('file:///disc.iso');
  expect(archiveSourceUrl('disc.iso', 'https://library', '/0:/Tamil/', 'content://disc')).toBe('content://disc');
  expect(archiveSourceUrl('disc.iso', 'https://library', 'unknown', expired)).toBe(expired);
  for (const name of ['movie.zip', 'movie.rar', '00006.m2ts']) {
    expect(archiveSourceUrl(name, 'https://library', '/0:/Tamil/', expired)).toBe(expired);
  }
});


test('single ISO opens details with homepage identity, quality and resume key', () => {
  const card = { name: 'Movie.iso', id: 'outer', size: '50000000000' };
  const entry = { name: 'Movie [Main Movie].m2ts', link: 'http://127.0.0.1:9999/zip/entry/movie.m2ts',
    id: 'entry', durationSec: 7200, mediaInfo: { resolution: '2160p', hasDV: true } };
  const movie = isoMovieDetails(card, [entry]);
  expect(movie.name).toBe(card.name);
  expect(movie.link).toBe(entry.link);
  expect(movie.archiveFormat).toBe('ISO');
  expect(movie.isZipEntry).toBe(true);
  expect(movie.mediaInfo.resolution).toBe('2160p');
  expect({ [card.name]: 1800 }[movie.name]).toBe(1800);
  expect(playbackDuration(movie, 14)).toBe(7200);
  expect(isoMovieDetails({ name: 'Series.zip' }, [entry])).toBeNull();
  expect(isoMovieDetails({ name: 'Series.rar' }, [entry, entry])).toBeNull();
  expect(isoMovieDetails(card, [])).toBeNull();
  expect(isoMovieDetails(card, [entry, entry])).toBeNull();
});

import { sameShowEpisodes } from '../archivePlayback';
test('episodes require multiple actual episodes of the same show, never archive membership', () => {
  const parse = (name: string) => ({ searchTitle: name.split(' S')[0], episodeNum: Number(name.match(/E(\d+)/)?.[1] || 0), seasonEpisode: '' });
  const files = [{ name: 'Show S01E01.mkv', isZipEntry: true }, { name: 'Show S01E02.mkv' }, { name: 'Other S01E01.mkv' }, { name: 'Movie.iso', isZipEntry: true }];
  expect(sameShowEpisodes(files[3], files, parse)).toEqual([]);
  expect(sameShowEpisodes(files[0], files, parse)).toEqual(files.slice(0, 2));
  expect(sameShowEpisodes(files[2], files, parse)).toEqual([]);
  expect(sameShowEpisodes({ name: 'Movie.m2ts', archiveFormat: 'ISO' }, files, parse)).toEqual([]);
});

test.each(['ZIP', 'RAR'])('resolves a %s row by its source, complete member path and byte extent', async archiveFormat => {
  const file = {name: 'E01.mkv', archiveFormat, archiveEntryPath: 'Season 2/E01.mkv', archiveEntryOffset: '500',
    outerSize: 4096, size: 128, outerUrl: 'https://library/pack?drive=2', link: 'http://127.0.0.1:1/zip/ze_6/E01.mkv'};
  const live = 'http://127.0.0.1:2/zip/ze_m_live/E01.mkv';
  const rows = [{...file, link: live}, {...file, archiveEntryOffset: '200'}, {...file, archiveEntryPath: 'Season 1/E01.mkv'}];
  const list = jest.fn().mockResolvedValue(JSON.stringify(rows));
  expect(await resolveArchiveMember(file, '', list)).toBe(live);
  expect(list).toHaveBeenCalledWith(file.outerUrl, 4096, file.archiveEntryPath);
  await expect(resolveArchiveMember({...file, archiveEntryOffset: undefined}, '', list)).rejects.toThrow(/identify/);
  await expect(resolveArchiveMember({...file, archiveEntryPath: 'Season 3/E01.mkv'}, '', list)).rejects.toThrow(/identify/);
});
