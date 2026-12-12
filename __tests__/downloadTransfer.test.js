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
  ['fallback', 'small files, unknown lengths, ignored ranges and invalid Content-Range'],
  ['cancel', 'cancel interrupts a blocked worker, closes all responses and preserves resume offsets'],
  ['legacy', 'old eight-part checkpoints resume without restarting and offline exports retain one writer'],
  ['speed', 'a rolling 2.4s speed smooths bursts and reaches zero on stalls'],
])('download %s — %s', scenario => {
  execFileSync('java', ['-ea', '-cp', out, 'com.gdstream.DownloadTransferCheck',
    scenario, path.join(out, 'movie.mkv')], {timeout: 30000});
}, 35000);

test('one progress ticker updates both consumers and the last task releases the service', () => {
  const engine = fs.readFileSync(path.join(native, 'DownloadEngineModule.kt'), 'utf8');
  expect(engine).toMatch(/fun publish\(\) \{\s+syncForegroundService\(\)\s+emitUpdate\(\)/);
  expect(engine).toContain('else if (ticker == null)');
  expect(engine).toContain('period = DownloadTransfer.TICK_MS.toLong()');
  expect(engine).toContain('}, period, period, TimeUnit.MILLISECONDS)');
  expect(engine).toContain('ticker?.cancel(false)');
  expect(engine).toContain('DownloadForegroundService.stopService(reactContext)');
  expect(engine).toContain('if (task.run !== transfer) return@finish');
  expect(engine).toContain('addNetworkInterceptor(WorkerAccess.interceptor)');
});
