# TIA Voice Engine Setup Plan

**Status: preparation only.** No packages, CUDA libraries, or models were installed or downloaded for this audit. No application code or database was changed. This plan describes manual setup and testing for the isolated voice prototype.

## Findings

### Existing adapters and required layouts

- STT is `faster-whisper==1.2.1` + `ctranslate2==4.9.2`. Set `TIA_STT_MODEL_DIR` to a local CTranslate2 faster-whisper model directory containing at least `model.bin`, `config.json`, `tokenizer.json`, and `vocabulary.txt`. The adapter loads with `local_files_only=True`; it will not fetch missing assets. It selects `device="auto"`, `compute_type="int8"`, auto-detects language, and uses VAD.
- TTS is `sherpa-onnx==2.0.2`, not Piper's Python runtime. Each model path must be a directory with exactly one `*.onnx`, `tokens.txt`, and an `espeak-ng-data` subdirectory. The environment variables are `TIA_TTS_MODEL_DIR_EN` and `TIA_TTS_MODEL_DIR_UR` (`TIA_TTS_MODEL_DIR` is a legacy Urdu fallback). Official sherpa Piper model archives have the expected layout; extract each archive into its own directory and verify the required files before setting paths.
- The authenticated API and standalone frontend page already accept English/Urdu STT/TTS requests and have model-path environment configuration. No integration code change is needed if dependencies and model layouts are correct. The prototype remains separate from chat and conversation storage.

### Verified limitations / blockers

1. **English Joe is blocked pending exact artifact license check.** Piper's current licensing guidance says Joe is CC0 only when the model card identifies the retrained `rdh` base; an older same-named artifact may still be derived from Lessac. The sherpa conversion download is not revision-pinned. Do not acquire/use Joe until the card accompanying the exact artifact is inspected and its training section identifies `rdh`. The current upstream `MODEL_CARD` page alone is not proof of what is inside an unpinned converted tarball.
2. **Status is a folder/package check, not inference validation.** STT status marks any existing directory as available without checking required model files or loading it. TTS checks one ONNX, `tokens.txt`, and `espeak-ng-data`, but does not initialize the runtime. Treat green status as configured, not tested.
3. **Runtime initialization errors are reported as transcription/generation `ValueError`s.** Model load, CUDA and inference exceptions are caught and rewritten as generic “could not be decoded or transcribed” / “could not generate audio” errors. The route reports these as invalid-operation responses, which can obscure a setup failure. This is a verified adapter error-reporting limitation; no code change was made because this task is setup documentation and the user requested code changes only if necessary.
4. **Python 3.14 package compatibility:** PyPI has Windows x64 CPython 3.14 wheels for sherpa-onnx 2.0.2 (2.5 MB), CTranslate2 4.9.2 (23.4 MB), and SoundFile 0.14.0 (1.0 MB). faster-whisper 1.2.1 is pure Python and declares Python >=3.9. This is metadata evidence, not a successful install in this project. The isolated commands below will reveal any resolver/wheel issue without touching `backend\.venv`.

## Hardware and CUDA

This machine reports **NVIDIA GeForce RTX 3050, 8192 MiB, driver 610.88** (`nvidia-smi`). This confirms hardware and installed driver visibility only. It does not confirm CUDA/cuDNN libraries are installed or that CTranslate2 can load them. The current faster-whisper/CTranslate2 guidance requires CUDA 12 cuBLAS and cuDNN 9 for GPU inference. Verify those DLLs and run the real STT smoke test before claiming GPU support. CPU int8 is a fallback. RTX 3050 8 GB is sufficient to attempt the Small model, but Ollama and Whisper share VRAM; benchmark with Ollama idle and active.

## Licensing

- faster-whisper and the Systran multilingual Small model declare MIT separately.
- sherpa-onnx runtime is Apache-2.0; Piper's Python application is GPL-3.0-or-later but is not the runtime used by this adapter.
- Fasih's current model card declares MIT. Verify the card/version in the exact sherpa converted archive before redistribution; the adapter does not need Piper's Python runtime.
- Joe: see blocker above. Piper runtime license, model license, model training data/base provenance, and sherpa conversion/package notices are separate checks. This plan is not legal advice.

## Storage estimates

Approximate model payloads: Whisper Small 484 MB; Joe ONNX about 63.2 MB; Fasih ONNX about 64.8 MB. Sherpa archives include tokens, phonemization data and notices, so the archive plus extracted folder is larger than ONNX alone. The exact current archive sizes were not reliably exposed by the release listing; check the download size before confirming. Reserve **at least 3 GB** for a fresh voice virtual environment, pip cache, archives, extracted TTS assets, and model. Reserve more if retaining multiple environments or CUDA wheels. Whisper dominates model storage. The commands retain downloaded archives under `downloads`.

## Manual PowerShell setup

Run from a normal PowerShell window. These commands create a separate environment under `%LOCALAPPDATA%\TIA\voice-prototype`; they do not use or alter `backend\.venv`.

```powershell
$ErrorActionPreference = 'Stop'
$repo = 'C:\Users\ZAH\Desktop\RUMMAN\TIA'
$voiceRoot = Join-Path $env:LOCALAPPDATA 'TIA\voice-prototype'
$voiceVenv = Join-Path $voiceRoot 'venv'
$modelRoot = Join-Path $voiceRoot 'models'
$downloadRoot = Join-Path $voiceRoot 'downloads'
New-Item -ItemType Directory -Force $modelRoot, $downloadRoot | Out-Null
py -3.14 -m venv $voiceVenv
$python = Join-Path $voiceVenv 'Scripts\python.exe'
& $python -m pip install --upgrade pip
& $python -m pip install -r (Join-Path $repo 'backend\requirements.txt') -r (Join-Path $repo 'backend\voice\requirements.txt')
```

Check installed package metadata and imports after the install:

```powershell
& $python -m pip check
& $python -c "import faster_whisper, ctranslate2, sherpa_onnx, soundfile, numpy; print('voice imports OK'); print('CTranslate2 CUDA devices:', ctranslate2.get_cuda_device_count())"
```

The CUDA device count may be zero in a CPU-only runtime; that alone does not block CPU inference. If pip reports no compatible wheel for SoundFile or any dependency, stop and report the exact resolver error; do not install into the existing project environment.

### Acquire Whisper Small (multilingual)

```powershell
$sttDir = Join-Path $modelRoot 'faster-whisper-small'
& (Join-Path $voiceVenv 'Scripts\hf.exe') download Systran/faster-whisper-small --revision 536b0662742c02347bc0e980a01041f333bce120 --local-dir $sttDir
Get-ChildItem $sttDir
foreach ($file in 'model.bin','config.json','tokenizer.json','vocabulary.txt') {
    if (-not (Test-Path (Join-Path $sttDir $file))) { throw "Missing STT model file: $file" }
}
```

This downloads the multilingual (not `.en`) model. Current repository payload is about 484 MB; allow roughly 0.6 GB for its folder and download metadata. Verify the repository model card/license and commit before relying on it.

### Acquire Urdu Fasih TTS

```powershell
$urArchive = Join-Path $downloadRoot 'vits-piper-ur_PK-fasih-medium.tar.bz2'
$urUrl = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-ur_PK-fasih-medium.tar.bz2'
Invoke-WebRequest -Uri $urUrl -OutFile $urArchive
$urExtractRoot = Join-Path $modelRoot 'ur-extract'
New-Item -ItemType Directory -Force $urExtractRoot | Out-Null
tar -xjf $urArchive -C $urExtractRoot
$urDir = Get-ChildItem $urExtractRoot -Directory | Select-Object -First 1 -ExpandProperty FullName
if (-not $urDir) { throw 'No model directory found in Urdu archive.' }
if (@(Get-ChildItem $urDir -Filter '*.onnx').Count -ne 1 -or -not (Test-Path (Join-Path $urDir 'tokens.txt')) -or -not (Test-Path (Join-Path $urDir 'espeak-ng-data'))) { throw 'Urdu archive does not match the adapter layout; inspect archive contents.' }
Get-ChildItem $urDir
```

The ONNX payload is about 64.8 MB; allow extra space for the compressed archive and extracted phonemization data. Keep the archive's model card/license notice with the model.

### English TTS Joe — hold pending license gate

The sherpa archive URL is below, but **do not run this acquisition command until the exact converted artifact's included model card is confirmed to say it is fine-tuned from `rdh`**. If the archive has no card or its provenance cannot be matched to the Piper guidance, do not use Joe for redistribution. Personal testing does not settle distribution rights.

```powershell
$enArchive = Join-Path $downloadRoot 'vits-piper-en_US-joe-medium.tar.bz2'
$enUrl = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-joe-medium.tar.bz2'
# Run only after the Joe license/provenance gate above is satisfied.
Invoke-WebRequest -Uri $enUrl -OutFile $enArchive
$enExtractRoot = Join-Path $modelRoot 'en-extract'
New-Item -ItemType Directory -Force $enExtractRoot | Out-Null
tar -xjf $enArchive -C $enExtractRoot
$enDir = Get-ChildItem $enExtractRoot -Directory | Select-Object -First 1 -ExpandProperty FullName
if (-not $enDir -or @(Get-ChildItem $enDir -Filter '*.onnx').Count -ne 1 -or -not (Test-Path (Join-Path $enDir 'tokens.txt')) -or -not (Test-Path (Join-Path $enDir 'espeak-ng-data'))) { throw 'English archive does not match the adapter layout; inspect archive contents.' }
```

Joe ONNX itself is about 63.2 MB; the archive is larger. Do not substitute another English model without reviewing its license and getting the user's choice.

## Configure and launch

After model directories pass the layout checks, keep all commands in this same PowerShell session:

```powershell
$env:TIA_STT_MODEL_DIR = $sttDir
$env:TIA_TTS_MODEL_DIR_UR = $urDir
# Only after Joe license gate and extraction:
# $env:TIA_TTS_MODEL_DIR_EN = $enDir
$env:TIA_DEV_PYTHON = $python
Set-Location $repo
& $python -c "import os; print('STT path:', os.environ.get('TIA_STT_MODEL_DIR')); print('Urdu TTS path:', os.environ.get('TIA_TTS_MODEL_DIR_UR'))"
.\scripts\dev.ps1
```

Open `/voice-prototype` in the Tauri dev window, choose language, record a short clip, transcribe, then synthesize text. The standalone browser page lacks the Tauri token bridge and is not a valid authenticated API test. If app launch reports the backend isn't ready, verify the isolated interpreter's installed base backend requirements and the launch script's Python override.

## Measurable acceptance tests

Keep a local test sheet with prompt/recording IDs rather than private audio in the repository. Do not use synthetic or live internet results as tests.

1. **English STT:** 20 fixed English utterances (5–15 seconds), quiet and moderate room noise, at least two speakers. Record exact reference text. Report word error rate (WER = substitutions + deletions + insertions divided by reference words), median/p95 latency and real-time factor. Initial trial gate: median WER <= 20% in quiet audio; report noisy results separately.
2. **Urdu STT:** 20 fixed Urdu utterances spoken naturally; reference and output in Urdu script. Normalize punctuation/diacritics consistently and report character error rate (CER) plus WER where tokenization is consistent. Initial trial gate: median CER <= 25% in quiet audio. Keep dialect/accent and speaker separated in results.
3. **Roman Urdu:** 20 common conversational utterances written in a declared Roman Urdu spelling convention (include everyday forms such as “abt” only if used in your normal vocabulary). Whisper may output Urdu script despite Latin-script expectations. Report raw output and score both (a) direct normalized Latin-script WER and (b) Urdu-script CER after manually reviewed transliteration; do not silently count transliteration as exact. Record transcription usability separately. There is no adapter transliteration stage.
4. **Mixed language:** 10 English/Urdu code-switch utterances including names and numbers; report language omissions/substitutions and manual usability, not just aggregate score.
5. **TTS:** use 20 fixed English and Urdu prompts, including names, numerals, and punctuation. Check API WAV format/duration, successful playback, intelligibility rating by at least two listeners (1–5), and p50/p95 generation latency and real-time factor. These are trial measurements; no quality is claimed beforehand. Roman Urdu input is passed as text to the selected voice and has no transliteration/normalization support; evaluate it separately.
6. **GPU/resource:** run the same STT set with Ollama idle and with Qwen loaded. Capture GPU memory before/during, latency, failures and whether device auto-selection used CUDA. Compare a CPU-only run if GPU dependencies do not load. Do not claim GPU operation from `nvidia-smi` visibility alone.

## Exact test / setup limitations

- Existing backend unit tests mock inference and do not validate real models. No package install, model download, voice inference, microphone session, or live reliability test was run for this setup plan.
- Existing frontend exposes recording/playback and authenticated API calls; browser/WebView2 mic permission and a launched Tauri round trip remain unverified.
- The frontend can invoke the API without a model-code change, but status is not proof that either engine loads.
- Whisper auto language detection does not promise Roman Urdu transcription in Latin letters. Fasih speaks Urdu-script input; Roman Urdu pronunciation and transliteration are not supplied by this adapter.
- For package deployment, account for Python wheels, Windows native runtime dependencies, CUDA DLLs if GPU is enabled, model archives, model cards/license notices, and an explicit model version/update strategy. None are bundled by this prototype.

## References

- [faster-whisper installation and CUDA requirements](https://github.com/SYSTRAN/faster-whisper)
- [Systran faster-whisper Small multilingual model and files](https://huggingface.co/Systran/faster-whisper-small)
- [CTranslate2 4.9.2 Windows/Python wheels](https://pypi.org/project/ctranslate2/4.9.2/)
- [sherpa-onnx 2.0.2 Windows/Python wheels](https://pypi.org/project/sherpa-onnx/2.0.2/)
- [SoundFile 0.14.0 wheels](https://pypi.org/project/soundfile/0.14.0/)
- [sherpa Fasih package and usage](https://k2-fsa.github.io/sherpa/onnx/tts/all/Urdu/vits-piper-ur_PK-fasih-medium.html)
- [sherpa Joe package and usage](https://k2-fsa.github.io/sherpa/onnx/tts/all/English/vits-piper-en_US-joe-medium.html)
- [Piper licensing and voice provenance checks](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/COMMERCIAL_USE.md)
- [Piper licensing notes](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/LICENSING.md)
- [Fasih Urdu model card](https://huggingface.co/rhasspy/piper-voices/blob/main/ur/ur_PK/fasih/medium/MODEL_CARD)
