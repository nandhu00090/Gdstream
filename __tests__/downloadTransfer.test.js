const {execFileSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const native = path.join(__dirname, '../android/app/src/main/java/com/gdstream');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'onyx-download-test-'));

beforeAll(() => {
  execFileSync('javac', ['-d', out, path.join(native, 'DownloadTransfer.java'),
    path.join(__dirname, '../testUtils/DownloadTransferCheck.java')], {timeout: 60000});
}, 65000);

afterAll(() => fs.rmSync(out, {recursive: true, force: true}));

test.each([
  ['ranges', 'four simultaneous ranges, uneven tail, independent 403 and truncated-body retries'],
  ['large', 'eight simultaneous ranges, 1 MiB blocks, uneven tails, isolated timeout recovery and four-part resume'],
  ['rateLimit', 'a wave of 429 responses halves concurrency while preserving all ranges'],
  ['pauseTail', 'pause drains a partially filled block and resumes at the exact cursor'],
  ['fallback', 'small files, unknown lengths, ignored ranges and invalid Content-Range'],
  ['cancel', 'cancel interrupts a blocked worker, closes all responses and preserves resume offsets'],
  ['legacy', 'old eight-part checkpoints resume without restarting and offline exports retain one writer'],
  ['speed', 'a rolling 2.4s speed smooths bursts and reaches zero on stalls'],
])('download %s — %s', scenario => {
  execFileSync('java', ['-ea', '-cp', out, 'com.gdstream.DownloadTransferCheck',
    scenario, path.join(out, 'movie.mkv')], {timeout: 30000});
}, 35000);

test('only the dedicated download client requests independent HTTP/1.1 sockets and larger windows', () => {
  const engine = fs.readFileSync(path.join(native, 'DownloadEngineModule.kt'), 'utf8');
  const client = engine.split('private val client = OkHttpClient.Builder()')[1].split('.build()')[0];
  expect(client).toContain('.protocols(listOf(Protocol.HTTP_1_1))');
  expect(client).toContain('maxRequestsPerHost = 16');
  expect(client).toContain('ConnectionPool(16,');
  expect(client).toContain('.socketFactory(DownloadSockets())');
  expect(engine).toContain('if (receiveBufferSize < 1024 * 1024) receiveBufferSize = 1024 * 1024');
});

test('one progress ticker updates both consumers and the last task releases the service', () => {
  const engine = fs.readFileSync(path.join(native, 'DownloadEngineModule.kt'), 'utf8');
  expect(engine).toMatch(/fun publish\(forceNotice: Boolean = false\) \{\s+syncForegroundService\(forceNotice\)\s+emitUpdate\(\)/);
  expect(engine).toContain('if (!force && now - lastNotice < 1000L) return');
  expect(engine).toContain('publish(forceNotice = true)');
  expect(engine).toContain('else if (ticker == null)');
  expect(engine).toContain('period = DownloadTransfer.TICK_MS.toLong()');
  expect(engine).toContain('}, period, period, TimeUnit.MILLISECONDS)');
  expect(engine).toContain('ticker?.cancel(false)');
  expect(engine).toContain('DownloadForegroundService.stopService(reactContext)');
  expect(engine).toContain('if (task.run !== transfer) return@finish');
  expect(engine).toContain('addNetworkInterceptor(WorkerAccess.interceptor)');
});
