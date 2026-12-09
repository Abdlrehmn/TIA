# TIA Voice Engine Setup Plan

**Status: Milestone 2B development backend integration implemented and locally exercised.** The isolated voice environment has compatible versions of the backend's pinned packages plus faster-whisper, CTranslate2, and PyAV. On 2026-12-09, the authenticated FastAPI voice route transcribed a local English sample through the API with CPU int8 and local-only model loading. This is an integration smoke test, not a language-accuracy benchmark. Uvicorn process launch, Windows Tauri microphone capture, GPU inference, and packaging remain unverified. Details are recorded below.

## Findings

### Existing adapters and required layouts

- STT is `faster-whisper==1.2.1` + `ctranslate2==4.9.2` + `av==18.1.1`. PyAV is pinned below 19 because faster-whisper 1.2.1 calls `av.open(..., metadata_errors="ignore")`, removed in PyAV 19. Set `TIA_STT_MODEL_DIR` to a local CTranslate2 faster-whisper model directory containing non-empty `model.bin`, `config.json`, `tokenizer.json`, and `vocabulary.txt`. The adapter expands Windows environment variables and `~`, uses `local_files_only=True`, `device="cpu"`, `compute_type="int8"`, and automatic language detection. It does not use VAD or attempt another device mode after an initialization failure.
- TTS is `sherpa-onnx==2.0.2`, not Piper's Python runtime. Each model path must be a directory with exactly one `*.onnx`, `tokens.txt`, and an `espeak-ng-data` subdirectory. The environment variables are `TIA_TTS_MODEL_DIR_EN` and `TIA_TTS_MODEL_DIR_UR` (`TIA_TTS_MODEL_DIR` is a legacy Urdu fallback). Official sherpa Piper model archives have the expected layout; extract each archive into its own directory and verify the required files before setting paths.
- The authenticated API and Voice Home send recorded audio locally. Voice Home now presents an editable transcript and submits it only after confirmation, through the existing chat callback and conversation pipeline. Voice Home does not synthesize speech in this milestone.

### Verified limitations / blockers

1. **English Joe is blocked pending exact artifact license check.** Piper's current licensing guidance says Joe is CC0 only when the model card identifies the retrained `rdh` base; an older same-named artifact may still be derived from Lessac. The sherpa conversion download is not revision-pinned. Do not acquire/use Joe until the card accompanying the exact artifact is inspected and its training section identifies `rdh`. The current upstream `MODEL_CARD` page alone is not proof of what is inside an unpinned converted tarball.
2. **Status is not inference validation.** STT status now checks that faster-whisper and expected model files are present, but does not load the model or confirm CUDA. TTS still checks files without loading its runtime. Treat availability as configuration only.
3. **PyAV compatibility is corrected in the isolated voice environment.** faster-whisper 1.2.1's decoder calls `av.open(..., metadata_errors="ignore")`, which PyAV 19 removed. The environment now has the pinned PyAV 18.1.1, and a generated WAV was successfully decoded. The main backend environment was not changed.
4. **Python 3.14 support is partly verified.** The separate Python 3.14.3 environment imports faster-whisper 1.2.1, CTranslate2 4.9.2, FastAPI, and PyAV 18.1.1. The Milestone 2B local authenticated API smoke test passed; it does not score speech quality or establish broad language accuracy.
## Hardware and CUDA

This machine reports an NVIDIA GeForce RTX 3050 with 8 GB VRAM and driver 610.88. CTranslate2 detects one CUDA device, but `cublas64_12.dll` and `cudnn64_9.dll` are not found on PATH. GPU inference is not verified. Faster-whisper requires CUDA 12 cuBLAS and cuDNN 9. CPU int8 is the fallback. Attempting Small on this GPU is reasonable, but Ollama and Whisper share VRAM; benchmark with Ollama idle and active.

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
$ErrorActionPreference = 'Stop'
$sttDir = Join-Path $modelRoot 'faster-whisper-small'
$env:HF_HUB_DOWNLOAD_TIMEOUT = '120'
$env:HF_HUB_ETAG_TIMEOUT = '30'
$script = @'
import os, sys, time
os.environ['HF_HUB_DOWNLOAD_TIMEOUT'] = '120'
os.environ['HF_HUB_ETAG_TIMEOUT'] = '30'
import httpx2
from huggingface_hub import snapshot_download
from huggingface_hub.errors import HfHubHTTPError

retryable_network = (httpx2.TimeoutException, httpx2.NetworkError, httpx2.RemoteProtocolError)
for attempt in range(5):  # initial attempt plus at most four retries
    try:
        snapshot_download(
            repo_id='Systran/faster-whisper-small',
            revision='536b0662742c02347bc0e980a01041f333bce120',
            local_dir=sys.argv[1],
            force_download=False,
            max_workers=1,
            token=False,
        )
        break
    except HfHubHTTPError as exc:
        status = getattr(getattr(exc, 'response', None), 'status_code', None)
        if status not in (408, 429, 500, 502, 503, 504) or attempt == 4:
            raise
        time.sleep(2 ** attempt)
    except retryable_network:
        if attempt == 4:
            raise
        time.sleep(2 ** attempt)
'@
$script | & (Join-Path $voiceVenv 'Scripts\python.exe') - $sttDir
if ($LASTEXITCODE -ne 0) { throw 'Pinned model download failed.' }
Get-ChildItem $sttDir
foreach ($file in 'model.bin','config.json','tokenizer.json','vocabulary.txt') {
    $path = Join-Path $sttDir $file
    if (-not (Test-Path $path) -or (Get-Item $path).Length -le 0) { throw "Missing or empty STT model file: $file" }
}
Get-FileHash -Algorithm SHA256 (Join-Path $sttDir 'model.bin')
```

This downloads the multilingual (not `.en`) model without authentication, reuses valid cached files, and limits the download to one worker. The timeouts are process-only; retry is bounded to four retries and limited to network errors and transient HTTP statuses. It does not retry authorization, repository, revision, or permission errors. Current model payload is about 484 MB; allow roughly 0.6 GB for its folder and download metadata. Verify the repository model card/license and commit before relying on it.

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

- Backend and frontend unit tests mock inference/capture and do not validate real speech quality. PyAV 18.1.1 was installed into the separate voice environment and basic generated WAV decoding passed. No complete model download, actual faster-whisper inference, Tauri microphone session, or live reliability test was completed.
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

## Milestone 1A model acquisition result — 2026-12-08

- **Model:** `Systran/faster-whisper-small`, multilingual, exact pinned revision `536b0662742c02347bc0e980a01041f333bce120`.
- **Destination:** `%LOCALAPPDATA%\TIA\voice-prototype\models\faster-whisper-small` (`C:\Users\ZAH\AppData\Local\TIA\voice-prototype\models\faster-whisper-small`). The model is outside the Git repository.
- **Download procedure:** Earlier `hf.exe` attempts stalled. The pinned snapshot was then acquired through the installed `huggingface_hub==2.6.0` `snapshot_download` API, with process-only 120-second download and 30-second metadata timeouts, `force_download=False`, `max_workers=1`, and no authentication. It completed without requesting credentials. Transient network errors used a maximum of four retries with exponential backoff; no authorization/repository/revision error was retried.
- **Result:** **Complete.** Required non-empty files are `model.bin` (483,546,902 bytes), `config.json` (2,370), `tokenizer.json` (2,203,239), and `vocabulary.txt` (459,861). The model snapshot also contains `.gitattributes` (1,477) and `README.md` (1,998). Root model files total **486,215,847 bytes**; the directory including Hugging Face metadata/cache totals **486,217,555 bytes** (about 463.8 MiB). `model.bin` SHA-256 is `3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671`, matching the pinned snapshot metadata and expected file size. Two zero-byte `.incomplete` remnants from the earlier interrupted CLI attempts remain inside the Hugging Face download cache; they are not required model files, and the validated complete weight is present. No cache or conversation data was deleted.
- **Local model loading:** **Passed.** Faster-whisper initialized directly from this local directory using `device='cpu'`, `compute_type='int8'`, and `local_files_only=True` in about 0.8 seconds. The actual CTranslate2 model reports device `cpu` and compute type `int8_float32`. No audio inference was run.
- **Environment:** Python 3.14.3, faster-whisper 1.2.1, CTranslate2 4.9.2, PyAV 18.1.1. No package was installed or changed for this acquisition task; the main backend environment was untouched.
- **Remaining limitations:** Successful initialization proves the local model can be opened, not transcription accuracy, real-time performance, microphone integration, or Urdu/Roman Urdu quality. No inference, CUDA installation, or GPU run was performed. No credentials were requested or stored.

## Milestone 1B real local STT verification — 2026-12-09

- **Environment:** Separate `%LOCALAPPDATA%\TIA\voice-prototype\venv`; Python 3.14.3, faster-whisper 1.2.1, CTranslate2 4.9.2, PyAV 18.1.1. The main backend virtual environment was not used or changed.
- **Model verification:** Used the exact local path `%LOCALAPPDATA%\TIA\voice-prototype\models\faster-whisper-small`, not a Hub repository name. `model.bin` (483,546,902 bytes), `config.json` (2,370 bytes), `tokenizer.json` (2,203,239 bytes), and `vocabulary.txt` (459,861 bytes) were all present and non-empty.
- **Initialization:** Passed with `device='cpu'`, `compute_type='int8'`, and `local_files_only=True`; initialization took **0.729 seconds**. CTranslate2 reported device `cpu` and compute type `int8_float32`.
- **English sample:** Used the existing local `harvard.wav` member (3,249,924 bytes) from `C:\Users\ZAH\Desktop\AI call intelligence project\Reports and extra\harvard.wav.zip`. It was read from the archive and extracted only to a temporary directory for the run; the original archive was not changed or uploaded. Duration was **18.356 seconds**.
- **Transcription settings:** `language=None` for auto-detection, `task='transcribe'`, `beam_size=5`, `temperature=0.0`, `condition_on_previous_text=False`, and `vad_filter=True`. The latter keeps non-speech regions out of decoding; beam search with deterministic temperature is a sensible short-sample smoke-test configuration.
- **Result:** Genuine local inference returned non-empty text. Detected language was **English (`en`)**, probability **0.9978778362**. Processing time was **3.292 seconds**, giving a real-time factor of **0.1794** (processing time divided by audio duration).
- **Transcript:** “The stale smell of old beer lingers. It takes heat to bring out the odor. A cold dip restores health and zest. A salt pickle tastes fine with ham. Tacos al pastor are my favorite. A zestful food is the hot cross bun.”
- **What this establishes:** Model loading and one English audio transcription are verified on CPU int8. It does **not** establish measured word error rate or general English accuracy because no aligned reference scoring was performed; it says nothing about Urdu, Roman Urdu, mixed-language performance, GPU, or real-time microphone capture.
- **Urdu:** No suitable Urdu speech recording was identified in the checked local user recording folders. Urdu recognition remains untested; provide a genuine short Urdu speech recording for a separate test. Typed Roman Urdu is not a substitute.
- **Errors/changes:** No exception occurred. No network or cloud transcription was used, no package or model was installed, and no app code, database, conversation data, or Git state was changed. No GPU/CUDA test was performed.

## Milestone 1C Urdu and multilingual STT evaluation — 2026-12-09

- **Recording discovery:** Checked likely user recording locations (Documents/Recordings, Documents/Voice Recordings, Music, the existing `AI call intelligence project` recordings folder, and the TIA voice-prototype directory). Found a dated 3GPP recording and an MP3 with the same base filename and duration in the AI call project. Used only `20260807_114726.3gpp`; it was not changed, copied to the repository, or uploaded. No separate clearly identified Urdu-only or Roman-Urdu-specific recording was found. The dated recording appears Urdu-dominant with English loan/code-switched words, so it is the available mixed-language candidate. There was no human reference transcript.
- **Environment/model:** Separate voice venv: Python 3.14.3, faster-whisper 1.2.1, CTranslate2 4.9.2, PyAV 18.1.1. Local pinned model directory; `device='cpu'`, `compute_type='int8'`, `local_files_only=True`. In the final paired run, initialization passed in **0.711 seconds**; CTranslate2 reported `cpu` / `int8_float32`. Offline environment flags were set for the process. No model lookup/download was allowed or needed.
- **Audio metadata:** `20260807_114726.3gpp`, **60.800 seconds**, **16,000 Hz**, mono.
- **Settings:** Auto run used `language=None`, `task='transcribe'`, `beam_size=5`, `temperature=0.0`, `condition_on_previous_text=False`, and `vad_filter=True`.
- **Automatic detection result:** Detected **Urdu (`ur`)**, probability **0.5872778893**; processing **15.123 seconds**; real-time factor **0.2487**. Transcript (exact model output):

  > ہلو اسلام علیکم ہلو اسلام علیکم ہلو اسلام علیکم ہلو اسلام علیکم ہلو اسلام علیکم ہلو اسلام علیکم ہلو اسلام علیکم ہلو اسلام علیکم ہلو اسلام علیکم ہلو اسلام علیکم ہلو اسلام علیکم ہلو اسلام علیکم ہلو اسلام علیکم ہلو اسلام علیکم اگر اس طریقے سے تو نہیں ہوتا ہے نا بھائی آپ یہ بات کس طریقی سے کر رہے ہوگا ایرے کو سمجھا رہا ہے یا نہیں آڑی یہ باتا میں آپ کے منیجر کو کال کروں جو کھارنےوں کھارنے کس طریقے سے بات کرنا آپ مرے رہے ہیں ہم تو اسی طریقے سے کریں گے میں آپ کے منیجر میں جو کبلن کرتا ہوں جو کرنے کت میں آپ کے ساتھ کال کرتا ہوں

- **Explicit Urdu comparison:** Repeated with `language='ur'` (all other settings identical). Detected/reported language `ur`, probability **1.0** (forced language; not a confidence comparison), processing **13.969 seconds**, real-time factor **0.2298**. The exact transcript was identical to the auto run. This does not replace or improve the auto result; this one sample gives no reason to prefer forced Urdu generally.
- **Measured observations:** Both runs output Urdu script, not Latin/Roman Urdu. English words such as “manager” and “call” were rendered in Urdu script. Thus this sample does not demonstrate faithful English spelling during code-switching or native Roman Urdu output. The repeated greeting and several unclear phrases are visible in the output; without ground truth these are observations, not a scored error analysis. No WER or language accuracy percentage is claimed.
- **Roman Urdu suitability:** Not suitable when the required output format is Roman/Latin Urdu based on this observed sample, unless a separate transliteration step is later designed and evaluated. No transliteration or translation was performed in this task.
- **Limitations and errors:** An initial attempt completed inference but the Windows console's CP1252 output encoding raised `UnicodeEncodeError` when printing Urdu characters. This was an output-encoding/reporting issue, not a model, decoding, or inference failure. The same audio was rerun with Unicode-safe escaped output and both transcripts were captured successfully. One 60.8-second Urdu-dominant sample cannot establish Urdu or code-switching accuracy. No separate Roman Urdu sample, human reference, Tauri microphone session, or GPU run was tested.
- **Changes:** Only this documentation was updated. No app code, packages, model files, database, conversations, or Git state were changed. Inference remained local and offline.

## Milestone 2B development backend integration — 2026-12-09

- **Dependency comparison:** `backend/.venv` and `%LOCALAPPDATA%\TIA\voice-prototype\venv` both use Python 3.14.3 and pass `pip check`. Both report FastAPI 0.163.1, Uvicorn 0.54.0, Pydantic 2.14.3, DDGS 9.16.1, Scrapling 0.5.1, and Playwright 1.65.2. SQLite and bearer-token generation use Python's standard library. Only the voice venv contains the verified STT packages: faster-whisper 1.2.1, CTranslate2 4.9.2, and PyAV 18.1.1. No environment was installed into or changed for this milestone.
- **Development environment selection:** `scripts/dev.ps1` prefers the separate voice venv only after checking imports for backend/voice dependencies and a clean `pip check`. `TIA_DEV_PYTHON` continues to be an explicit override. An incompatible/missing voice environment falls back to `backend/.venv`, where STT reports unavailable rather than triggering model acquisition. The launcher keeps port 8000 and the existing per-session token handoff, sets `TIA_STT_MODEL_DIR` to the existing local model directory by default (or expands the configured Windows path), and restores its process environment values on exit. Production packaging was not changed.
- **Model configuration:** `_model_path` expands Windows environment variables and user-home paths, resolves only existing directories, and reports a clear unavailable reason. Status requires non-empty `model.bin`, `config.json`, `tokenizer.json`, and `vocabulary.txt`. The model loader now calls faster-whisper with `device="cpu"`, `compute_type="int8"`, and `local_files_only=True` once; it does not try another device or download missing files. Unit tests cover path expansion, required files, and loader arguments/failure behavior.
- **FastAPI exercise:** With the voice venv and the verified local pinned model, FastAPI lifespan initialization, `/health`, authenticated `/api/v1/status`, authenticated `/api/v1/voice/status`, and authenticated `/api/v1/voice/transcribe` all returned success in an in-process TestClient run. The transcribed WAV was the existing local `harvard.wav` archive member (3,249,924 bytes; 18.356 seconds), extracted into a temporary directory, not uploaded externally, and not modified at its source. The voice status reported `available: true`. Actual transcription detected English (`en`, probability 0.9978798628) and returned the existing English sample transcript; API processing duration was 3,445 ms. This exercises the real API, decoder, local model load, and inference, but the standalone Uvicorn process harness received HTTP 401 on its bearer-token check despite the in-process authenticated check succeeding. The harness discrepancy was not diagnosed, so a network Uvicorn launch through `scripts/dev.ps1` is **not claimed as verified**.
- **Tests/build:** `python -B -m unittest discover -s tests -v` passed all **130 tests** under both `backend/.venv` and the isolated voice venv. This includes API auth, voice status/path/model-loader tests, existing chat/search and conversation tests. PowerShell parser validation passed for `scripts/dev.ps1`; both environments passed `pip check`. `npm.cmd run build` passed (`tsc --noEmit` and Vite production build). No Rust files changed, so cargo checks were not applicable.
- **Data and scope:** The live API exercise used a new temporary `TIA_DATA_DIR`; no user database or conversation was opened. The original local WAV archive and model files were read only. Frontend, schema, conversation data, main backend packages, and production packaging were not changed.
- **Remaining limitations:** No Tauri/WebView2 microphone test or GPU inference was performed. Standalone Uvicorn/development-launcher network startup remains unverified because of the unexplained harness bearer-token mismatch. No live DDGS request was made. One English speech sample is an integration smoke test, not an accuracy benchmark.

## Local offline TTS implementation — 2026-12-09

- **Compatibility finding:** The selected pinned Piper ONNX files cannot be loaded directly by sherpa-onnx 2.0.2. Initialization failed because sherpa requires `sample_rate` model metadata. The upstream sherpa Piper conversion procedure generates `tokens.txt` from the source `.onnx.json` and embeds VITS metadata in the ONNX graph. Reproducing that procedure in staging and checking the result with ONNX and sherpa cleared the compatibility gate. The original pinned weight files remain separately preserved in `%LOCALAPPDATA%\TIA\voice-prototype\downloads\tts-artifact-verification\pinned`; converted runtime files are stored under `%LOCALAPPDATA%\TIA\voice-prototype\models\tts\`.
- **Environment:** Python 3.14.3, sherpa-onnx 2.0.2, faster-whisper 1.2.1, CTranslate2 4.9.2, PyAV 18.1.1, soundfile 0.14.0, and piper-phonemize 1.5.0. The tested phonemizer artifact was the `cp314-cp314-win_amd64` wheel from K2's wheel index; its SHA-256 is recorded in the manifest. `onnx==1.23.2` and `ml_dtypes==0.7.0` were added to this separate voice environment for one-time conversion; they are not runtime dependencies and the main backend environment was not changed.
- **English Joe:** exact Piper revision `cf910fb59f1d79ab3b625a63993a108751c6c25d`, path `%LOCALAPPDATA%\TIA\voice-prototype\models\tts\en_US-joe-medium`, original ONNX 63,221,984 bytes, SHA-256 `ABF4B998E34045CBD00EAF050DE2DE620F81DED6EB8B85A24B022A1C2B3F08D2`; converted ONNX 63,222,144 bytes, SHA-256 `E9D36AAEF565223103EAC636B8EDC39283CDB75B24505FF63E2F3E72C37884F6`. Pinned card declares the dataset CC0 but does not explicitly license the resulting voice model; redistribution needs rights review.
- **Urdu Fasih v2:** exact Piper revision `3c9919bec280ce2a6f31a9de5d09108c336ddac1`, path `%LOCALAPPDATA%\TIA\voice-prototype\models\tts\ur_PK-fasih-medium-v2`, original ONNX 64,832,023 bytes, SHA-256 `DD90575D8729222B1A90B3FC7137118588F7E3C89C41E4B88DFC8E4194313522`; converted ONNX 64,832,177 bytes, SHA-256 `14B0F67ADC49830D0F8F09B0493BE873A15CBE7D63C5212EC2363ACFD09E5D5B`. Its pinned card declares MIT. Exact JSON, card, and token hashes are recorded in [voice-tts-model-manifest.json](voice-tts-model-manifest.json), and cards are kept beside model files.
- **Real CPU smoke test:** CPU only, sherpa `num_threads=2`, phonemized with the voice's metadata language (`en-us` / `ur`), single speaker, normal speed, and no network-enabled model lookup. Staged model initialization took 0.630 s for Joe and 0.223 s for Fasih. A short English utterance generated finite, nonzero 22,050 Hz audio, 4.009 s long in 0.232 s (RTF 0.058). A short Urdu-script utterance generated finite, nonzero 22,050 Hz audio, 2.682 s long in 0.121 s (RTF 0.045). The adapter then independently synthesized both languages from the installed model directories.
- **Prompt-shape checks through the installed backend adapter:** A 3-character English “Hi.” sample yielded 0.343 s WAV; its 0.843 s wall time included the first lazy load, so its RTF of 2.456 is not a steady-state figure. English punctuation/numbers generated 5.926 s audio in 0.383 s (RTF 0.065). A 216-character English paragraph generated 12.066 s in 0.572 s (RTF 0.047). Urdu punctuation/numbers generated 3.352 s in 0.329 s (RTF 0.098). A 75-character Roman Urdu sentence sent explicitly to the Urdu voice generated a 4.563 s waveform in 0.194 s (RTF 0.042), but it was not listened to or rated; this proves only that the phonemizer and model emitted audio, not that Roman Urdu pronunciation is understandable.
- **Authenticated API test:** With a fresh temporary data directory and a process-local bearer token, `/api/v1/voice/status` reported both voices available. Authenticated `/api/v1/voice/synthesize` requests for English and Urdu each returned HTTP 200 `audio/wav`, mono 22,050 Hz PCM, with non-empty frames. Audio was not uploaded outside the local process. API results establish that WAV generation works, not perceptual intelligibility or listener-rated quality.
- **Adapter/UI work:** Existing route is retained. Runtime lazily caches each voice, pre-phonemizes text and passes Unicode codepoints to sherpa 2.0.2, runs generation off the async loop, serializes TTS inference, reports missing/invalid models, and cooperatively cancels via sherpa's generation callback. Voice Home now saves an auto-spoken-reply preference, selects Auto/English/Urdu, speaks successful completed replies only in Voice mode, supports replay and stop, releases object URLs, and maps Core speaking state only to actual audio playback. Full text is retained; replies over the 2,000-character request cap are not truncated and instead receive a visible limit message.
- **Licensing:** sherpa-onnx is Apache-2.0. The upstream `piper-phonemize` repository carries an MIT license, but the installed wheel includes GPL-3.0 text and bundled eSpeak-NG resources; exact distribution obligations need review. The pinned Joe model card does not explicitly license the voice-model artifact. Details are in [voice-tts-license-notice.md](voice-tts-license-notice.md).
- **Not established:** Roman Urdu pronunciation/intelligibility, subjective voice naturalness, mixed-script code-switching quality, number/punctuation/long-paragraph evaluation, GPU inference, peak memory, and manual playback in a launched Tauri WebView. Those need separate measured checks. Text remains in the conversation if synthesis or playback fails.
- **Manual Windows/Tauri playback check still required:** From PowerShell run `cd C:\Users\ZAH\Desktop\RUMMAN\TIA` then `.\scripts\dev.ps1`. In the launched Tauri Voice Home, confirm both local TTS languages are available, leave or enable **Speak replies automatically**, record a short prompt, review it, and choose **Send to chat**. After the Qwen reply finishes, verify the same complete text remains visible while audio plays. Use **Stop speech**, then **Replay latest reply**; switch between English and Urdu script and verify Auto selects the corresponding voice. Turn automatic replies off and repeat to ensure text remains but does not autoplay. Switch to Chat and verify it does not autoplay there. This interactive Tauri check has not yet been performed.
