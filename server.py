#!/usr/bin/env python3
"""
Lightweight zero-dependency HTTP server for LiDAR Bare-Earth Fly-Through Viewer.
Supports HTTP Range requests so local .las files stream in chunks just like dropped files.
"""

import argparse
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
ATLAS_DATA_DIR = os.environ.get("ATLAS_DATA_DIR", "").strip() or None
ALLOWED_RENDER_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".svg"}

STATIC_FILES = {
    "/": "index.html",
    "/index.html": "index.html",
    "/atlas.html": "atlas.html",
    "/ept.js": "ept.js",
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
    "/atlas/atlas.css": os.path.join("atlas", "atlas.css"),
    "/atlas/schema.js": os.path.join("atlas", "schema.js"),
    "/atlas/data-io.js": os.path.join("atlas", "data-io.js"),
    "/atlas/exporter.js": os.path.join("atlas", "exporter.js"),
    "/atlas/atlas.js": os.path.join("atlas", "atlas.js"),
    "/vendor/leaflet/leaflet.js": os.path.join("vendor", "leaflet", "leaflet.js"),
    "/vendor/leaflet/leaflet.css": os.path.join("vendor", "leaflet", "leaflet.css"),
    "/vendor/leaflet/LICENSE": os.path.join("vendor", "leaflet", "LICENSE"),
    "/vendor/laz-perf/laz-perf.js": os.path.join("vendor", "laz-perf", "laz-perf.js"),
    "/vendor/laz-perf/laz-perf.wasm": os.path.join("vendor", "laz-perf", "laz-perf.wasm"),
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
            elif filepath.endswith(".wasm"):
                content_type = "application/wasm"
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
                    if entry.lower().endswith((".las", ".laz")):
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
            if not clean_name or clean_name != raw_name or not clean_name.lower().endswith((".las", ".laz")):
                self.send_error(HTTPStatus.BAD_REQUEST, "Invalid LAS/LAZ filename")
                return
            full = os.path.join(APP_DIR, clean_name)
            self._serve_file(full, content_type="application/octet-stream", allow_range=True)
            return

        if path == "/api/atlas-status":
            if not ATLAS_DATA_DIR or not os.path.isdir(ATLAS_DATA_DIR):
                self._send_json({"mounted": False})
                return
            geojson_path = os.path.join(ATLAS_DATA_DIR, "sites.geojson")
            renders_dir = os.path.join(ATLAS_DATA_DIR, "renders")
            renders = []
            if os.path.isdir(renders_dir):
                for entry in sorted(os.listdir(renders_dir)):
                    ext = os.path.splitext(entry)[1].lower()
                    if ext in ALLOWED_RENDER_EXTS and os.path.isfile(os.path.join(renders_dir, entry)):
                        renders.append(entry)
            self._send_json({
                "mounted": True,
                "folderName": os.path.basename(os.path.abspath(ATLAS_DATA_DIR)),
                "hasGeojson": os.path.isfile(geojson_path),
                "renders": renders,
            })
            return

        if path == "/local-data/sites.geojson":
            if not ATLAS_DATA_DIR or not os.path.isdir(ATLAS_DATA_DIR):
                self.send_error(HTTPStatus.NOT_FOUND, "Local atlas data folder not mounted")
                return
            geojson_path = os.path.join(ATLAS_DATA_DIR, "sites.geojson")
            self._serve_file(geojson_path, content_type="application/geo+json; charset=utf-8", allow_range=False)
            return

        if path.startswith("/local-data/renders/"):
            if not ATLAS_DATA_DIR or not os.path.isdir(ATLAS_DATA_DIR):
                self.send_error(HTTPStatus.NOT_FOUND, "Local atlas data folder not mounted")
                return
            raw_name = urllib.parse.unquote(path[len("/local-data/renders/"):])
            clean_name = posixpath.basename(raw_name)
            ext = os.path.splitext(clean_name)[1].lower()
            if not clean_name or clean_name != raw_name or ext not in ALLOWED_RENDER_EXTS:
                self.send_error(HTTPStatus.BAD_REQUEST, "Invalid render filename")
                return
            full = os.path.join(ATLAS_DATA_DIR, "renders", clean_name)
            self._serve_file(full, allow_range=False)
            return

        if path in STATIC_FILES:
            full = os.path.join(APP_DIR, STATIC_FILES[path])
            self._serve_file(full, allow_range=False)
            return

        self.send_error(HTTPStatus.NOT_FOUND, "Not found")

    def do_PUT(self):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path

        if not ATLAS_DATA_DIR or not os.path.isdir(ATLAS_DATA_DIR):
            self.send_error(HTTPStatus.FORBIDDEN, "Local atlas data folder not mounted")
            return

        content_len = int(self.headers.get("Content-Length", "0"))
        if content_len <= 0 or content_len > 64 * 1024 * 1024:
            self.send_error(HTTPStatus.BAD_REQUEST, "Invalid payload size")
            return

        body = self.rfile.read(content_len)

        if path == "/local-data/sites.geojson":
            try:
                parsed_json = json.loads(body.decode("utf-8"))
                if not isinstance(parsed_json, dict) or parsed_json.get("type") != "FeatureCollection":
                    raise ValueError("Expected GeoJSON FeatureCollection")
            except Exception as exc:
                self._send_json({"error": f"Invalid GeoJSON: {exc}"}, HTTPStatus.BAD_REQUEST)
                return
            out_path = os.path.join(ATLAS_DATA_DIR, "sites.geojson")
            tmp_path = out_path + ".tmp"
            with open(tmp_path, "w", encoding="utf-8") as f:
                json.dump(parsed_json, f, indent=2, ensure_ascii=False)
                f.write("\n")
            os.replace(tmp_path, out_path)
            self._send_json({"ok": True, "features": len(parsed_json.get("features", []))})
            return

        if path.startswith("/local-data/renders/"):
            raw_name = urllib.parse.unquote(path[len("/local-data/renders/"):])
            clean_name = posixpath.basename(raw_name)
            ext = os.path.splitext(clean_name)[1].lower()
            if not clean_name or clean_name != raw_name or ext not in ALLOWED_RENDER_EXTS:
                self.send_error(HTTPStatus.BAD_REQUEST, "Invalid render filename")
                return
            renders_dir = os.path.join(ATLAS_DATA_DIR, "renders")
            os.makedirs(renders_dir, exist_ok=True)
            out_path = os.path.join(renders_dir, clean_name)
            with open(out_path, "wb") as f:
                f.write(body)
            self._send_json({"ok": True, "file": f"renders/{clean_name}", "size": len(body)})
            return

        self.send_error(HTTPStatus.NOT_FOUND, "Not found")


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    global ATLAS_DATA_DIR, HOST, PORT
    parser = argparse.ArgumentParser(description="Local server for LiDAR Bare-Earth Viewer & Atlas")
    parser.add_argument("--host", default=HOST, help="Bind address (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=PORT, help="Port (default: 8765)")
    parser.add_argument(
        "--data",
        default=ATLAS_DATA_DIR,
        help="Optional local private atlas folder (contains sites.geojson & renders/)",
    )
    args = parser.parse_args()
    HOST = args.host
    PORT = args.port
    if args.data:
        ATLAS_DATA_DIR = os.path.abspath(os.path.expanduser(args.data))
        os.makedirs(ATLAS_DATA_DIR, exist_ok=True)

    server = ReusableThreadingHTTPServer((HOST, PORT), LidarRequestHandler)
    print(f"LiDAR Viewer & Local Atlas serving {APP_DIR}")
    print(f"  3D/2D Viewer: http://localhost:{PORT}/")
    print(f"  Local Atlas:  http://localhost:{PORT}/atlas.html")
    if ATLAS_DATA_DIR:
        print(f"  Private Data: {ATLAS_DATA_DIR} (local only)")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
