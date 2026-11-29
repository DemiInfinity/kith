"""Kith's local photo checker: answers Kith's image-detector contract on the home server.

  POST /check  {"image": <base64 JPEG or PNG>, "mediaType", "width", "height", "hashes"}
            -> 200 {"match": bool, "label", "categories": [...], "scores": {...}, "ms", "checker"}
  GET /health -> 200 {"ok": true} once the models are loaded

Anything it can't do is an error status (400, 401, 413, 500, 503), which Kith treats as "couldn't
check" and refuses the photo: it fails closed. It runs with no internet (an internal Docker network),
keeps nothing (photos are only ever in memory for the one request) and logs nothing about them.

Settings (environment):
  IMAGECHECK_MODELS      where the models are (default /models)
  IMAGECHECK_TOKEN       if set, requests need "Authorization: Bearer <token>" (KITH_IMAGE_SAFETY_TOKEN)
  IMAGECHECK_THREADS     CPU threads for the models (default 2)
  IMAGECHECK_THRESHOLDS  e.g. "clip_weapons=0.4" to tune a signal (see checker.DEFAULT_RULES)
  IMAGECHECK_PORT        default 8080
"""

from __future__ import annotations

import base64
import binascii
import hmac
import io
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from PIL import Image

import checker

MAX_BODY = 16 * 1024 * 1024
# Kith sends at most 1568 px on the long edge; anything far bigger isn't from Kith.
Image.MAX_IMAGE_PIXELS = 16_000_000


class Service:
    def __init__(self, models: checker.Models, rules, token: str = ""):
        self.models = models
        self.rules = rules
        self.token = token
        # One photo at a time: a family's chat doesn't need more, and it keeps memory flat.
        self.lock = threading.Lock()

    def authorised(self, header: str | None) -> bool:
        if not self.token:
            return True
        return hmac.compare_digest((header or "").encode(), f"Bearer {self.token}".encode())

    def check_body(self, raw: bytes) -> tuple[int, dict]:
        try:
            body = json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            return 400, {"error": "the body isn't JSON"}
        if not isinstance(body, dict) or not isinstance(body.get("image"), str):
            return 400, {"error": "no image"}
        if body.get("mediaType", "image/jpeg") not in ("image/jpeg", "image/png"):
            return 400, {"error": "only image/jpeg or image/png"}
        try:
            data = base64.b64decode(body["image"], validate=True)
        except (binascii.Error, ValueError):
            return 400, {"error": "the image isn't base64"}
        try:
            img = Image.open(io.BytesIO(data))
            if img.format not in ("JPEG", "PNG"):
                return 400, {"error": "only JPEG or PNG"}
            img.load()
        except (OSError, Image.DecompressionBombError, ValueError):
            return 400, {"error": "the image couldn't be opened"}
        with self.lock:
            v = checker.check(img, self.models, self.rules)
        return 200, v.json()


def handler_for(svc: Service):
    class Handler(BaseHTTPRequestHandler):
        server_version = "kith-imagecheck"
        sys_version = ""

        def log_message(self, *_args) -> None:  # nothing about requests is logged
            pass

        def reply(self, status: int, obj: dict) -> None:
            b = json.dumps(obj).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(b)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(b)

        def do_GET(self) -> None:
            if self.path == "/health":
                return self.reply(200, {"ok": True, "checker": "kith-imagecheck"})
            self.reply(404, {"error": "not found"})

        def do_POST(self) -> None:
            if self.path not in ("/check", "/"):
                return self.reply(404, {"error": "not found"})
            if not svc.authorised(self.headers.get("Authorization")):
                return self.reply(401, {"error": "unauthorised"})
            try:
                n = int(self.headers.get("Content-Length") or "0")
            except ValueError:
                n = -1
            if n <= 0:
                return self.reply(400, {"error": "empty"})
            if n > MAX_BODY:
                return self.reply(413, {"error": "too big"})
            raw = self.rfile.read(n)
            try:
                status, obj = svc.check_body(raw)
            except Exception as e:  # fail closed: an error, never a "clear"
                print(f"[imagecheck] check failed: {type(e).__name__}", file=sys.stderr, flush=True)
                status, obj = 500, {"error": "the check failed"}
            self.reply(status, obj)

    return Handler


def main() -> None:
    rules = checker.rules_from_env(os.environ.get("IMAGECHECK_THRESHOLDS"))
    models = checker.OnnxModels(os.environ.get("IMAGECHECK_MODELS", "/models"), int(os.environ.get("IMAGECHECK_THREADS", "2")))
    svc = Service(models, rules, os.environ.get("IMAGECHECK_TOKEN", ""))
    port = int(os.environ.get("IMAGECHECK_PORT", "8080"))
    srv = ThreadingHTTPServer(("0.0.0.0", port), handler_for(svc))  # noqa: S104 (internal network only)
    print(f"[imagecheck] ready on :{port}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
