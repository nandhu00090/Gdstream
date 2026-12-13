const fs = require('fs');
const read = name => fs.readFileSync('android/app/src/main/java/com/gdstream/' + name + '.kt', 'utf8');

test('Blu-ray seeks and progressive reads use the same device and title policy', () => {
  const vault = read('SecurityVaultModule');
  expect(vault).toContain('Configuration.UI_MODE_TYPE_TELEVISION');
  expect(vault).toContain('PackageManager.FEATURE_LEANBACK');
  expect(vault).toContain('IsoDiscPolicy(Runtime.getRuntime().maxMemory(), memory?.isLowRamDevice != false, television)');
  expect(vault).toMatch(/prefetchPlayback\(file, start, entry.sourceSize, owner, seek = true,\s+videoHeight = entry.discVideoHeight/);
  expect(vault).toMatch(/prefetchPlayback\(file, start, entry.sourceSize, session, seek = first,\s+videoHeight = entry.discVideoHeight/);
});

test('library ISO ranges keep per-hop authorization and hostname-aware TLS on the pooled client', () => {
  const vault = read('SecurityVaultModule').split('private val rangeConnections by lazy')[1].split('private fun openRangeConnection')[0];
  expect(vault).toContain('WorkerAccess.authorize(conn)');
  expect(vault).toContain('sslSocketFactory(pinnedTls.factory, pinnedTls.trustManager)');
  expect(vault).toContain('hostnameVerifier(HttpsURLConnection.getDefaultHostnameVerifier())');
  const upstream = read('IsoUpstream');
  expect(upstream).toContain('listOf(Protocol.HTTP_2, Protocol.HTTP_1_1)');
  expect(upstream).toContain('followRedirects(false).followSslRedirects(false)');
  expect(upstream).not.toMatch(/setRequestProperty\("Connection".*"close"/);
});
