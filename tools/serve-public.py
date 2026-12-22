from __future__ import annotations

import argparse
import mimetypes
import re
import socket
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[1]
PUBLIC_DIR = REPO_ROOT / "public"


class PreviewHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        # Chromium needs byte ranges to seek when switching dubs in the
        # Codex (Opus) and run intros (M4A).
        path = Path(self.translate_path(self.path))
        match = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
        if not match or path.suffix not in (".opus", ".m4a") or not path.is_file():
            return super().do_GET()
        size = path.stat().st_size
        start = int(match[1])
        end = min(int(match[2] or size - 1), size - 1)
        if start > end:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{size}")
            self.end_headers()
            return
        self.send_response(206)
        self.send_header("Content-Type", "audio/mp4" if path.suffix == ".m4a" else "audio/ogg")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        with path.open("rb") as stream:
            stream.seek(start)
            self.wfile.write(stream.read(end - start + 1))


def port_is_busy(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.3)
        return sock.connect_ex((host, port)) == 0


def main() -> None:
    # Windows registry MIME associations may otherwise serve ES modules as text/plain.
    mimetypes.add_type("application/javascript", ".mjs")
    mimetypes.add_type("audio/ogg", ".opus")
    mimetypes.add_type("audio/mp4", ".m4a")
    parser = argparse.ArgumentParser(
        description="Serve the built static site from the repository public directory."
    )
    parser.add_argument("--host", default="127.0.0.1", help="Host to bind to.")
    parser.add_argument("--port", type=int, default=4000, help="Port to listen on.")
    args = parser.parse_args()

    if not PUBLIC_DIR.is_dir():
        raise SystemExit(
            f"Build output was not found: {PUBLIC_DIR}\n"
            "Run `npm.cmd run build` before starting the static preview server."
        )

    if port_is_busy(args.host, args.port):
        raise SystemExit(
            f"Port {args.port} on {args.host} is already in use.\n"
            "Stop the old preview process first, then try again."
        )

    handler = partial(PreviewHandler, directory=str(PUBLIC_DIR))
    server = ThreadingHTTPServer((args.host, args.port), handler)

    print(f"Serving {PUBLIC_DIR}")
    print(f"Open http://localhost:{args.port}/")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
