const {readFileSync} = require('fs');

const native = (name) => readFileSync('android/app/src/main/java/com/gdstream/' + name + '.kt', 'utf8');
it('routes notifications only through immutable private components and sanitizes all artwork requests', () => {
  const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
  for (const name of ['NotificationEntryActivity', 'DownloadActionReceiver', 'PlaybackActionReceiver', 'UpdateInstallReceiver', 'ArchiveStreamService']) {
    expect(manifest).toMatch(new RegExp('android:name="\\.' + name + '"[^>]*android:exported="false"'));
  }
  const central = native('OnyxNotifications');
  expect(central).toContain('PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE');
  expect(central).toContain('TmdbAccess(BuildConfig.TMDB_PROXY_HOST)');
  expect(central).toContain('followRedirects(false)');
  expect(central).toContain('BigPictureStyle');
  for (const name of ['OnyxNotifications', 'UpdateCheckWorker', 'ArchiveStreamService', 'DownloadForegroundService', 'PlaybackNotificationModule']) {
    const source = native(name);
    expect(source).not.toMatch(/FLAG_MUTABLE|Bearer |WorkerAccess\.bearer|\.workers\.dev|Log\.|DebugLogger\.log\(.*(?:title|url|poster)/i);
    const calls = source.split('PendingIntent.get').slice(1);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call.split('\n').slice(0, 2).join(' ')).toMatch(/FLAGS|FLAG_IMMUTABLE/);
  }
  expect(native('DownloadEngineModule')).toContain('now - lastNotice < 1000L');
  expect(native('UpdateDownloadWorker')).toMatch(/UpdateRepo\.verify[\s\S]*UpdateNotifications\.offer\(ctx, release, downloaded = true\)/);
});
