#!/usr/bin/env python3
"""
Lightweight zero-dependency HTTP server for LiDAR Bare-Earth Fly-Through Viewer.
Supports HTTP Range requests so local .las files stream in chunks just like dropped files.
"""

import json
import mimetypes
import os
import posixpath
import re
import sys
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

APP_DIR = os.path.dirname(os.path.abspath(__file__))
HOST = os.environ.get("LIDAR_HOST", "127.0.0.1")
PORT = int(os.environ.get("LIDAR_PORT", "8765"))

STATIC_FILES = {
    "/": "index.html",
    "/index.html": "index.html",
    "/styles.css": "styles.css",
    "/app.js": "app.js",
    "/camera.js": "camera.js",
    "/renderer.js": "renderer.js",
    "/hillshade.js": "hillshade.js",
    "/profile.js": "profile.js",
    "/geo.js": "geo.js",
    "/cache.js": "cache.js",
    "/usgs.js": "usgs.js",
    "/las-worker.js": "las-worker.js",
    "/sw.js": "sw.js",
    "/manifest.json": "manifest.json",
    "/icon-192.png": "icon-192.png",
    "/icon-512.png": "icon-512.png",
}

RANGE_RE = re.compile(r"bytes=(\d*)-(\d*)")


class LidarRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        sys.stderr.write(f"[lidar-server] {self.address_string()} - {format % args}\n")

    def _send_json(self, payload, status=HTTPStatus.OK):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _serve_file(self, filepath, content_type=None, allow_range=False):
        if not os.path.isfile(filepath):
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return

        file_size = os.path.getsize(filepath)
        if content_type is None:
            content_type, _ = mimetypes.guess_type(filepath)
            if filepath.endswith(".js"):
                content_type = "application/javascript; charset=utf-8"
            elif filepath.endswith(".css"):
                content_type = "text/css; charset=utf-8"
            elif filepath.endswith(".html"):
                content_type = "text/html; charset=utf-8"
            elif filepath.endswith(".json"):
                content_type = "application/manifest+json; charset=utf-8"
            elif filepath.endswith(".png"):
                content_type = "image/png"
            else:
                content_type = content_type or "application/octet-stream"

        start = 0
        end = file_size - 1
        status = HTTPStatus.OK

        range_header = self.headers.get("Range") if allow_range else None
        if range_header and file_size > 0:
            m = RANGE_RE.match(range_header.strip())
            if m:
                start_s, end_s = m.groups()
                if start_s == "" and end_s != "":
                    suffix = int(end_s)
                    start = max(0, file_size - suffix)
                    end = file_size - 1
                else:
                    start = int(start_s) if start_s else 0
                    end = int(end_s) if end_s else file_size - 1
                if start > end or start >= file_size:
                    self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                    self.send_header("Content-Range", f"bytes */{file_size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                end = min(end, file_size - 1)
                status = HTTPStatus.PARTIAL_CONTENT

        length = (end - start + 1) if file_size > 0 else 0

        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        if allow_range:
            self.send_header("Accept-Ranges", "bytes")
            if status == HTTPStatus.PARTIAL_CONTENT:
                self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()

        if self.command == "HEAD" or length == 0:
            return

        buf_size = 256 * 1024
        with open(filepath, "rb") as f:
            f.seek(start)
            remaining = length
            while remaining > 0:
                chunk = f.read(min(buf_size, remaining))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    break
                remaining -= len(chunk)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path

        if path == "/api/local-files":
            files = []
            try:
                for entry in sorted(os.listdir(APP_DIR)):
                    if entry.lower().endswith(".las"):
                        full = os.path.join(APP_DIR, entry)
                        if os.path.isfile(full):
                            files.append({
                                "name": entry,
                                "size": os.path.getsize(full),
                                "url": "/local-las/" + urllib.parse.quote(entry),
                            })
            except OSError as exc:
                self._send_json({"error": str(exc), "files": []}, HTTPStatus.INTERNAL_SERVER_ERROR)
                return
            self._send_json({"folder": APP_DIR, "files": files})
            return

        if path.startswith("/local-las/"):
            raw_name = urllib.parse.unquote(path[len("/local-las/"):])
            clean_name = posixpath.basename(raw_name)
            if not clean_name or clean_name != raw_name or not clean_name.lower().endswith(".las"):
                self.send_error(HTTPStatus.BAD_REQUEST, "Invalid LAS filename")
                return
            full = os.path.join(APP_DIR, clean_name)
            self._serve_file(full, content_type="application/octet-stream", allow_range=True)
            return

        if path in STATIC_FILES:
            full = os.path.join(APP_DIR, STATIC_FILES[path])
            self._serve_file(full, allow_range=False)
            return

        self.send_error(HTTPStatus.NOT_FOUND, "Not found")


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    server = ReusableThreadingHTTPServer((HOST, PORT), LidarRequestHandler)
    print(f"LiDAR Fly-Through Viewer serving {APP_DIR}")
    print(f"Open in browser: http://localhost:{PORT}")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
