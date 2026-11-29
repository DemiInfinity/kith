"""Build time only: turns the descriptions in prompts.py into CLIP text vectors (prompts.npz), so
the running checker needs only CLIP's vision half. Run as: python embed_prompts.py <models_dir>
"""

import json
import os
import sys

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

from prompts import SAFE, UNSAFE


def main() -> None:
    models = sys.argv[1] if len(sys.argv) > 1 else "models"
    tok = Tokenizer.from_file(os.path.join(models, "clip_tokenizer.json"))
    sess = ort.InferenceSession(os.path.join(models, "clip_text.onnx"), providers=["CPUExecutionProvider"])
    labels: list[str] = []
    texts: list[str] = []
    for cat, lines in UNSAFE.items():
        for line in lines:
            labels.append(cat)
            texts.append(line)
    for line in SAFE:
        labels.append("safe")
        texts.append(line)
    vecs = []
    for t in texts:
        ids = tok.encode(t).ids[:77]  # with CLIP's start and end tokens
        (v,) = sess.run(["text_embeds"], {"input_ids": np.array([ids], dtype=np.int64)})
        v = v[0] / np.linalg.norm(v[0])
        vecs.append(v.astype(np.float32))
    np.savez(os.path.join(models, "prompts.npz"), vectors=np.stack(vecs), labels=np.array(labels), texts=np.array(texts))
    print(json.dumps({"prompts": len(texts), "categories": sorted(set(labels))}))


if __name__ == "__main__":
    main()
