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

## The browser's category block lists (the server)

The Kith server downloads these public lists once a day (`server/src/desk/blocklist.ts`, `PUBLIC_LISTS`) to block
sites by category in Pip's desk browser. They aren't in this repository and aren't bundled in any image: each home
server fetches them from their maintainers, keeps them only as a cache (`/data/blocklists`), and uses them as data,
never as code. The egress proxy gets them from Kith as hashes. Big general sites are never blocked by these lists, and
a family can switch any category except the two always-blocked ones off.

| List | Kith category | Where from | Licence |
| --- | --- | --- | --- |
| **StevenBlack hosts**, `porn-only` and `gambling-only` alternates | adult; gambling | [StevenBlack/hosts](https://github.com/StevenBlack/hosts) | MIT (the hosts files gather lists under their own licences; see the repository's readme) |
| **HaGeZi DNS blocklists**: `nsfw`, `gambling.medium`, `doh-vpn-proxy-bypass` (wildcard, domains only) | adult; gambling; proxies | [hagezi/dns-blocklists](https://github.com/hagezi/dns-blocklists) | GPL-3.0 |
| **OISD NSFW** (`domainswild`) | adult | [oisd.nl](https://oisd.nl), [sjhgvr/oisd](https://github.com/sjhgvr/oisd) | GPL-3.0 |
| **UT1 blacklists** (Université Toulouse Capitole), categories `gambling`, `dating`, `drogue`, `agressif`, `dangerous_material`, `chat`, `social_networks`, through the [olbat/ut1-blacklists](https://github.com/olbat/ut1-blacklists) mirror | gambling; dating; substances; hate; weapons; strangers; social | [dsi.ut-capitole.fr/blacklists](https://dsi.ut-capitole.fr/blacklists/) | CC BY-SA 4.0 (attribution: Fabrice Prigent, Université Toulouse 1 Capitole) |
| **The Block List Project**, `drugs` and `vaping` | substances | [blocklistproject/Lists](https://github.com/blocklistproject/Lists) | Unlicense (the repository; the list headers say MIT) |

UT1's `adult` category isn't used: at over four million domains it's too big for a home server's memory, and OISD,
HaGeZi and StevenBlack cover it. GPL-3.0 and CC BY-SA 4.0 lists are used as fetched data; Kith (AGPL-3.0) doesn't
redistribute them. If you publish a copy of a list, follow its licence.

GPL-3.0: <https://www.gnu.org/licenses/gpl-3.0.html>. CC BY-SA 4.0: <https://creativecommons.org/licenses/by-sa/4.0/>.
The Unlicense: <https://unlicense.org>.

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
