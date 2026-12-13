"""Run with python3 -B -m unittest discover -s transcoder -v."""

import json
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import urljoin

from fastapi.testclient import TestClient

import modal_transcoder as service


class DeploymentTests(unittest.TestCase):
    @patch.object(service.modal, "Image")
    def test_cpu_default_and_smaller_workspace(self, image):
        with patch.dict(os.environ):
            os.environ.pop("ONYX_USE_GPU", None)
            os.environ.pop("ONYX_CPU", None)
            config = service.deployment_config()
            self.assertIsNone(config["gpu"])
            self.assertEqual((config["cpu"], config["memory"]), (8.0, 4096))
            image.debian_slim.assert_called_once_with(python_version="3.11")
            image.from_registry.assert_not_called()
            base = image.debian_slim.return_value
            base.apt_install.return_value.pip_install.return_value.env.assert_called_once_with(
                {"ONYX_USE_GPU": "0", "ONYX_CPU": "8"}
            )
            os.environ["ONYX_CPU"] = "4"
            smaller = service.deployment_config()
            self.assertEqual((smaller["cpu"], smaller["memory"], smaller["gpu"]), (4.0, 4096, None))

    @patch.dict(os.environ, ONYX_USE_GPU="1", ONYX_CPU="8")
    @patch.object(service.modal, "Image")
    def test_gpu_opt_in(self, image):
        config = service.deployment_config()
        self.assertEqual(config["gpu"], "T4")
        image.debian_slim.assert_not_called()
        image.from_registry.assert_called_once_with(
            "nvidia/cuda:12.4.1-runtime-ubuntu22.04", add_python="3.11"
        )
        base = image.from_registry.return_value.env.return_value
        base.apt_install.return_value.pip_install.return_value.env.assert_called_once_with(
            {"ONYX_USE_GPU": "1", "ONYX_CPU": "8"}
        )


class CommandTests(unittest.TestCase):
    def test_profiles_and_input_options(self):
        for quality, values in {
            "1080p": ("1080", "4000k", "4500k", "9000k", "160k"),
            "720p": ("720", "2000k", "2200k", "4400k", "128k"),
            "480p": ("480", "900k", "1000k", "2000k", "96k"),
        }.items():
            with self.subTest(quality=quality):
                source = SimpleNamespace(
                    sourceUrl="https://media.example/file?a=1&b=2", quality=quality,
                    headers={"Authorization": "Bearer example", "Cookie": "auth=example",
                             "User-Agent": "GDStream"}, startTime=62.5, audioIndex=2,
                )
                args = service.command(source, "h264_nvenc")
                height, rate, peak, buf, audio = values
                for name, expected in {
                    "-ss": "62.5", "-i": source.sourceUrl,
                    "-headers": "Authorization: Bearer example\r\nCookie: auth=example\r\nUser-Agent: GDStream\r\n",
                    "-reconnect": "1", "-reconnect_streamed": "1", "-reconnect_delay_max": "5",
                    "-vf": "scale=-2:" + height, "-b:v": rate, "-maxrate": peak, "-bufsize": buf,
                    "-b:a": audio, "-ac": "2", "-c:a": "aac", "-c:v": "h264_nvenc",
                    "-preset": "p4", "-tune": "ll", "-pix_fmt": "yuv420p",
                    "-hls_time": "4", "-hls_list_size": "0", "-hls_flags": "independent_segments+temp_file",
                    "-hls_segment_filename": "seg_%05d.ts",
                }.items():
                    self.assertEqual(args[args.index(name) + 1], expected)
                self.assertLess(args.index("-ss"), args.index("-i"))
                self.assertIn("0:a:2?", args)
                self.assertIn("0:v:0", args)
                self.assertEqual(args[-1], "index.m3u8")
                cpu = service.command(source, "libx264")
                for flag, expected in {
                    "-c:v": "libx264", "-preset": "ultrafast", "-threads": "0",
                    "-pix_fmt": "yuv420p", "-b:v": rate, "-maxrate": peak, "-bufsize": buf,
                }.items():
                    self.assertEqual(cpu[cpu.index(flag) + 1], expected)
                self.assertNotIn("-tune", cpu)

    @patch.object(subprocess, "run")
    def test_encoder_requires_a_working_driver(self, run):
        run.return_value.stdout = b"libx264"
        self.assertFalse(service.nvenc_available())
        run.return_value.stdout = b"h264_nvenc"
        self.assertTrue(service.nvenc_available())
        run.side_effect = [run.return_value, subprocess.CalledProcessError(1, "ffmpeg")]
        self.assertFalse(service.nvenc_available())

    def test_origin_and_header_checks(self):
        for url in ("file:///etc/passwd", "https://user:password@x", "http://127.0.0.1", "http://[::1]"):
            with self.assertRaises(ValueError):
                service.validate_source(url, {})
        for headers in ({"X": "v\r\nInjected: y"}, {"X: bad": "v"}, {"Host": "other"}):
            with self.assertRaises(ValueError):
                service.validate_source("https://example.org", headers)
        with patch.object(socket, "getaddrinfo", return_value=[(0, 0, 0, "", ("8.8.8.8", 443))]):
            service.validate_source("https://example.org", {"Authorization": "Bearer test"})


class ApiTests(unittest.TestCase):
    auth = {"X-Onyx-Key": "example-key"}
    source = {"sourceUrl": "https://example.org/sample.mp4", "quality": "720p"}

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, ONYX_TRANSCODE_KEY="example-key"))
        os.environ.pop("ONYX_USE_GPU", None)
        self.probe = self.enterContext(patch.object(service, "nvenc_available", return_value=False))
        self.validate = self.enterContext(patch.object(service, "validate_source"))
        self.client = self.enterContext(TestClient(service.create_api(self.root)))

    def start_fake(self, query=False, client=None, signed=False):
        async def start(session, source, encoder):
            session.path.mkdir()
            (session.path / "index.m3u8").write_text("#EXTM3U\nseg_00000.ts\n")
            (session.path / "seg_00000.ts").write_bytes(b"segment")

        with patch.object(service.Session, "start", start):
            result = (client or self.client).post(
                "/sessions?key=example-key" if query else "/sessions",
                json=self.source, headers={} if query else self.auth | ({"X-Onyx-Signed-Playlist": "1"} if signed else {}),
            )
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def test_auth_and_validation(self):
        self.assertEqual(self.client.get("/health").status_code, 401)
        self.assertEqual(self.client.get("/health?key=wrong").status_code, 401)
        self.assertEqual(self.client.get("/health", headers=self.auth).json(),
                         {"status": "ok", "mode": "cpu", "nvenc": False, "activeSessions": 0})
        self.probe.assert_not_called()
        self.assertEqual(self.client.post("/sessions", json=self.source).status_code, 401)
        for invalid in ({"quality": "4k"}, {"audioIndex": -1}, {"startTime": -1}):
            response = self.client.post("/sessions", headers=self.auth, json=self.source | invalid)
            self.assertEqual(response.status_code, 422)
        self.validate.assert_not_called()
        with patch.dict(os.environ, ONYX_TRANSCODE_KEY=""):
            with self.assertRaises(RuntimeError):
                service.create_api(self.root)

    def test_gpu_health_and_encoder_fallback(self):
        os.environ["ONYX_USE_GPU"] = "1"
        for available, encoder in [(True, "h264_nvenc"), (False, "libx264")]:
            self.probe.return_value = available
            with TestClient(service.create_api(self.root)) as client:
                health = client.get("/health", headers=self.auth).json()
                self.assertEqual((health["mode"], health["nvenc"]), ("gpu", available))
                self.assertEqual(self.start_fake(client=client)["encoder"], encoder)

    def test_authenticated_playback_path_checks_replacement_and_cleanup(self):
        info = self.start_fake()
        url = info["playlistUrl"]
        self.assertEqual(info["encoder"], "libx264")
        self.assertEqual(self.client.get(url).status_code, 401)
        playlist = self.client.get(url, headers=self.auth)
        self.assertEqual(playlist.headers["cache-control"], "no-store")
        self.assertEqual(playlist.headers["content-type"], "application/vnd.apple.mpegurl")
        for invalid in ("seg_1.ts", "seg_00000.ts.bak", "%2e%2e%2fseg_00000.ts", "seg_00001.ts"):
            self.assertEqual(self.client.get(urljoin(url, invalid), headers=self.auth).status_code, 404)
        replacement = self.start_fake(query=True)
        self.assertFalse((self.root / info["sessionId"]).exists())
        self.assertEqual(self.client.get(url, headers=self.auth).status_code, 404)
        url = replacement["playlistUrl"]
        self.assertNotIn("example-key", url)
        segment = urljoin(url, self.client.get(url).text.splitlines()[1])
        response = self.client.get(segment)
        self.assertEqual(response.headers["content-type"], "video/mp2t")
        self.assertEqual(response.content, b"segment")
        path = "/sessions/" + replacement["sessionId"]
        self.assertEqual(self.client.delete(path + "?" + url.split("?")[1]).status_code, 401)
        self.assertEqual(self.client.delete(path, headers=self.auth).status_code, 200)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_scoped_playlist_without_putting_deployment_key_in_request_url(self):
        info = self.start_fake(signed=True)
        url = info["playlistUrl"]
        self.assertIn("?key=", url)
        self.assertNotIn("example-key", url)
        playlist = self.client.get(url)
        self.assertEqual(playlist.status_code, 200)
        segment = urljoin(url, playlist.text.splitlines()[1])
        self.assertNotIn("example-key", segment)
        self.assertEqual(self.client.get(segment).content, b"segment")

    def test_idle_reaper_removes_files(self):
        with patch.object(service, "REAP_INTERVAL", 0.01), patch.object(service, "IDLE_SECONDS", 0.05):
            with TestClient(service.create_api(self.root)) as client:
                info = self.start_fake(client=client)
                deadline = time.monotonic() + 2
                while (self.root / info["sessionId"]).exists() and time.monotonic() < deadline:
                    time.sleep(0.02)
                self.assertFalse((self.root / info["sessionId"]).exists())
                self.assertEqual(client.get("/health", headers=self.auth).json()["activeSessions"], 0)

    def test_failed_encoder_returns_sanitized_stderr(self):
        async def fail(session, source, encoder):
            session.path.mkdir()
            stderr = service.asyncio.StreamReader()
            stderr.feed_data(f"error {source.sourceUrl} {source.headers['Authorization']}\n".encode())
            stderr.feed_data(b"HTTP error 403 Forbidden: test-credential\n")
            stderr.feed_data(b"Cookie: login=private-cookie; other=crumb\nX-Onyx-Key: private-key\n")
            stderr.feed_eof()
            session.process = SimpleNamespace(returncode=1, stderr=stderr, wait=lambda: service.asyncio.sleep(0))
            session.reader = service.asyncio.create_task(session.drain(source))

        with patch.object(service.Session, "start", fail), self.assertLogs("httpx", "INFO") as logs:
            response = self.client.post("/sessions", headers=self.auth, json=self.source | {
                "headers": {"Authorization": "Bearer test-credential", "Cookie": "login=private-cookie",
                            "X-Onyx-Key": "private-key"},
            })
        self.assertEqual(response.status_code, 502)
        self.assertIn("Upstream HTTP 403", response.text)
        for value in ("test-credential", "private-cookie", "private-key", "example-key", self.source["sourceUrl"]):
            self.assertNotIn(value, response.text + str(logs.output))
        self.assertEqual(list(self.root.iterdir()), [])

    def test_timeout_cleans_up_session(self):
        async def hang(session, source, encoder):
            session.path.mkdir()
            session.process = SimpleNamespace(returncode=None, terminate=lambda: None)
            session.reader = service.asyncio.create_task(service.asyncio.sleep(0))
            session.process.wait = lambda: service.asyncio.sleep(0)
            session.tail.append("timeout diagnostic")

        with patch.object(service.Session, "start", hang), patch.object(service, "FIRST_SEGMENT_TIMEOUT", 0):
            response = self.client.post("/sessions", headers=self.auth, json=self.source)
        self.assertEqual(response.status_code, 504)
        self.assertIn("timeout diagnostic", response.text)
        self.assertEqual(list(self.root.iterdir()), [])

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires local FFmpeg")
    def test_real_http_input_to_playable_hls(self):
        sample = subprocess.check_output([
            "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=12",
            "-f", "lavfi", "-i", "sine=frequency=440", "-t", "2", "-c:v", "mpeg2video",
            "-c:a", "mp2", "-f", "mpegts", "pipe:1",
        ])

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                if any(self.headers.get(k) != v for k, v in expected.items()):
                    self.send_error(403)
                    return
                self.send_response(200)
                self.send_header("Content-Length", str(len(sample)))
                self.end_headers()
                self.wfile.write(sample)

            def log_message(self, *args):
                pass

        expected = {"Authorization": "Bearer example", "User-Agent": "GDStream", "Cookie": "auth=sample"}
        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                response = self.client.post("/sessions", headers=self.auth, json={
                    "sourceUrl": f"http://127.0.0.1:{server.server_port}/sample.ts", "quality": "480p", "headers": expected,
                })
                self.assertEqual(response.status_code, 200, response.text)
                url = response.json()["playlistUrl"]
                data = self.client.get(urljoin(url, "seg_00000.ts"), headers=self.auth).content
                probe = subprocess.check_output([
                    "ffprobe", "-v", "error", "-show_streams", "-of", "json", "pipe:0",
                ], input=data)
                tracks = json.loads(probe)["streams"]
                self.assertEqual([t["codec_name"] for t in tracks], ["h264", "aac"])
                self.assertEqual(tracks[0]["height"], 480)
                self.assertEqual(tracks[1]["channels"], 2)
            finally:
                server.shutdown()
