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
    // Match an embedded authorization literal, not a scoped provider variable.
    expect(source).not.toMatch(/FLAG_MUTABLE|["'`]Bearer\s|WorkerAccess\.bearer|\.workers\.dev|Log\.|DebugLogger\.log\(.*(?:title|url|poster)/i);
    expect(source).not.toMatch(/(?:putExtra|setContent(?:Text|Title)|setSubText|addAction|\.log)\([^\n]*(?:bearer|authorization|idToken|refreshToken|\.token\b)/i);
    const calls = source.split('PendingIntent.get').slice(1);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call.split('\n').slice(0, 2).join(' ')).toMatch(/FLAGS|FLAG_IMMUTABLE/);
  }
  expect(native('DownloadEngineModule')).toContain('now - lastNotice < 1000L');
  expect(native('UpdateDownloadWorker')).toMatch(/UpdateRepo\.verify[\s\S]*UpdateNotifications\.offer\(ctx, release, downloaded = true\)/);
});

it('keeps messaging private and removes only the obsolete channels at startup', () => {
  const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
  expect(manifest).toMatch(/<service android:name="\.OnyxMessagingService" android:exported="false">\s*<intent-filter>\s*<action android:name="com.google.firebase.MESSAGING_EVENT"/);
  expect(native('OnyxNotifications')).toContain('obsoleteChannels.forEach { manager.deleteNotificationChannel(it) }');
  expect(native('OnyxMessagingService')).not.toMatch(/Log\.|DebugLogger\.|putExtra\(|println\(/);
  expect(native('SecurityVaultModule')).toContain('PushSync.signedOut(reactContext)');
});
