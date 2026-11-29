# Third-party notices

Kith is AGPL-3.0 (see [LICENSE](LICENSE)). This lists other people's work it uses that isn't an ordinary npm or Cargo
dependency, or that's worth knowing about. Each npm and Cargo package keeps its own licence in its package.

## Reading shared files (the server)

Sharing documents and photos in chat (`server/src/uploads/`) uses these npm packages. Two of them bring LGPL code
with them, and that's worth knowing:

| What | Where from | Licence |
| --- | --- | --- |
| **sharp** (decodes, shrinks and re-encodes photos), with its prebuilt **libvips** binaries | [lovell/sharp](https://github.com/lovell/sharp), [libvips](https://github.com/libvips/libvips) | Apache-2.0 (sharp); LGPL-3.0-or-later (libvips, shipped as separate shared libraries in `@img/sharp-libvips-*`) |
| **heic-convert** / **heic-decode** (iPhone HEIC photos) | [catdad-experiments/heic-convert](https://github.com/catdad-experiments/heic-convert) | ISC |
| **libheif-js** (libheif compiled to JavaScript, used by heic-decode) | [catdad-experiments/libheif-js](https://github.com/catdad-experiments/libheif-js) | LGPL-3.0 |
| **unpdf** (PDF text, with a serverless build of Mozilla's pdf.js) | [unjs/unpdf](https://github.com/unjs/unpdf) | MIT (unpdf); Apache-2.0 (pdf.js) |
| **fflate** (reads Word and OpenDocument files, which are ZIPs) | [101arrowz/fflate](https://github.com/101arrowz/fflate) | MIT |

LGPL-3.0: <https://www.gnu.org/licenses/lgpl-3.0.html>.

## The local photo checker (imagecheck/)

The optional photo checker container (`docker compose --profile photos`) runs two open models on the home server's
CPU. Their weights are downloaded when the image is built, at pinned revisions with SHA-256 checks
(`imagecheck/fetch_models.py`), and aren't in this repository.

| What | Where from | Licence |
| --- | --- | --- |
| **NudeNet 3.4** (the `320n` detector: exposed and covered body parts) | [notAI-tech/NudeNet](https://github.com/notAI-tech/NudeNet), weights from the `nudenet==3.4.2` wheel on PyPI | AGPL-3.0 (the repository; the wheel's metadata says MIT). Trained with Ultralytics YOLOv8 (AGPL-3.0) |
| **CLIP ViT-B/32** (zero-shot categories), as ONNX | [openai/CLIP](https://github.com/openai/CLIP); ONNX export [Xenova/clip-vit-base-patch32](https://huggingface.co/Xenova/clip-vit-base-patch32) at commit `6b7c5237` | MIT |
| **ONNX Runtime**, **NumPy**, **Pillow**, **protobuf**, **flatbuffers**, **packaging** (runtime); **tokenizers** (build only) | PyPI, pinned with hashes in `imagecheck/requirements*.txt` | MIT; BSD-3-Clause; MIT-CMU; BSD-3-Clause; Apache-2.0; Apache-2.0 or BSD-2-Clause; Apache-2.0 |

AGPL-3.0 and MIT both fit Kith's own AGPL-3.0.

## Pip's voice on the Mac (Kith.app)

The Mac app speaks Pip's replies with Kokoro on the Mac itself (`mac/src-tauri/src/voice.rs`, `kokoro.rs`; see
docs/macos.md). The model and voices are **not** in this repository or in the app: the app fetches them the first time
they're wanted, from Hugging Face at a fixed revision, and checks each file's SHA-256.

| What | Where from | Licence |
| --- | --- | --- |
| **Kokoro-82M** (the voice model), by hexgrad | [hexgrad/Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) | Apache-2.0 |
| **Kokoro-82M v1.0, ONNX** (`onnx/model.onnx`, the file Kith fetches) | [onnx-community/Kokoro-82M-v1.0-ONNX](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX), revision `1939ad2a8e416c0acfeecc08a694d14ef25f2231` | Apache-2.0 |
| **Kokoro voices** `bf_emma`, `bf_isabella`, `bf_lily`, `bf_alice`, `bm_fable`, `bm_george` (`voices/*.bin`) | the same repository and revision (they're Kokoro-82M's own voices) | Apache-2.0 |
| **Kokoro's phoneme vocabulary** (the table in `kokoro.rs`) | Kokoro-82M's `config.json` / the ONNX repository's `tokenizer.json` | Apache-2.0 |
| **misaki-rs** (English phonemes, with Misaki's British English dictionaries built in) | [crates.io/crates/misaki-rs](https://crates.io/crates/misaki-rs) | MIT |
| **Misaki** (the phonemiser and dictionaries misaki-rs ports), by hexgrad | [hexgrad/misaki](https://github.com/hexgrad/misaki) | Apache-2.0 |
| **ONNX Runtime** (runs the model; linked into the app on Apple silicon) | [microsoft/onnxruntime](https://github.com/microsoft/onnxruntime), via the [`ort`](https://crates.io/crates/ort) crate's prebuilt library | MIT (ONNX Runtime); MIT or Apache-2.0 (`ort`) |

Kith uses misaki-rs without its espeak-ng fallback (espeak-ng is GPL-3.0 and isn't included); words it doesn't know
are put together from parts it does know.

Apache-2.0: <https://www.apache.org/licenses/LICENSE-2.0>. MIT: <https://opensource.org/license/mit>.
