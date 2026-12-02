"""Run with python server.py; open http://localhost:8000."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        # ArcGIS URLs can contain tokens: never log request URLs or bodies.
        pass

    def reply(self, status, body, content_type="text/plain; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.handle_request()

    def do_POST(self):
        self.handle_request()

    def handle_request(self):
        # Only serve this app; do not expose project files or the Git directory.
        path = urlsplit(self.path)
        if path.path == "/tile-export.mjs" and self.command == "GET":
            self.reply(200, Path(__file__).with_name("tile-export.mjs").read_bytes(), "text/javascript; charset=utf-8")
            return
        if path.path in ("/", "/index.html") and self.command == "GET":
            self.reply(200, Path(__file__).with_name("index.html").read_bytes(), "text/html; charset=utf-8")
            return
        if path.path != "/arcgis-proxy":
            self.reply(404, b"Not found")
            return
        host = self.headers.get("Host", "")
        if host not in ("localhost:8000", "127.0.0.1:8000", f"localhost:{self.server.server_port}", f"127.0.0.1:{self.server.server_port}"):
            self.reply(403, b"Invalid host")
            return
        origin = self.headers.get("Origin")
        if origin and origin != f"http://{host}":
            self.reply(403, b"Cross-origin proxy requests are not allowed")
            return
        # ArcGIS proxy format: /arcgis-proxy?https://host/resource?f=json
        target = path.query
        if not target.startswith("https://"):
            target = unquote(target)
        parsed = urlsplit(target)
        if (parsed.scheme != "https" or parsed.netloc != "spatial.industry.nsw.gov.au"
                or not parsed.path.startswith("/arcgis/") or parsed.fragment):
            self.reply(403, b"Only the configured NSW ArcGIS server is allowed")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.reply(400, b"Invalid content length")
            return
        if not 0 <= length <= 2_000_000:
            self.reply(413, b"Request too large")
            return
        headers = {
            "Referer": self.headers.get("Referer", f"http://{host}/"),
            # The upstream gateway rejects Python's default user agent.
            "User-Agent": "Mozilla/5.0",
        }
        if self.headers.get("Content-Type"):
            headers["Content-Type"] = self.headers["Content-Type"]
        body = self.rfile.read(length) if self.command == "POST" else None
        req = Request(target, data=body, headers=headers, method=self.command)
        try:
            with build_opener(NoRedirects).open(req, timeout=60) as response:
                self.reply(response.status, response.read(), response.headers.get("Content-Type", "application/octet-stream"))
        except HTTPError as error:
            self.reply(error.code, error.read(), error.headers.get("Content-Type", "text/plain"))
        except (URLError, TimeoutError, OSError):
            self.reply(502, b"Unable to reach the NSW ArcGIS server")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"Open http://localhost:{args.port} (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
