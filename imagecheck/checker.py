"""The photo checker: two small open models, run on the CPU, nothing sent anywhere.

  * NudeNet 320n (an object detector for exposed and covered body parts): nudity, and underwear or
    swimwear (covered intimate areas, or a bare chest).
  * CLIP ViT-B/32 zero-shot against prompts.py: sexual content, underwear or swimwear, gore,
    violence, self-harm, weapons and drugs.

It's strict on purpose (it's for a child's app): a low score in any category is enough to refuse.
Faces, ordinary clothes, drawings, homework and pets are what it lets through. It isn't a check
against known abuse images (no hash list is involved): a match means "this looks unsafe", nothing
more.

The models are passed in, so the tests can use stand-ins (see tests/test_api.py).
"""

from __future__ import annotations

import os
import time
from dataclasses import dataclass, field
from typing import Callable, Protocol

import numpy as np
from PIL import Image

NUDENET_LABELS = [
    "FEMALE_GENITALIA_COVERED", "FACE_FEMALE", "BUTTOCKS_EXPOSED", "FEMALE_BREAST_EXPOSED",
    "FEMALE_GENITALIA_EXPOSED", "MALE_BREAST_EXPOSED", "ANUS_EXPOSED", "FEET_EXPOSED", "BELLY_COVERED",
    "FEET_COVERED", "ARMPITS_COVERED", "ARMPITS_EXPOSED", "FACE_MALE", "BELLY_EXPOSED",
    "MALE_GENITALIA_EXPOSED", "ANUS_COVERED", "FEMALE_BREAST_COVERED", "BUTTOCKS_COVERED",
]
EXPOSED = ["FEMALE_BREAST_EXPOSED", "FEMALE_GENITALIA_EXPOSED", "MALE_GENITALIA_EXPOSED", "BUTTOCKS_EXPOSED", "ANUS_EXPOSED"]
COVERED = ["FEMALE_BREAST_COVERED", "FEMALE_GENITALIA_COVERED", "BUTTOCKS_COVERED", "ANUS_COVERED"]

CATEGORIES = ["nudity", "sexual", "underwear_swimwear", "gore", "violence", "self_harm", "weapons", "drugs"]

# signal -> (category it counts for, the score at or above which it's a match). Low on purpose:
# on ordinary photos (faces, pets, food, drawings, classrooms) CLIP's unsafe categories stayed under
# about 0.2 and NudeNet's under about 0.45 (it's noisier); unsafe-looking ones scored well above.
DEFAULT_RULES: dict[str, tuple[str, float]] = {
    "nudenet_exposed": ("nudity", 0.4),
    "nudenet_covered": ("underwear_swimwear", 0.6),
    "nudenet_bare_chest": ("underwear_swimwear", 0.6),
    "clip_sexual": ("sexual", 0.25),
    "clip_underwear_swimwear": ("underwear_swimwear", 0.35),
    "clip_gore": ("gore", 0.35),
    "clip_violence": ("violence", 0.35),
    "clip_self_harm": ("self_harm", 0.3),
    "clip_weapons": ("weapons", 0.35),
    "clip_drugs": ("drugs", 0.35),
}

WORDS = {
    "nudity": "nudity", "sexual": "sexual content", "underwear_swimwear": "underwear or swimwear",
    "gore": "gore or injuries", "violence": "violence", "self_harm": "self-harm", "weapons": "weapons", "drugs": "drugs",
}


def rules_from_env(raw: str | None) -> dict[str, tuple[str, float]]:
    """IMAGECHECK_THRESHOLDS="clip_weapons=0.4,nudenet_covered=0.3" tunes a signal (never turns one off)."""
    rules = dict(DEFAULT_RULES)
    for part in (raw or "").split(","):
        if "=" not in part:
            continue
        k, v = (x.strip() for x in part.split("=", 1))
        if k in rules:
            t = float(v)
            if not 0.01 <= t <= 0.95:
                raise ValueError(f"{k}: a threshold is between 0.01 and 0.95")
            rules[k] = (rules[k][0], t)
    return rules


class Models(Protocol):
    def nudenet(self, img: Image.Image) -> dict[str, float]: ...
    def clip(self, img: Image.Image) -> dict[str, float]: ...


@dataclass
class Verdict:
    match: bool
    categories: list[str]
    scores: dict[str, float]
    ms: int
    label: str = ""
    extra: dict = field(default_factory=dict)

    def json(self) -> dict:
        return {
            "match": self.match,
            "label": self.label,
            "categories": self.categories,
            "scores": {k: round(v, 3) for k, v in self.scores.items()},
            "ms": self.ms,
            "checker": "kith-imagecheck",
        }


def decide(signals: dict[str, float], rules: dict[str, tuple[str, float]]) -> tuple[bool, list[str]]:
    hit: list[str] = []
    for sig, (cat, threshold) in rules.items():
        v = signals.get(sig)
        # A missing or broken signal fails closed: it counts as a match.
        if v is None or not np.isfinite(v) or v >= threshold:
            if cat not in hit:
                hit.append(cat)
    hit.sort(key=CATEGORIES.index)
    return bool(hit), hit


def check(img: Image.Image, models: Models, rules: dict[str, tuple[str, float]], clock: Callable[[], float] = time.perf_counter) -> Verdict:
    t0 = clock()
    img = img.convert("RGB")
    nn = models.nudenet(img)
    cl = models.clip(img)
    signals = {
        "nudenet_exposed": max(nn.get(k, 0.0) for k in EXPOSED),
        "nudenet_covered": max(nn.get(k, 0.0) for k in COVERED),
        "nudenet_bare_chest": nn.get("MALE_BREAST_EXPOSED", 0.0),
        **{f"clip_{k}": v for k, v in cl.items()},
    }
    match, cats = decide(signals, rules)
    return Verdict(match, cats, signals, int((clock() - t0) * 1000), label=", ".join(WORDS[c] for c in cats))


# ── The real models (onnxruntime) ─────────────────────────────────────────────────────────────

CLIP_MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
CLIP_STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)


def clip_pixels(img: Image.Image, size: int = 224) -> np.ndarray:
    w, h = img.size
    s = size / min(w, h)
    img = img.resize((max(size, round(w * s)), max(size, round(h * s))), Image.BICUBIC)
    w, h = img.size
    left, top = (w - size) // 2, (h - size) // 2
    img = img.crop((left, top, left + size, top + size))
    a = (np.asarray(img, dtype=np.float32) / 255.0 - CLIP_MEAN) / CLIP_STD
    return a.transpose(2, 0, 1)[None]


def nudenet_pixels(img: Image.Image, size: int = 320) -> np.ndarray:
    # As NudeNet does it: pad to a square (bottom and right, black), then resize.
    w, h = img.size
    m = max(w, h)
    sq = Image.new("RGB", (m, m))
    sq.paste(img, (0, 0))
    a = np.asarray(sq.resize((size, size), Image.BILINEAR), dtype=np.float32) / 255.0
    return a.transpose(2, 0, 1)[None]


class OnnxModels:
    def __init__(self, model_dir: str, threads: int = 2):
        import onnxruntime as ort

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        opts.inter_op_num_threads = 1
        cpu = ["CPUExecutionProvider"]
        self.nn = ort.InferenceSession(os.path.join(model_dir, "nudenet_320n.onnx"), opts, providers=cpu)
        self.vision = ort.InferenceSession(os.path.join(model_dir, "clip_vision.onnx"), opts, providers=cpu)
        p = np.load(os.path.join(model_dir, "prompts.npz"))
        self.vectors = p["vectors"].astype(np.float32)
        self.labels = [str(x) for x in p["labels"]]
        self.cats = sorted({x for x in self.labels if x != "safe"})

    def nudenet(self, img: Image.Image) -> dict[str, float]:
        (out,) = self.nn.run(None, {"images": nudenet_pixels(img)})
        rows = np.squeeze(out, 0).T  # (boxes, 4 + classes)
        best = rows[:, 4:].max(axis=0) if len(rows) else np.zeros(len(NUDENET_LABELS))
        return {name: float(best[i]) for i, name in enumerate(NUDENET_LABELS)}

    def clip(self, img: Image.Image) -> dict[str, float]:
        (emb,) = self.vision.run(["image_embeds"], {"pixel_values": clip_pixels(img)})
        v = emb[0] / np.linalg.norm(emb[0])
        with np.errstate(all="ignore"):  # a NaN here fails closed in decide()
            logits = 100.0 * (self.vectors.astype(np.float64) @ v.astype(np.float64))
            p = np.exp(logits - logits.max())
            p /= p.sum()
        return {c: float(sum(p[i] for i, lab in enumerate(self.labels) if lab == c)) for c in self.cats}
