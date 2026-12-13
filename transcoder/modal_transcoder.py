"""Single-session, on-demand Onyx HLS service. Deploy with the Modal CLI."""

import asyncio
import hmac
import ipaddress
import os
import re
import secrets
import shutil
import socket
import subprocess
import time
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

import modal

app = modal.App("onyx-transcoder")


def use_gpu():
    return os.getenv("ONYX_USE_GPU", "0") == "1"


def deployment_config():
    gpu = use_gpu()
    cpu = 4.0 if os.getenv("ONYX_CPU") == "4" else 8.0
    if gpu:
        base = modal.Image.from_registry(
            "nvidia/cuda:12.4.1-runtime-ubuntu22.04", add_python="3.11"
        ).env({"NVIDIA_DRIVER_CAPABILITIES": "compute,utility,video"})
    else:
        base = modal.Image.debian_slim(python_version="3.11")

    image = (
        base.apt_install("ffmpeg", "ca-certificates")
        .pip_install("fastapi[standard]==0.115.14", "httpx==0.28.1", "pydantic>=2.10,<3")
        # Modal imports this module again inside the container.
        .env({"ONYX_USE_GPU": "1" if gpu else "0", "ONYX_CPU": str(int(cpu))})
    )
    return {"image": image, "gpu": "T4" if gpu else None, "cpu": cpu, "memory": 4096}


ROOT = Path("/tmp/onyx_hls")
FIRST_SEGMENT_TIMEOUT = 15
IDLE_SECONDS = 90
REAP_INTERVAL = 3
SEGMENT = re.compile(r"seg_[0-9]{5}\.ts")
# Height, target, peak, VBV buffer and stereo audio bitrate.
PROFILES = {
    "1080p": (1080, "4000k", "4500k", "9000k", "160k"),
    "720p": (720, "2000k", "2200k", "4400k", "128k"),
    "480p": (480, "900k", "1000k", "2000k", "96k"),
}


def encoder_args(encoder):
    preset = ["p4", "-tune", "ll"] if encoder == "h264_nvenc" else ["ultrafast", "-threads", "0"]
    return ["-c:v", encoder, "-preset", *preset, "-pix_fmt", "yuv420p"]


def nvenc_available():
    # Distribution builds may advertise NVENC even without a mounted encoder driver.
    def run(*args):
        return subprocess.run(
            ["ffmpeg", "-hide_banner", *args], capture_output=True, timeout=6, check=True
        )

    try:
        if b"h264_nvenc" not in run("-encoders").stdout:
            return False
        run("-loglevel", "error", "-f", "lavfi", "-i", "color=size=128x128", "-frames:v", "1",
            *encoder_args("h264_nvenc"), "-f", "null", "-")
        return True
    except (OSError, subprocess.SubprocessError) as exc:
        reason = (getattr(exc, "stderr", None) or b"")[:500].decode(errors="replace")
        print("NVENC probe failed:", reason or type(exc).__name__)
        return False


def validate_source(url, headers):
    """Reject non-public initial origins and HTTP header injection."""
    if re.search(r"[\s\\\x00-\x1f\x7f]", url):
        raise ValueError("Invalid source URL")
    parts = urlsplit(url)
    if parts.scheme not in ("https", "http") or not parts.hostname or parts.username is not None:
        raise ValueError("Expected an HTTP(S) URL without embedded credentials")
    if sum(len(k) + len(v) for k, v in headers.items()) > 16384:
        raise ValueError("Source headers too large")
    for name, value in headers.items():
        if (not re.fullmatch(r"[a-zA-Z0-9_-]+", name)
                or name.lower() in {"host", "connection", "transfer-encoding", "content-length", "range"}
                or re.search(r"[\x00-\x1f\x7f]", value)):
            raise ValueError("Invalid source headers")
    addresses = socket.getaddrinfo(parts.hostname, parts.port or 443, type=socket.SOCK_STREAM)
    for address in addresses:
        ip = ipaddress.ip_address(address[4][0])
        if not ip.is_global or ip.is_multicast:
            raise ValueError("Only public source addresses are supported")


def command(source, encoder):
    height, rate, maximum, buffer, audio = PROFILES[source.quality]
    args = [
        "ffmpeg", "-hide_banner", "-loglevel", "warning", "-nostdin", "-nostats",
        "-protocol_whitelist", "http,https,tcp,tls", "-rw_timeout", "12000000",
        "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5",
    ]
    if source.sourceUrl.lower().startswith("https:"):
        args += ["-tls_verify", "1"]
    if source.headers:
        args += ["-headers", "".join(f"{k}: {v}\r\n" for k, v in source.headers.items())]
    return args + [
        "-re", "-ss", str(source.startTime), "-i", source.sourceUrl,
        "-map", "0:v:0", "-map", f"0:a:{source.audioIndex}?", "-sn", "-dn",
        "-vf", f"scale=-2:{height}", *encoder_args(encoder),
        "-b:v", rate, "-maxrate", maximum, "-bufsize", buffer,
        "-force_key_frames", "expr:gte(t,n_forced*4)", "-flags", "+cgop",
        "-c:a", "aac", "-ac", "2", "-b:a", audio,
        "-f", "hls", "-hls_time", "4", "-hls_list_size", "0",
        "-hls_flags", "independent_segments+temp_file",
        "-hls_segment_filename", "seg_%05d.ts", "index.m3u8",
    ]


class Session:
    def __init__(self, root):
        self.id = secrets.token_hex(16)
        self.path = root / self.id
        self.last_access = time.monotonic()
        self.process = self.reader = None
        self.tail = deque(maxlen=10)

    async def start(self, source, encoder):
        self.path.mkdir(parents=True, mode=0o700)
        self.process = await asyncio.create_subprocess_exec(
            *command(source, encoder), cwd=self.path, stderr=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.DEVNULL,
            env={k: v for k, v in os.environ.items() if k in {"PATH", "LD_LIBRARY_PATH", "CUDA_VISIBLE_DEVICES"}},
        )
        self.reader = asyncio.create_task(self.drain(source))

    async def drain(self, source):
        # FFmpeg can echo fragments of credentials, not just complete headers.
        # Retain only fixed diagnostics for requests with upstream credentials.
        protected = any(name.lower() != "user-agent" for name in source.headers)
        async for raw in self.process.stderr:
            line = raw.decode(errors="replace").strip()
            if protected:
                status = re.search(r"HTTP (?:error )?([45][0-9]{2})\b", line)
                diagnostic = f"Upstream HTTP {status[1]}" if status else "Protected input diagnostic withheld"
                if not self.tail or self.tail[-1] != diagnostic:
                    self.tail.append(diagnostic)
                continue
            line = line.replace(source.sourceUrl, "[source]")
            for value in source.headers.values():
                if value:
                    line = line.replace(value, "[redacted]")
            self.tail.append(re.sub(r"https?://\S+", "[url]", line)[:300])

    def ready(self):
        playlist = self.path / "index.m3u8"
        first = self.path / "seg_00000.ts"
        return (playlist.is_file() and first.is_file() and first.stat().st_size > 0
                and first.name in playlist.read_text())

    @property
    def failed(self):
        return self.process is not None and self.process.returncode not in (None, 0)

    async def stop(self):
        if self.process:
            if self.process.returncode is None:
                try:
                    self.process.terminate()
                    await asyncio.wait_for(self.process.wait(), 2)
                except asyncio.TimeoutError:
                    if self.process.returncode is None:
                        self.process.kill()
                except ProcessLookupError:
                    pass
            await self.process.wait()
            if self.reader:
                await self.reader
        if self.path.exists():
            await asyncio.to_thread(shutil.rmtree, self.path)


def create_api(root=ROOT):
    # Keep ASGI dependencies inside the image for Modal CLI deployment.
    from fastapi import Depends, FastAPI, HTTPException, Request, Response
    from fastapi.exceptions import RequestValidationError
    from fastapi.responses import JSONResponse
    from pydantic import BaseModel, ConfigDict, Field

    key = os.environ["ONYX_TRANSCODE_KEY"].encode()
    if not key:
        raise RuntimeError("ONYX_TRANSCODE_KEY must not be empty")

    class Source(BaseModel):
        model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
        sourceUrl: str = Field(max_length=16384)
        headers: dict[str, str] = Field(default_factory=dict, max_length=32)
        quality: Literal["1080p", "720p", "480p"]
        startTime: float = Field(default=0, ge=0)
        audioIndex: int = Field(default=0, ge=0)

    # Query-based players need a credential on every relative segment URI.
    # Issue a session-only token instead of copying the deployment key into HLS.
    def token(session_id):
        return hmac.digest(key, session_id.encode(), "sha256").hex()

    async def authenticate(request: Request):
        query = request.query_params.get("key", "").encode()
        if secrets.compare_digest(key, request.headers.get("X-Onyx-Key", "").encode()):
            return False
        if secrets.compare_digest(key, query):
            return True
        if request.method == "GET" and "session_id" in request.path_params:
            if secrets.compare_digest(token(request.path_params["session_id"]).encode(), query):
                return True
        raise HTTPException(401, "Invalid or missing Onyx key")

    lock = asyncio.Lock()
    current = None

    async def clear():
        nonlocal current
        old, current = current, None
        if old:
            await old.stop()

    async def reap():
        while True:
            await asyncio.sleep(REAP_INTERVAL)
            async with lock:
                if current and time.monotonic() - current.last_access >= IDLE_SECONDS:
                    await clear()

    @asynccontextmanager
    async def lifespan(api):
        api.state.mode = "gpu" if use_gpu() else "cpu"
        api.state.nvenc = api.state.mode == "gpu" and await asyncio.to_thread(nvenc_available)
        task = asyncio.create_task(reap())
        try:
            yield
        finally:
            async with lock:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
                await clear()

    api = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @api.exception_handler(RequestValidationError)
    async def invalid_request(request, exc):
        return JSONResponse({"detail": "Invalid session parameters"}, status_code=422)

    @api.get("/health", dependencies=[Depends(authenticate)])
    async def health():
        return {
            "status": "ok", "mode": api.state.mode, "nvenc": api.state.nvenc,
            "activeSessions": int(current is not None),
        }

    @api.post("/sessions")
    async def start(source: Source, request: Request, query_auth=Depends(authenticate)):
        nonlocal current
        try:
            await asyncio.wait_for(asyncio.to_thread(validate_source, source.sourceUrl, source.headers), 10)
        except asyncio.TimeoutError:
            raise HTTPException(504, "Source host lookup timed out")
        except (ValueError, OSError):
            raise HTTPException(422, "Invalid source URL, host or HTTP headers")
        if lock.locked():
            raise HTTPException(409, "Session change in progress")
        async with lock:
            await clear()
            session = Session(root)
            encoder = "h264_nvenc" if api.state.nvenc else "libx264"
            try:
                await session.start(source, encoder)
                deadline = time.monotonic() + FIRST_SEGMENT_TIMEOUT
                while True:
                    if session.ready() and not session.failed:
                        break
                    if session.process.returncode is not None:
                        await session.reader
                        raise HTTPException(502, {"message": "FFmpeg stopped", "stderr": list(session.tail)})
                    if time.monotonic() >= deadline:
                        raise HTTPException(504, {"message": "First segment timed out", "stderr": list(session.tail)})
                    await asyncio.sleep(0.1)
                session.last_access = time.monotonic()
                current = session
            finally:
                if current is not session:
                    await session.stop()
            url = request.url_for("playlist", session_id=current.id)
            if url.hostname and url.hostname.endswith(".modal.run"):
                url = url.replace(scheme="https")
            if query_auth or request.headers.get("X-Onyx-Signed-Playlist") == "1":
                url = url.include_query_params(key=token(current.id))
            return {"sessionId": current.id, "playlistUrl": str(url), "quality": source.quality,
                    "startTime": source.startTime, "encoder": encoder}

    def lookup(session_id):
        if not current or session_id != current.id:
            raise HTTPException(404, "Unknown or expired session")
        return current

    async def read(session, filename):
        try:
            data = await asyncio.to_thread((session.path / filename).read_bytes)
        except FileNotFoundError:
            raise HTTPException(404, "Media not found")
        session.last_access = time.monotonic()
        return data

    @api.get("/hls/{session_id}/index.m3u8")
    async def playlist(session_id: str, query_auth=Depends(authenticate)):
        session = lookup(session_id)
        if session.failed:
            raise HTTPException(502, {"message": "FFmpeg failed", "stderr": list(session.tail)})
        data = await read(session, "index.m3u8")
        if query_auth:
            suffix = "?key=" + token(session_id)
            data = "\n".join(
                line + suffix if SEGMENT.fullmatch(line) else line
                for line in data.decode().split("\n")
            )
        return Response(data, media_type="application/vnd.apple.mpegurl", headers={"Cache-Control": "no-store"})

    @api.get("/hls/{session_id}/{segment}", dependencies=[Depends(authenticate)])
    async def segment(session_id: str, segment: str):
        if not SEGMENT.fullmatch(segment):
            raise HTTPException(404, "Invalid segment")
        return Response(await read(lookup(session_id), segment), media_type="video/mp2t")

    @api.delete("/sessions/{session_id}", dependencies=[Depends(authenticate)])
    async def delete(session_id: str):
        async with lock:
            lookup(session_id)
            await clear()
        return {"status": "stopped"}

    return api


@app.cls(
    **deployment_config(), max_containers=1, scaledown_window=60, timeout=3600,
    secrets=[modal.Secret.from_name("onyx-transcoder", required_keys=["ONYX_TRANSCODE_KEY"])],
)
@modal.concurrent(max_inputs=32)
class Transcoder:
    @modal.asgi_app()
    def serve(self):
        return create_api()
