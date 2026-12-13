# Onyx on-demand HLS

This standalone Modal app serves one active playback session. A new valid start
replaces the previous session, including its files. Use it for one trusted
viewer at a time. There is no Android integration in this branch.

## Deploy

Use Python 3.11 or newer and a Modal workspace with T4 access. Run commands
from the repository root. Keep the API key out of Git, application bundles,
shell history and logs.

```sh
python3 -m pip install modal==1.7.0
modal profile current
# Only for a new workspace without the onyx-transcoder secret
umask 077
mkdir -p ~/.config
python3 - <<'PYTHON'
from pathlib import Path
import secrets
with (Path.home() / ".config/onyx-transcoder.env").open("x") as f:
    f.write("ONYX_TRANSCODE_KEY=" + secrets.token_hex(32) + "\n")
PYTHON
modal secret create onyx-transcoder --from-dotenv ~/.config/onyx-transcoder.env
```

If the secret already exists, skip its creation. The service requires a
nonempty `ONYX_TRANSCODE_KEY` and has no default credential.

```sh
modal deploy transcoder/modal_transcoder.py
# Set BASE to the HTTPS web endpoint printed by Modal, without a trailing slash.
. ~/.config/onyx-transcoder.env
curl -fsS -H "X-Onyx-Key: $ONYX_TRANSCODE_KEY" "$BASE/health"
```

The expected idle response on a working T4 is
`{"status":"ok","nvenc":true,"activeSessions":0}`. At cold start the service
checks FFmpeg's encoder list and runs a single-frame NVENC encode. If the
container lacks a working driver, it reports `nvenc: false` and uses libx264
with the veryfast preset. The workspace still needs T4 access to launch the
container. Health polling can keep a billed GPU warm.

## Start, play and stop

Send a direct, seekable HTTP(S) video URL from a trusted origin you control or
are authorized to use. Prefer HTTPS with byte-range support. Replace the example
source and supply any upstream authorization separately from the Onyx API key.

```sh
curl -fsS -H "X-Onyx-Key: $ONYX_TRANSCODE_KEY" -H 'Content-Type: application/json' \
  -d '{"sourceUrl":"https://media.example/movie.mkv","headers":{"Authorization":"Bearer EXAMPLE"},"quality":"720p","startTime":120.5,"audioIndex":0}' \
  "$BASE/sessions"
```

Only `sourceUrl` and `quality` are required. `startTime` is the absolute
offset in seconds. `audioIndex` counts audio tracks from zero. Both default to
zero. An absent audio track yields video only. FFmpeg discards subtitles and
data streams. Replace the session to seek or change quality.

| Profile | Target / peak / buffer | Stereo AAC |
| --- | --- | --- |
| 1080p | 4000k / 4500k / 9000k | 160k |
| 720p | 2000k / 2200k / 4400k | 128k |
| 480p | 900k / 1000k / 2000k | 96k |

At 720p, 2.5 hours at target rates is about 2.39 GB before transport overhead.
The source-to-Modal transfer can still consume the full original file size.

- The start response includes `sessionId`, `playlistUrl`, `quality`, `startTime`
  and `encoder`. Supply the same `X-Onyx-Key` on playlist and segment GETs.
- All endpoints also accept `?key=`. Prefer headers since URLs can be logged.
  A query-authenticated start returns a read-only, session-specific key in
  the playlist URL. The playlist includes this key on each segment link.
  Keep those URLs private until the session is deleted or expires.
- FFmpeg gets up to 15 seconds after launch to publish its first segment.
  Startup errors return 502 or 504 with a bounded, redacted stderr tail.
  A concurrent start during replacement returns 409. An expired session
  returns 404 and requires a new start.
- Stop immediately at playback exit using the returned session ID.

```sh
curl -fsS -X DELETE -H "X-Onyx-Key: $ONYX_TRANSCODE_KEY" "$BASE/sessions/$SESSION_ID"
```

## Operational limits

One T4 container accepts up to 32 concurrent requests with a 3600-second
function timeout. FFmpeg reads at playback speed and keeps the full growing
playlist and four-second segments under `/tmp/onyx_hls/<sessionId>/`. Budget
temporary disk for the entire output. Successful playlist and segment reads
refresh the 90-second idle timeout. Modal's 60-second idle scale-down or a
container restart can end the session earlier. Files are ephemeral.

Only give the service key to trusted operators. The initial host is checked
for public IP addresses and FFmpeg's input protocols are restricted, but
FFmpeg independently resolves DNS and follows redirects. Use trusted final
media URLs and avoid forwarding credentials through redirects. Do not expose
this service as an arbitrary public URL fetcher.

## Verify locally

```sh
python3 -m pip install modal==1.7.0 'fastapi[standard]==0.115.14' 'httpx==0.28.1' 'pydantic>=2.10,<3'
python3 -B -m unittest discover -s transcoder -v
```

Tests use a temporary directory and require no GPU or Modal deployment.
Install FFmpeg with libx264 and ffprobe to exercise the local HTTP-to-HLS test.
