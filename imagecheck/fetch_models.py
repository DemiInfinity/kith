"""Fetches the photo checker's model weights at build time (never at runtime).

Every file is pinned: a fixed revision in its URL and its SHA-256, checked before it's used. A
file that doesn't match stops the build. Run as: python fetch_models.py <out_dir> [--build-only]

  * CLIP ViT-B/32 (OpenAI, MIT), the ONNX export in Xenova/clip-vit-base-patch32 (MIT) at a fixed
    commit: the vision half is used at runtime; the text half and tokenizer only at build time, to
    turn the category descriptions in prompts.py into vectors.
  * NudeNet 3.4 (notAI-tech, AGPL-3.0), the 320n detector, taken from its PyPI wheel (whose own
    hash PyPI publishes) and checked again once unpacked.
"""

import hashlib
import io
import os
import sys
import urllib.request
import zipfile

CLIP_REV = "6b7c523703ae26e39be4b03774966f8571c7f523"
CLIP = f"https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/{CLIP_REV}"
NUDENET_WHEEL = (
    "https://files.pythonhosted.org/packages/1c/ee/1aa02d44ba958cc77e16ff1e41a0aac5e721037db7bf62b9c9d124917f87/"
    "nudenet-3.4.2-py3-none-any.whl"
)

# name on disk, url, sha256, needed at runtime?
FILES = [
    ("clip_vision.onnx", f"{CLIP}/onnx/vision_model.onnx", "fd6e1402a588279d1723c7534d4bcba5bc0b14b47dfab0e46f8c47b8270d7d40", True),
    ("clip_text.onnx", f"{CLIP}/onnx/text_model.onnx", "3f6571f5bad13a97c469c1622e1cfc4d9aef78b79fdbfcff804ca357bfada8cc", False),
    ("clip_tokenizer.json", f"{CLIP}/tokenizer.json", "f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd", False),
]
WHEEL_SHA256 = "5937dbd84e5d8e5de038f08ffea5a1bb50a08475776bf2b4795914ce0eaf0331"
NUDENET_SHA256 = "c15d8273adad2d0a92f014cc69ab2d6c311a06777a55545f2c4eb46f51911f0f"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def download(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "kith-imagecheck-build"})
    with urllib.request.urlopen(req, timeout=600) as r:  # noqa: S310 (fixed https URLs above)
        return r.read()


def checked(name: str, data: bytes, want: str) -> bytes:
    got = sha256(data)
    if got != want:
        sys.exit(f"{name}: SHA-256 mismatch (got {got}, expected {want}). Not using it.")
    return data


def main() -> None:
    out = sys.argv[1] if len(sys.argv) > 1 else "models"
    os.makedirs(out, exist_ok=True)
    for name, url, want, _runtime in FILES:
        path = os.path.join(out, name)
        if os.path.exists(path) and sha256(open(path, "rb").read()) == want:
            continue
        with open(path, "wb") as f:
            f.write(checked(name, download(url), want))
        print(f"fetched {name}")
    wheel = checked("nudenet wheel", download(NUDENET_WHEEL), WHEEL_SHA256)
    with zipfile.ZipFile(io.BytesIO(wheel)) as z:
        model = checked("nudenet 320n.onnx", z.read("nudenet/320n.onnx"), NUDENET_SHA256)
    with open(os.path.join(out, "nudenet_320n.onnx"), "wb") as f:
        f.write(model)
    print("fetched nudenet_320n.onnx")


if __name__ == "__main__":
    main()
