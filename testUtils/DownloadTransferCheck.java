package com.gdstream;

import java.io.*;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

/** Run the production downloader on a real file with deterministic, offline HTTP responses. */
public final class DownloadTransferCheck {
    private static final int SIZE = 10 * 1024 * 1024 + 3;
    private static final String PROBE = "bytes=0-0";
    private static final ExecutorService pool = Executors.newCachedThreadPool();
    private static File file;

    private static class Server implements DownloadTransfer.Source {
        final byte[] data;
        final List<String> requests = new CopyOnWriteArrayList<>();
        final AtomicInteger openBodies = new AtomicInteger();
        final CountDownLatch cancelled = new CountDownLatch(1);

        Server(int size) {
            data = new byte[size];
            new Random(97).nextBytes(data);
        }

        DownloadTransfer.Reply reply(int status, long length, String range, int start, int bytes) {
            openBodies.incrementAndGet();
            return new DownloadTransfer.Reply(status, length, range, "\"same\"",
                    new ByteArrayInputStream(data, start, bytes), openBodies::decrementAndGet);
        }

        @Override public DownloadTransfer.Reply open(String range, String tag, java.util.function.BooleanSupplier stopped) throws IOException {
            requests.add(range);
            if (range == null) return reply(200, data.length, null, 0, data.length);
            String[] parts = range.substring(6).split("-");
            int start = Integer.parseInt(parts[0]), end = Integer.parseInt(parts[1]);
            return partial(start, end, end - start + 1);
        }

        DownloadTransfer.Reply partial(int start, int end, int count) {
            return reply(206, end - start + 1, "bytes " + start + "-" + end + "/" + data.length, start, count);
        }

        @Override public void cancel() { cancelled.countDown(); }

        void verify(DownloadTransfer.State state) throws Exception {
            assert openBodies.get() == 0;
            assert state.total == data.length && state.bytes.get() == data.length;
            assert Arrays.equals(data, Files.readAllBytes(file.toPath()));
        }
    }

    private static DownloadTransfer.State download(Server server) throws Exception {
        DownloadTransfer.State state = new DownloadTransfer.State();
        new DownloadTransfer(server, state).run(file, false, pool);
        server.verify(state);
        return state;
    }

    private static void ranges() throws Exception {
        int part = SIZE / 4;
        CountDownLatch concurrent = new CountDownLatch(4);
        Server server = new Server(SIZE) {
            @Override DownloadTransfer.Reply partial(int start, int end, int count) {
                if (end == 0) return super.partial(start, end, count);
                concurrent.countDown();
                try {
                    assert concurrent.await(5, TimeUnit.SECONDS) : "Not four concurrent writers";
                } catch (InterruptedException e) { throw new AssertionError(e); }
                if (start == 0) return super.partial(start, end, 300000);
                if (start == 2 * part) {
                    InputStream dropped = new FilterInputStream(new ByteArrayInputStream(data, start, count)) {
                        int reads;
                        @Override public int read(byte[] b, int off, int len) throws IOException {
                            if (reads++ > 0) throw new java.net.ProtocolException("unexpected end of stream");
                            return super.read(b, off, len);
                        }
                    };
                    return new DownloadTransfer.Reply(206, count, "bytes " + start + "-" + end + "/" + SIZE,
                            "\"same\"", dropped, dropped);
                }
                if (start == part && Collections.frequency(requests, "bytes=" + part + "-" + end) == 1)
                    return reply(403, 0, null, 0, 0);
                return super.partial(start, end, count);
            }
        };
        assert download(server).workers == 4;
        assert server.requests.size() == 8 : server.requests;
        assert server.requests.contains("bytes=" + (2 * part + DownloadTransfer.BUFFER) + "-" + (3 * part - 1));
        assert server.requests.contains("bytes=300000-" + (part - 1));
        for (int i = 0; i < 4; i++) {
            int end = i == 3 ? SIZE - 1 : part * (i + 1) - 1;
            assert Collections.frequency(server.requests, "bytes=" + (i * part) + "-" + end) == (i == 1 ? 2 : 1);
        }
    }

    private static void large() throws Exception {
        int mib = 1024 * 1024;
        assert DownloadTransfer.BUFFER == mib;
        assert DownloadTransfer.workerCount(10L * mib - 1) == 1;
        assert DownloadTransfer.workerCount(10L * mib) == 4;
        assert DownloadTransfer.workerCount(100L * mib - 1) == 4;
        assert DownloadTransfer.workerCount(100L * mib) == 8;
        assert DownloadTransfer.workerCount(50L * 1024 * mib) == 8;
        int size = 100 * mib + 7;
        int part = size / 8;
        CountDownLatch concurrent = new CountDownLatch(8);
        Server server = new Server(size) {
            @Override DownloadTransfer.Reply partial(int start, int end, int count) {
                if (end == 0) return super.partial(start, end, count);
                concurrent.countDown();
                try {
                    assert concurrent.await(5, TimeUnit.SECONDS) : "Not eight parallel requests";
                } catch (InterruptedException e) { throw new AssertionError(e); }
                if (start != 0) return super.partial(start, end, count);
                InputStream stalled = new FilterInputStream(new ByteArrayInputStream(data)) {
                    int reads;
                    @Override public int read(byte[] b, int off, int len) throws IOException {
                        if (reads++ > 0) throw new java.net.SocketTimeoutException();
                        assert len == mib;
                        return super.read(b, off, len);
                    }
                };
                return new DownloadTransfer.Reply(206, count, "bytes 0-" + end + "/" + size,
                        "\"same\"", stalled, stalled);
            }
        };
        assert download(server).workers == 8;
        assert server.requests.size() == 10 : server.requests;
        assert server.requests.contains("bytes=" + mib + "-" + (part - 1));
        for (int i = 0; i < 8; i++) {
            int end = i == 7 ? size - 1 : part * (i + 1) - 1;
            assert Collections.frequency(server.requests, "bytes=" + (i * part) + "-" + end) == 1;
        }

        // Resume four partially written ranges from the previous app version.
        server.requests.clear();
        DownloadTransfer.State previous = new DownloadTransfer.State();
        previous.total = size;
        try (RandomAccessFile target = new RandomAccessFile(file, "rw")) {
            target.setLength(0);
            target.setLength(size);
            for (int i = 0; i < 4; i++) {
                int start = i * (size / 4);
                int end = i == 3 ? size - 1 : start + size / 4 - 1;
                target.seek(start);
                target.write(server.data, start, 12345);
                previous.chunks.add(new DownloadTransfer.Chunk(i, start, start + 12345, end));
            }
        }
        new DownloadTransfer(server, previous).run(file, false, pool);
        server.verify(previous);
        assert previous.workers == 8 && server.requests.size() == 9 : server.requests;
        assert previous.resumable(size, previous.etag, file.length());
        for (int i = 0; i < 4; i++) {
            String prefix = "bytes=" + (i * (size / 4) + 12345) + "-";
            assert server.requests.stream().anyMatch(r -> r.startsWith(prefix));
        }
    }

    private static void rateLimit() throws Exception {
        CountDownLatch firstWave = new CountDownLatch(4);
        AtomicInteger attempts = new AtomicInteger();
        AtomicInteger active = new AtomicInteger();
        AtomicInteger peak = new AtomicInteger();
        CountDownLatch pair = new CountDownLatch(2);
        Server server = new Server(SIZE) {
            @Override DownloadTransfer.Reply partial(int start, int end, int count) {
                if (end == 0) return super.partial(start, end, count);
                try {
                    if (attempts.incrementAndGet() <= 4) {
                        firstWave.countDown();
                        assert firstWave.await(5, TimeUnit.SECONDS);
                        return reply(429, 0, null, 0, 0);
                    }
                    peak.accumulateAndGet(active.incrementAndGet(), Math::max);
                    pair.countDown();
                    assert pair.await(5, TimeUnit.SECONDS);
                    active.decrementAndGet();
                    return super.partial(start, end, count);
                } catch (InterruptedException e) { throw new AssertionError(e); }
            }
        };
        assert download(server).workers == 2;
        assert peak.get() == 2 && attempts.get() == 8;
    }

    private static void pauseTail() throws Exception {
        CountDownLatch buffered = new CountDownLatch(1);
        Server server = new Server(SIZE) {
            @Override DownloadTransfer.Reply partial(int start, int end, int count) {
                if (start != 0 || end == 0) return super.partial(start, end, count);
                InputStream blocked = new FilterInputStream(new ByteArrayInputStream(data)) {
                    int reads;
                    @Override public int read(byte[] b, int off, int len) throws IOException {
                        if (reads++ == 0) return super.read(b, off, 12345);
                        buffered.countDown();
                        try { assert cancelled.await(5, TimeUnit.SECONDS); }
                        catch (InterruptedException e) { throw new IOException(e); }
                        throw new InterruptedIOException("paused");
                    }
                };
                return new DownloadTransfer.Reply(206, count, "bytes 0-" + end + "/" + SIZE,
                        "\"same\"", blocked, blocked);
            }
        };
        DownloadTransfer.State state = new DownloadTransfer.State();
        DownloadTransfer run = new DownloadTransfer(server, state);
        Future<?> result = pool.submit(() -> { run.run(file, false, pool); return null; });
        assert buffered.await(5, TimeUnit.SECONDS);
        run.cancel();
        try {
            result.get(2, TimeUnit.SECONDS);
            throw new AssertionError("Paused transfer completed");
        } catch (ExecutionException expected) {
            assert state.chunks.get(0).current == 12345;
        }
        Server resumed = new Server(SIZE);
        new DownloadTransfer(resumed, state).run(file, false, pool);
        resumed.verify(state);
        assert resumed.requests.contains("bytes=12345-" + (SIZE / 4 - 1));
    }

    private static void fallback() throws Exception {
        assert download(new Server(10 * 1024 * 1024 - 1)).workers == 1;
        assert download(new Server(10 * 1024 * 1024)).workers == 4;
        for (long length : new long[]{SIZE, -1}) {
            Server full = new Server(SIZE) {
                @Override public DownloadTransfer.Reply open(String range, String tag, java.util.function.BooleanSupplier stopped) {
                    requests.add(range);
                    return reply(200, length, null, 0, data.length);
                }
            };
            assert download(full).workers == 1;
            assert full.requests.equals(Collections.singletonList(PROBE));
        }
        Server ignored = new Server(SIZE) {
            @Override DownloadTransfer.Reply partial(int start, int end, int count) {
                return end == 0 ? super.partial(start, end, count) : reply(200, SIZE, null, 0, SIZE);
            }
        };
        assert download(ignored).workers == 1;
        assert Collections.frequency(ignored.requests, null) == 1;
        Server mismatch = new Server(8192) {
            @Override DownloadTransfer.Reply partial(int start, int end, int count) {
                return end == 0 ? super.partial(start, end, count) : super.partial(1, end, count - 1);
            }
        };
        DownloadTransfer.State state = new DownloadTransfer.State();
        try {
            new DownloadTransfer(mismatch, state).run(file, false, pool);
            throw new AssertionError("Accepted an incorrect Content-Range");
        } catch (java.net.ProtocolException expected) {
            assert state.bytes.get() == 0 && mismatch.openBodies.get() == 0;
        }
    }

    private static void cancelResume() throws Exception {
        CountDownLatch retried = new CountDownLatch(1);
        Server stalled = new Server(SIZE) {
            @Override public DownloadTransfer.Reply open(String range, String tag, java.util.function.BooleanSupplier stopped) throws IOException {
                if (range.startsWith("bytes=300000-")) {
                    retried.countDown();
                    try { assert cancelled.await(5, TimeUnit.SECONDS); }
                    catch (InterruptedException e) { throw new IOException(e); }
                    throw new java.net.SocketTimeoutException();
                }
                return super.open(range, tag, stopped);
            }
            @Override DownloadTransfer.Reply partial(int start, int end, int count) {
                return super.partial(start, end, start == 0 && end > 0 ? 300000 : count);
            }
        };
        DownloadTransfer.State state = new DownloadTransfer.State();
        DownloadTransfer run = new DownloadTransfer(stalled, state);
        Future<?> result = pool.submit(() -> { run.run(file, false, pool); return null; });
        assert retried.await(5, TimeUnit.SECONDS);
        run.cancel();
        try {
            result.get(2, TimeUnit.SECONDS);
            throw new AssertionError("Cancelled transfer completed");
        } catch (ExecutionException expected) {
            assert stalled.openBodies.get() == 0 && state.chunks.get(0).current == 300000;
        }
        Server resumed = new Server(SIZE);
        new DownloadTransfer(resumed, state).run(file, false, pool);
        resumed.verify(state);
        assert resumed.requests.contains("bytes=300000-" + (SIZE / 4 - 1));
        assert !resumed.requests.contains("bytes=0-" + (SIZE / 4 - 1));
    }

    private static void legacyResume() throws Exception {
        Server server = new Server(SIZE);
        DownloadTransfer.State state = new DownloadTransfer.State();
        state.total = SIZE;
        int part = SIZE / 8;
        try (RandomAccessFile target = new RandomAccessFile(file, "rw")) {
            target.setLength(SIZE);
            for (int i = 0; i < 8; i++) {
                int start = i * part;
                int end = i == 7 ? SIZE - 1 : start + part - 1;
                int saved = i == 0 ? part : 5000;
                target.seek(start);
                target.write(server.data, start, saved);
                state.chunks.add(new DownloadTransfer.Chunk(i, start, start + saved, end));
            }
        }
        new DownloadTransfer(server, state).run(file, false, pool);
        server.verify(state);
        assert state.workers == 4 && server.requests.size() == 8;
        assert server.requests.contains("bytes=" + (part + 5000) + "-" + (2 * part - 1));
        Server offline = new Server(SIZE);
        DownloadTransfer.State exported = new DownloadTransfer.State();
        new DownloadTransfer(offline, exported).run(file, true, pool);
        offline.verify(exported);
        assert exported.workers == 1 && offline.requests.size() == 2;
    }

    private static void speed() {
        DownloadTransfer.Speed meter = new DownloadTransfer.Speed();
        assert DownloadTransfer.TICK_MS == 400;
        assert meter.sample(0, 0) == 0;
        for (int n = 1; n <= 12; n++) {
            long rate = meter.sample(n * 400L, (n / 2) * 800000L);
            if (n >= 6) assert rate == 1000000L : rate;
        }
        for (int n = 13; n <= 18; n++) meter.sample(n * 400L, 4800000);
        assert meter.sample(7600, 4800000) == 0;
        assert meter.sample(8000, 0) == 0;
    }

    public static void main(String[] args) throws Exception {
        file = new File(args[1]);
        try {
            switch (args[0]) {
                case "ranges": ranges(); break;
                case "large": large(); break;
                case "rateLimit": rateLimit(); break;
                case "pauseTail": pauseTail(); break;
                case "fallback": fallback(); break;
                case "cancel": cancelResume(); break;
                case "legacy": legacyResume(); break;
                case "speed": speed(); break;
                default: throw new AssertionError(args[0]);
            }
        } finally {
            pool.shutdownNow();
        }
    }
}
