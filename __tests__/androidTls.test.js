const fs = require('fs');
const read = path => fs.readFileSync('android/app/src/main/' + path, 'utf8');

test('vault HTTPS and cancellable OkHttp range reads share the hostname-aware TLS context', () => {
  const vault = read('java/com/gdstream/SecurityVaultModule.kt');
  expect(vault).toContain('X509TrustManagerExtensions(defaultTm)');
  expect(vault).toContain('extensions.checkServerTrusted(chain, authType, host)');
  expect(vault).toContain('sslContext.init(null, arrayOf<TrustManager>(strictTm)');
  expect(vault).toContain('PinnedTls(sslContext.socketFactory, strictTm)');
  expect(vault.match(/sslSocketFactory = pinnedTls\.factory/g)).toHaveLength(2);
  expect(vault).toContain('sslSocketFactory(pinnedTls.factory, pinnedTls.trustManager)');
  expect(vault.match(/HttpsURLConnection\.getDefaultHostnameVerifier\(\)/g)).toHaveLength(3);
});

test('Android keeps domain-specific cleartext exceptions restricted to loopback', () => {
  expect(read('AndroidManifest.xml')).toContain('android:networkSecurityConfig="@xml/network_security_config"');
  const config = read('res/xml/network_security_config.xml');
  expect(config).toContain('<base-config cleartextTrafficPermitted="false">');
  expect([...config.matchAll(/<domain includeSubdomains="false">([^<]+)<\/domain>/g)].map(m => m[1]))
    .toEqual(['127.0.0.1', 'localhost']);
  expect(config.match(/<domain\s/g)).toHaveLength(2);
});
