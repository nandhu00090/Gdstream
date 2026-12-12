package com.gdstream;

import java.io.Closeable;
import java.io.EOFException;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.RandomAccessFile;
import java.net.ProtocolException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.BooleanSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** One cancellable attempt. Only the byte cursors in State survive pause or process death. */
final class DownloadTransfer {
    static final int BUFFER = 1024 * 1024;

    static int workerCount(long size) {
        if (size < 10L * 1024 * 1024) return 1;
        return size < 100L * 1024 * 1024 ? 4 : 8;
    }

    static final int TICK_MS = 400;
    private static final Pattern RANGE = Pattern.compile("bytes (\\d+)-(\\d+)/(\\d+|\\*)", Pattern.CASE_INSENSITIVE);

    // OkHttp also throws ProtocolException when a fixed-length body ends early.
    // Only our own response validation failures should bypass transport retries.
    private static final class InvalidResponse extends ProtocolException {
        InvalidResponse(String message) { super(message); }
    }

    static final class Chunk {
        final int index;
        final long start, end;
        volatile long current;

        Chunk(int index, long start, long current, long end) {
            this.index = index;
            this.start = start;
            this.current = current;
            this.end = end;
        }
    }

    static final class State {
        volatile long total;
        volatile String etag;
        volatile int workers = 1;
        final AtomicLong bytes = new AtomicLong();
        final List<Chunk> chunks = new ArrayList<>();

        // On an older checkpoint, split only unwritten bytes. Keep each saved
        // prefix with its original cursor and avoid opening sockets for tiny tails.
        void expandRanges(int count) {
            while (chunks.size() < count) {
                int at = -1;
                long longest = 2L * BUFFER - 1;
                for (int i = 0; i < chunks.size(); i++) {
                    Chunk c = chunks.get(i);
                    long remaining = c.end - c.current + 1;
                    if (remaining > longest) {
                        at = i;
                        longest = remaining;
                    }
                }
                if (at < 0) break;
                Chunk c = chunks.get(at);
                long mid = c.current + longest / 2;
                chunks.set(at, new Chunk(c.index, c.start, c.current, mid - 1));
                chunks.add(at + 1, new Chunk(chunks.size(), mid, mid, c.end));
            }
        }

        // A checkpoint's layout can differ from the current concurrency limit.
        boolean resumable(long size, String tag, long fileSize) {
            if (size <= 0 || total != size || fileSize > size || chunks.isEmpty()) return false;
            if (etag != null && !etag.equals(tag)) return false;
            long next = 0;
            for (Chunk c : chunks) {
                if (c.start != next || c.end < next || c.end >= size ||
                        c.current < next || c.current > c.end + 1 ||
                        (c.current > c.start && c.current > fileSize)) return false;
                next = c.end + 1;
            }
            return next == size;
        }
    }

    interface Source {
        Reply open(String range, String ifMatch, BooleanSupplier cancelled) throws IOException;
        void cancel();
    }

    static final class Reply implements Closeable {
        final int code;
        final long length;
        final String contentRange, etag;
        final InputStream body;
        private final Closeable release;

        Reply(int code, long length, String contentRange, String tag, InputStream body, Closeable release) {
            this.code = code;
            this.length = length;
            this.contentRange = contentRange;
            this.etag = tag != null && tag.startsWith("\"") ? tag : null;
            this.body = body;
            this.release = release;
        }

        @Override public void close() throws IOException { release.close(); }

        long rangeTotal(long first, long last) throws IOException {
            Matcher m = RANGE.matcher(contentRange == null ? "" : contentRange.trim());
            if (!m.matches() || Long.parseLong(m.group(1)) != first || Long.parseLong(m.group(2)) != last ||
                    (length >= 0 && length != last - first + 1)) {
                throw new InvalidResponse("Unexpected download range");
            }
            return "*".equals(m.group(3)) ? -1 : Long.parseLong(m.group(3));
        }
    }

    private static final class RateLimited extends IOException {
        RateLimited() { super("Download HTTP 429"); }
    }

    private final Source source;
    private final State state;
    private volatile boolean stopped;

    DownloadTransfer(Source source, State state) {
        this.source = source;
        this.state = state;
    }

    synchronized void cancel() {
        stopped = true;
        notifyAll();
        source.cancel();
    }

    private void checkActive() throws InterruptedIOException {
        if (stopped || ignoredRange || Thread.currentThread().isInterrupted()) throw new InterruptedIOException("Download stopped");
    }

    private synchronized void retry(int failures, IOException error) throws IOException, InterruptedException {
        checkActive();
        if (error instanceof InvalidResponse || failures >= 5) throw error;
        wait(400L << failures);
        checkActive();
    }

    private Reply open(String range, String tag) throws IOException {
        checkActive();
        Reply r = source.open(range, tag, () -> stopped || ignoredRange);
        if (r.code == 200 || r.code == 206) return r;
        try (Reply ignored = r) {
            String message = "Download HTTP " + r.code;
            if (r.code == 429) throw new RateLimited();
            if (r.code == 401 || r.code == 403 || r.code == 408 || r.code >= 500)
                throw new IOException(message);
            throw new InvalidResponse(message);
        }
    }

    private synchronized RandomAccessFile prepare(File target, long size, String tag,
                                                   boolean ranged, boolean offline) throws IOException {
        checkActive();
        RandomAccessFile file = new RandomAccessFile(target, "rw");
        try {
            synchronized (state) {
                int count = ranged && !offline ? workerCount(size) : 1;
                boolean resume = ranged && state.resumable(size, tag, file.length());
                if (!resume) {
                    file.setLength(0);
                    if (ranged) {
                        try {
                            file.setLength(size);
                        } catch (IOException unsupported) {
                            // Some public-storage providers only grow files via positional writes.
                            if (file.length() != 0) throw unsupported;
                        }
                    }
                    state.chunks.clear();
                    for (int i = 0; i < count; i++) {
                        long start = size / count * i;
                        long end = size <= 0 ? Long.MAX_VALUE :
                                (i == count - 1 ? size : size / count * (i + 1)) - 1;
                        state.chunks.add(new Chunk(i, start, start, end));
                    }
                } else {
                    state.expandRanges(count);
                }
                state.workers = Math.min(count, state.chunks.size());
                state.total = size;
                state.etag = tag;
                long done = 0;
                for (Chunk c : state.chunks) done += c.current - c.start;
                state.bytes.set(done);
            }
            return file;
        } catch (IOException | RuntimeException e) {
            file.close();
            throw e;
        }
    }

    void run(File target, boolean offline, ExecutorService pool) throws Exception {
        long size;
        String tag;
        boolean ranged;
        for (int failure = 0; ; failure++) {
            try (Reply probe = open("bytes=0-0", null)) {
                if (probe.code == 200) {
                    if (offline) throw new InvalidResponse("Movie download requires a range");
                    // The server ignored Range and is already streaming the whole file.
                    try (RandomAccessFile file = prepare(target, probe.length, probe.etag, false, false)) {
                        writeBody(file.getChannel(), state.chunks.get(0), probe.body, new byte[BUFFER]);
                        verifyComplete(file.getChannel());
                    }
                    return;
                }
                size = probe.rangeTotal(0, 0);
                ranged = size > 0;
                tag = probe.etag;
                break;
            } catch (IOException e) {
                retry(failure, e);
            }
        }
        if (offline && !ranged) throw new InvalidResponse("Movie download range unavailable");
        try (RandomAccessFile file = prepare(target, size, tag, ranged, offline)) {
            FileChannel channel = file.getChannel();
            if (state.chunks.size() == 1) {
                copy(channel, state.chunks.get(0), ranged, offline);
            } else if (!parallel(channel, pool)) {
                // Some proxies honor the probe but ignore subsequent ranges. All
                // writers must be finished before replacing the file with a full GET.
                checkActive();
                synchronized (state) {
                    state.chunks.clear();
                    state.chunks.add(new Chunk(0, 0, 0, size - 1));
                    state.workers = 1;
                    state.bytes.set(0);
                }
                copy(channel, state.chunks.get(0), false, false);
            }
            verifyComplete(channel);
        }
    }

    private void verifyComplete(FileChannel channel) throws IOException {
        checkActive();
        long written = state.bytes.get();
        if (written <= 0 || (state.total > 0 && written != state.total) || channel.size() != written)
            throw new EOFException("Incomplete download");
        state.total = written;
    }

    private volatile boolean ignoredRange;

    private boolean parallel(FileChannel file, ExecutorService pool) throws Exception {
        AtomicInteger next = new AtomicInteger();
        List<Future<?>> writers = new ArrayList<>();
        int initialWorkers = state.workers;
        for (int i = 0; i < initialWorkers; i++) {
            writers.add(pool.submit(() -> {
                try {
                    int index;
                    while (!ignoredRange && (index = next.getAndIncrement()) < state.chunks.size()) {
                        copy(file, state.chunks.get(index), true, false);
                    }
                } catch (Exception e) {
                    if (!ignoredRange) {
                        cancel();
                        throw e;
                    }
                }
                return null;
            }));
        }
        // Do not cancel Futures: a cancelled Future can report done before its writer has stopped.
        Exception failure = null;
        for (Future<?> writer : writers) {
            try {
                writer.get();
            } catch (Exception e) {
                failure = e;
            }
        }
        if (failure != null) throw failure;
        boolean success = !ignoredRange;
        ignoredRange = false;
        return success;
    }

    // Limit new requests after a 429 without aborting healthy in-flight ranges.
    // This monitor is separate from the retry timer and never covers disk or socket I/O.
    private final Object slots = new Object();
    private int inFlight;

    private int acquireSlot() throws InterruptedException, InterruptedIOException {
        synchronized (slots) {
            while (inFlight >= state.workers) {
                checkActive();
                slots.wait();
            }
            checkActive();
            inFlight++;
            return state.workers;
        }
    }

    private void releaseSlot(int limit, boolean throttled) {
        synchronized (slots) {
            // A simultaneous burst of rejections should halve the limit just once.
            if (throttled && state.workers == limit) state.workers = Math.max(1, limit / 2);
            inFlight--;
            slots.notifyAll();
        }
    }

    private void copy(FileChannel file, Chunk c, boolean ranged, boolean offline) throws Exception {
        if (c.current > c.end) return;
        byte[] buffer = new byte[BUFFER];
        int failures = 0;
        for (;;) {
            long start = c.current;
            String range = ranged ? "bytes=" + start + "-" + c.end : null;
            int limit = acquireSlot();
            IOException failure = null;
            try (Reply r = open(range, state.etag)) {
                if (state.etag != null && r.etag != null && !state.etag.equals(r.etag))
                    throw new InvalidResponse("Download source changed");
                if (r.code == 206) {
                    if (!ranged || r.rangeTotal(start, c.end) != state.total)
                        throw new InvalidResponse("Download range changed");
                } else {
                    if (offline) throw new InvalidResponse("Movie download requires a range");
                    if (state.chunks.size() > 1) {
                        ignoredRange = true;
                        source.cancel();
                        return;
                    }
                    if (r.length >= 0 && state.total > 0 && r.length != state.total)
                        throw new InvalidResponse("Download size changed");
                    // A full response always begins at byte zero, even on resume.
                    checkActive();
                    ranged = false;
                    file.truncate(0);
                    c.current = 0;
                    state.bytes.set(0);
                }

                writeBody(file, c, r.body, buffer);
                return;
            } catch (IOException e) {
                if (ranged && c.current > start) failures = 0;
                if (c.current > c.end) return;
                failure = e;
            } finally {
                releaseSlot(limit, failure instanceof RateLimited);
            }
            retry(failures++, failure);
        }
    }

    private void writeBody(FileChannel file, Chunk c, InputStream input, byte[] buffer) throws IOException {
        ByteBuffer block = ByteBuffer.wrap(buffer);
        while (c.current <= c.end) {
            checkActive();
            int limit = c.end == Long.MAX_VALUE ? BUFFER : (int) Math.min(BUFFER, c.end - c.current + 1);
            int n = 0;
            try {
                while (n < limit) {
                    checkActive();
                    int read = input.read(buffer, n, limit - n);
                    if (read < 0) break;
                    n += read;
                }
            } finally {
                // Even if pause closes the socket mid-block, retain the bytes already
                // received. Each worker owns its cursor and never moves the channel position.
                block.clear();
                block.limit(n);
                while (block.hasRemaining()) {
                    int written = file.write(block, c.current);
                    if (written == 0) throw new IOException("Download storage stalled");
                    c.current += written;
                    state.bytes.addAndGet(written);
                }
            }
            if (n < limit) {
                if (c.end == Long.MAX_VALUE) return;
                throw new EOFException("Truncated download range");
            }
        }
    }

    /** Sample once per bridge tick, including idle time when a socket stalls. */
    static final class Speed {
        private static final long WINDOW_MS = 2400;
        private final ArrayDeque<long[]> history = new ArrayDeque<>();

        long sample(long now, long bytes) {
            if (!history.isEmpty() && bytes < history.getLast()[1]) history.clear();
            while (!history.isEmpty() && now - history.getFirst()[0] > WINDOW_MS + TICK_MS / 2)
                history.removeFirst();
            history.addLast(new long[]{now, bytes});
            long[] first = history.getFirst();
            return (bytes - first[1]) * 1000 / Math.max(1, now - first[0]);
        }
    }
}
