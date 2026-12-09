# TIA local TTS model and runtime license notes

These notes accompany the exact local voice artifacts listed in
[`voice-tts-model-manifest.json`](voice-tts-model-manifest.json). Engine and
voice-model licensing are separate.

- **sherpa-onnx 2.0.2:** Apache-2.0 runtime.
- **piper-phonemize 1.5.0:** the tested Windows x64 / Python 3.14 wheel is
  `piper_phonemize-1.5.0-cp314-cp314-win_amd64.whl`, from the
  [upstream K2 wheel index](https://k2-fsa.github.io/icefall/piper_phonemize.html).
  The upstream `piper-phonemize` repository contains
  an MIT license, while the exact installed wheel includes a `LICENSE.md` with
  GPL-3.0 text and bundles eSpeak-NG runtime/data resources. The exact license
  scope for the binary wheel and bundled resources needs review before
  distributing a TIA installer containing it.
- **en_US-joe-medium at the pinned revision:** its included model card declares
  the training dataset CC0 and says the voice was fine-tuned from a CC0 base,
  but the card does not explicitly grant a license for the resulting voice
  artifact. Treat voice-model licensing as unresolved before redistribution.
- **ur_PK-fasih-medium-v2 at the pinned revision:** the included model card
  declares MIT. Its training and dataset details remain attributed in the
  unmodified model card alongside the weights.

Do not infer a model license from the engine license or from a dataset license.
The unmodified model cards are preserved beside each local voice directory.
