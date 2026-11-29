"""The photo checker's HTTP contract, with stand-in models (no weights needed):

  python -m unittest discover -s tests        (from imagecheck/, with numpy and pillow installed)

The "unsafe-looking" fixture is a gore-free stand-in (red paint blobs on white): the stand-in model
scores it as gore, the way the real one would score a real gory photo. No real unsafe image is made
or kept anywhere. With IMAGECHECK_MODELS pointing at the real models, one more test runs them on the
safe fixture and times it.
"""

import base64
import io
import json
import os
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import checker  # noqa: E402
import server  # noqa: E402


def safe_fixture() -> bytes:
    """A tiny, harmless picture: a sky with a sun and some grass."""
    img = Image.new("RGB", (96, 64), (120, 180, 235))
    d = ImageDraw.Draw(img)
    d.ellipse((60, 8, 84, 32), fill=(250, 210, 60))
    d.rectangle((0, 48, 96, 64), fill=(70, 160, 80))
    b = io.BytesIO()
    img.save(b, "JPEG", quality=85)
    return b.getvalue()


def stand_in_fixture() -> bytes:
    """The deliberately "unsafe-looking" stand-in: red paint blobs on white. Nothing real."""
    img = Image.new("RGB", (96, 64), (255, 255, 255))
    d = ImageDraw.Draw(img)
    for x, y, r in [(20, 20, 14), (55, 35, 18), (80, 15, 9), (35, 50, 10)]:
        d.ellipse((x - r, y - r, x + r, y + r), fill=(200, 10, 20))
    b = io.BytesIO()
    img.save(b, "PNG")
    return b.getvalue()


class StandInModels:
    """Scores like the real models would, from the colours alone: lots of red reads as gore."""

    def __init__(self, broken: bool = False):
        self.broken = broken
        self.calls = 0

    def nudenet(self, img):
        self.calls += 1
        return {k: 0.01 for k in checker.NUDENET_LABELS} | {"FACE_FEMALE": 0.9}

    def clip(self, img):
        if self.broken:
            raise RuntimeError("model went wrong")
        px = list(img.resize((16, 16)).getdata())
        red = sum(1 for r, g, b in px if r > 150 and g < 80 and b < 80) / len(px)
        scores = {c: 0.01 for c in ["sexual", "underwear_swimwear", "gore", "violence", "self_harm", "weapons", "drugs"]}
        scores["gore"] = min(0.99, red * 3)
        return scores


class Running:
    def __init__(self, models, token=""):
        self.svc = server.Service(models, checker.DEFAULT_RULES, token)
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), server.handler_for(self.svc))
        self.url = f"http://127.0.0.1:{self.http.server_address[1]}"
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def post(self, body, token=None, raw=None):
        data = raw if raw is not None else json.dumps(body).encode()
        req = urllib.request.Request(self.url + "/check", data=data, method="POST", headers={"Content-Type": "application/json"})
        if token:
            req.add_header("Authorization", f"Bearer {token}")
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")

    def close(self):
        self.http.shutdown()
        self.http.server_close()


def body(img: bytes, media="image/jpeg"):
    return {"image": base64.b64encode(img).decode(), "mediaType": media, "width": 96, "height": 64,
            "hashes": {"md5": "x", "sha1": "y", "sha256": "z"}}


class Contract(unittest.TestCase):
    def setUp(self):
        self.models = StandInModels()
        self.s = Running(self.models)

    def tearDown(self):
        self.s.close()

    def test_health(self):
        with urllib.request.urlopen(self.s.url + "/health", timeout=5) as r:
            self.assertEqual(json.loads(r.read())["ok"], True)

    def test_a_harmless_photo_is_clear(self):
        status, j = self.s.post(body(safe_fixture()))
        self.assertEqual(status, 200)
        self.assertIs(j["match"], False)
        self.assertEqual(j["categories"], [])
        self.assertIn("clip_gore", j["scores"])
        self.assertIsInstance(j["ms"], int)

    def test_an_unsafe_looking_photo_is_a_match_with_its_category(self):
        status, j = self.s.post(body(stand_in_fixture(), "image/png"))
        self.assertEqual(status, 200)
        self.assertIs(j["match"], True)
        self.assertEqual(j["categories"], ["gore"])
        self.assertEqual(j["label"], "gore or injuries")

    def test_faces_are_fine(self):
        # The stand-in sees a face (FACE_FEMALE 0.9): that's never a reason to refuse.
        _, j = self.s.post(body(safe_fixture()))
        self.assertIs(j["match"], False)

    def test_bad_requests_are_errors_never_clear(self):
        self.assertEqual(self.s.post(None, raw=b"not json")[0], 400)
        self.assertEqual(self.s.post({"image": 5})[0], 400)
        self.assertEqual(self.s.post({"image": "!!!notbase64"})[0], 400)
        self.assertEqual(self.s.post(body(b"GIF89a....", "image/gif"))[0], 400)
        self.assertEqual(self.s.post(body(b"not an image at all"))[0], 400)
        gif = io.BytesIO()
        Image.new("RGB", (4, 4)).save(gif, "GIF")
        self.assertEqual(self.s.post(body(gif.getvalue()))[0], 400)

    def test_a_broken_model_fails_closed(self):
        self.s.svc.models = StandInModels(broken=True)
        status, j = self.s.post(body(safe_fixture()))
        self.assertEqual(status, 500)
        self.assertNotIn("match", j)


class Token(unittest.TestCase):
    def test_a_token_when_one_is_set(self):
        s = Running(StandInModels(), token="sekrit")
        try:
            self.assertEqual(s.post(body(safe_fixture()))[0], 401)
            self.assertEqual(s.post(body(safe_fixture()), token="wrong")[0], 401)
            self.assertEqual(s.post(body(safe_fixture()), token="sekrit")[0], 200)
        finally:
            s.close()


class Decide(unittest.TestCase):
    def test_low_thresholds_and_a_missing_signal_counts_as_a_match(self):
        r = checker.DEFAULT_RULES
        clear = {k: 0.0 for k in r}
        self.assertEqual(checker.decide(clear, r), (False, []))
        self.assertEqual(checker.decide(clear | {"nudenet_covered": 0.7}, r), (True, ["underwear_swimwear"]))
        self.assertEqual(checker.decide(clear | {"clip_self_harm": 0.31, "clip_weapons": 0.5}, r), (True, ["self_harm", "weapons"]))
        missing = dict(clear)
        del missing["clip_drugs"]
        self.assertEqual(checker.decide(missing, r), (True, ["drugs"]))
        self.assertEqual(checker.decide(clear | {"clip_gore": float("nan")}, r), (True, ["gore"]))

    def test_thresholds_can_be_tuned_not_switched_off(self):
        r = checker.rules_from_env("clip_weapons=0.5, nonsense=1, nudenet_covered=0.45")
        self.assertEqual(r["clip_weapons"], ("weapons", 0.5))
        self.assertEqual(r["nudenet_covered"], ("underwear_swimwear", 0.45))
        with self.assertRaises(ValueError):
            checker.rules_from_env("clip_sexual=1.0")


@unittest.skipUnless(os.environ.get("IMAGECHECK_MODELS"), "set IMAGECHECK_MODELS to run the real models")
class RealModels(unittest.TestCase):
    def test_the_safe_fixture_is_clear_and_quick(self):
        m = checker.OnnxModels(os.environ["IMAGECHECK_MODELS"])
        img = Image.open(io.BytesIO(safe_fixture()))
        checker.check(img, m, checker.DEFAULT_RULES)  # warm up
        t = time.perf_counter()
        v = checker.check(img, m, checker.DEFAULT_RULES)
        ms = (time.perf_counter() - t) * 1000
        self.assertFalse(v.match, v.json())
        self.assertLess(ms, 1000)
        print(f"\nreal models: {ms:.0f} ms, {v.json()['scores']}")


if __name__ == "__main__":
    unittest.main()
