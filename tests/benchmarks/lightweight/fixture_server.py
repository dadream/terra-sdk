"""Serve recorded NoData only for keys explicitly marked absent by the offline pack."""
import argparse
import contextlib
import email.utils
import functools
import io
import json
import signal
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


def main():
    args = argparse.ArgumentParser()
    args.add_argument("port", type=int)
    args.add_argument("directory", type=Path)
    args.add_argument("--b2", action="store_true")
    config = args.parse_args()
    if config.b2:
        # The harness already verified the frozen image digest. Each HTTP
        # request still goes through the loopback server and Chromium's
        # cache, but repeated opens of this same file on the evidence volume
        # must not introduce arbitrary disk stalls into a renderer replay.
        tile = config.directory / "tile.png"
        data = tile.read_bytes()
        modified = email.utils.formatdate(tile.stat().st_mtime, usegmt=True)

        class ReplayHandler(SimpleHTTPRequestHandler):
            def send_head(self):
                if urlsplit(self.path).path != "/tile.png" or "If-None-Match" in self.headers:
                    return super().send_head()
                validator = self.headers.get("If-Modified-Since")
                if validator is not None:
                    if validator != modified:
                        return super().send_head()
                    self.send_response(304)
                    self.end_headers()
                    return None
                self.send_response(200)
                self.send_header("Content-type", "image/png")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Last-Modified", modified)
                self.end_headers()
                return io.BytesIO(data)

        # Retain the complete access log and drain it on normal SIGTERM.
        handler = functools.partial(ReplayHandler, directory=str(config.directory))
        with open(sys.stderr.fileno(), "w", buffering=1024 * 1024, closefd=False) as log, \
                contextlib.redirect_stderr(log), ThreadingHTTPServer(("127.0.0.1", config.port), handler) as server:
            signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
            server.serve_forever()
        return
    missing = set(json.loads((config.directory / "missing.json").read_text()))

    class Handler(SimpleHTTPRequestHandler):
        def do_GET(self):
            if urlsplit(self.path).path in missing:
                body = b'{"error":{"code":"patch_not_found"}}'
                self.send_response(404)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            else:
                super().do_GET()

    with ThreadingHTTPServer(("127.0.0.1", config.port),
                             functools.partial(Handler, directory=str(config.directory))) as server:
        server.serve_forever()


if __name__ == "__main__":
    main()
