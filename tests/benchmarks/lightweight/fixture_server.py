"""Serve recorded NoData only for keys explicitly marked absent by the offline pack."""
import argparse
import functools
import json
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


def main():
    args = argparse.ArgumentParser()
    args.add_argument("port", type=int)
    args.add_argument("directory", type=Path)
    config = args.parse_args()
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
