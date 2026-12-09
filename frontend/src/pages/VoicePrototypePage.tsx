import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, AudioLines, CircleStop, Mic, Play, RefreshCw, Square } from "lucide-react";
import { ApiError, cancelVoiceOperation, getVoiceEngineStatus, synthesizeVoiceText, transcribeVoiceRecording, type VoiceEngineStatus } from "../lib/api";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Textarea } from "../components/ui/Textarea";

const MAX_RECORDING_MS = 60_000;

function messageFor(error: unknown): string {
  if (error instanceof ApiError && error.status === 503) {
    return "Voice engine unavailable. Install the optional voice packages and configure local model folders.";
  }
  if (error instanceof ApiError && error.status === 413) return "Recording is too large (15 MiB maximum).";
  if (error instanceof ApiError && error.status === 415) return "This browser produced an unsupported audio format.";
  if (error instanceof ApiError && error.status === 401) return "The local API session is not authenticated. Restart TIA from its desktop launcher.";
  return error instanceof Error ? error.message : "The voice request failed.";
}

function newOperationId(): string {
  return crypto.randomUUID();
}

interface VoiceDiagnosticsPageProps {
  onBack: () => void;
}

export function VoiceDiagnosticsPage({ onBack }: VoiceDiagnosticsPageProps) {
  const [status, setStatus] = useState<VoiceEngineStatus | null>(null);
  const [transcript, setTranscript] = useState("");
  const [speechText, setSpeechText] = useState("Hello, this is a local TIA voice test.");
  const [speechLanguage, setSpeechLanguage] = useState<"en" | "ur">("en");
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState<"stt" | "tts" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const operationRef = useRef<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const recordTimerRef = useRef<number | null>(null);

  const refreshStatus = useCallback(async () => {
    setError(null);
    try {
      setStatus(await getVoiceEngineStatus());
    } catch (cause) {
      setError(messageFor(cause));
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    return () => {
      if (recordTimerRef.current !== null) window.clearTimeout(recordTimerRef.current);
      if (recorderRef.current?.state === "recording") {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      controllerRef.current?.abort();
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    };
  }, [refreshStatus]);

  const releaseMicrophone = () => {
    if (recordTimerRef.current !== null) window.clearTimeout(recordTimerRef.current);
    recordTimerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  const transcribeBlob = async (blob: Blob) => {
    if (!blob.size) {
      setError("No audio was captured. Check the microphone and try again.");
      return;
    }
    const operationId = newOperationId();
    const controller = new AbortController();
    operationRef.current = operationId;
    controllerRef.current = controller;
    setBusy("stt");
    setError(null);
    setNotice("Transcribing locally…");
    try {
      const result = await transcribeVoiceRecording(blob, operationId, controller.signal);
      setTranscript(result.text);
      setNotice(`Transcription complete · detected ${result.language}`);
    } catch (cause) {
      if (!(cause instanceof ApiError && cause.code === "aborted")) setError(messageFor(cause));
      setNotice(null);
    } finally {
      operationRef.current = null;
      controllerRef.current = null;
      setBusy(null);
    }
  };

  const startRecording = async () => {
    setError(null);
    setNotice(null);
    audioRef.current?.pause();
    if (audioRef.current) audioRef.current.currentTime = 0;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Microphone recording is not available in this WebView/browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferred = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        setError("The microphone recording failed.");
        releaseMicrophone();
        setRecording(false);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        chunksRef.current = [];
        releaseMicrophone();
        setRecording(false);
        void transcribeBlob(blob);
      };
      recorder.start(250);
      setRecording(true);
      setNotice("Recording · maximum 60 seconds");
      recordTimerRef.current = window.setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, MAX_RECORDING_MS);
    } catch (cause) {
      releaseMicrophone();
      setError(cause instanceof DOMException && cause.name === "NotAllowedError"
        ? "Microphone permission was denied. Allow microphone access for TIA in Windows and try again."
        : messageFor(cause));
    }
  };

  const stopRecording = () => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  };

  const playSpeech = async () => {
    audioRef.current?.pause();
    if (audioRef.current) audioRef.current.currentTime = 0;
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    setAudioUrl(null);
    const operationId = newOperationId();
    const controller = new AbortController();
    operationRef.current = operationId;
    controllerRef.current = controller;
    setBusy("tts");
    setError(null);
    setNotice("Generating speech locally…");
    try {
      const blob = await synthesizeVoiceText(speechText, operationId, speechLanguage, controller.signal);
      const nextUrl = URL.createObjectURL(blob);
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = nextUrl;
      setAudioUrl(nextUrl);
      setNotice("Speech generated locally. Playing audio.");
      window.setTimeout(() => {
        void audioRef.current?.play().catch((cause: unknown) => setError(messageFor(cause)));
      }, 0);
    } catch (cause) {
      if (!(cause instanceof ApiError && cause.code === "aborted")) setError(messageFor(cause));
      setNotice(null);
    } finally {
      operationRef.current = null;
      controllerRef.current = null;
      setBusy(null);
    }
  };

  const stopSpeech = async () => {
    audioRef.current?.pause();
    if (audioRef.current) audioRef.current.currentTime = 0;
    const operationId = operationRef.current;
    if (operationId && controllerRef.current) {
      try {
        await cancelVoiceOperation(operationId);
      } catch (cause) {
        console.warn("TIA voice: failed to request operation cancellation.", cause);
      }
      controllerRef.current.abort();
    }
    if (busy === "tts") setNotice("Audio stopped. Active local inference may finish in the backend before it can be cancelled.");
  };

  return (
    <main className="min-h-screen bg-canvas px-5 py-8 text-ink sm:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-2 text-sm text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><ArrowLeft size={16} /> Back to voice conversation</button>
            <h1 className="text-2xl font-semibold">Voice engine diagnostics</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">A separate development test page. Audio stays in this app and is sent only to the authenticated local backend; nothing is added to chat history.</p>
          </div>
          <Button onClick={() => void refreshStatus()} aria-label="Refresh voice engine status"><RefreshCw size={16} /> Check engines</Button>
        </header>

        {error && <p role="alert" className="rounded-lg border border-error/30 bg-error/10 px-4 py-3 text-sm text-error">{error}</p>}
        {notice && <p aria-live="polite" className="rounded-lg border border-hairline bg-surface px-4 py-3 text-sm text-muted">{notice}</p>}

        <section aria-label="Voice engine status" className="grid gap-3 sm:grid-cols-2">
          {[{ label: "Speech recognition", engine: status?.stt }, { label: "Speech synthesis", engine: status?.tts }].map(({ label, engine }) => (
            <Card key={label} className="bg-surface p-4">
              <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
              <p className="mt-2 font-medium">{engine?.engine ?? "Checking…"}</p>
              <p className={engine?.available ? "mt-1 text-sm text-success" : "mt-1 text-sm text-warning"}>
                {engine ? engine.available ? `Ready · ${engine.model}` : "Unavailable · local package/model not configured" : "Status unavailable"}
              </p>
            </Card>
          ))}
        </section>

        <Card className="space-y-4 bg-sidebar p-5">
          <div className="flex items-center gap-2"><Mic size={18} className="text-accent-text" /><h2 className="font-semibold">Record and transcribe</h2></div>
          <p className="text-sm text-muted">Push to record up to 60 seconds. English, Urdu, and code-switching are experimental; review and edit every transcript before using it.</p>
          <div className="flex flex-wrap gap-3">
            {!recording ? <Button variant="accent" disabled={busy !== null} onClick={() => void startRecording()}><Mic size={16} /> Start recording</Button> : <Button variant="danger" onClick={stopRecording}><CircleStop size={16} /> Stop and transcribe</Button>}
            {busy === "stt" && <Button variant="subtle" onClick={() => void stopSpeech()}><Square size={15} /> Cancel transcription</Button>}
          </div>
          <label className="block text-sm font-medium" htmlFor="voice-transcript">Editable transcript</label>
          <Textarea id="voice-transcript" value={transcript} onChange={(event) => setTranscript(event.target.value)} rows={5} maxLength={10_000} placeholder="Recognized text appears here for review…" className="w-full resize-y" />
        </Card>

        <Card className="space-y-4 bg-sidebar p-5">
          <div className="flex items-center gap-2"><AudioLines size={18} className="text-accent-text" /><h2 className="font-semibold">Generate and play speech</h2></div>
          <p className="text-sm text-muted">Type English or Urdu script to test the locally configured voice. Roman Urdu pronunciation is not assumed.</p>
          <label className="block text-sm font-medium" htmlFor="voice-tts-text">Text to speak</label>
          <label className="block text-sm font-medium" htmlFor="voice-tts-language">Voice language</label>
          <select id="voice-tts-language" value={speechLanguage} onChange={(event) => setSpeechLanguage(event.target.value as "en" | "ur")} className="min-h-10 rounded-lg border border-hairline bg-surface px-3 text-sm text-ink focus:border-focus-ring focus:outline-none">
            <option value="en" disabled={!status?.tts.languages.en}>English {!status?.tts.languages.en ? "(model unavailable)" : ""}</option>
            <option value="ur" disabled={!status?.tts.languages.ur}>Urdu {!status?.tts.languages.ur ? "(model unavailable)" : ""}</option>
          </select>
          <Textarea id="voice-tts-text" value={speechText} onChange={(event) => setSpeechText(event.target.value)} rows={4} maxLength={2_000} className="w-full resize-y" />
          <div className="flex flex-wrap gap-3">
            <Button variant="accent" disabled={busy !== null || recording || !speechText.trim()} onClick={() => void playSpeech()}><Play size={16} /> Generate and play</Button>
            <Button variant="subtle" onClick={() => void stopSpeech()}><Square size={15} /> Stop playback / request cancel</Button>
          </div>
          {audioUrl && <audio ref={audioRef} controls src={audioUrl} className="w-full" onEnded={() => setNotice("Playback complete.")} />}
        </Card>

        <p className="text-xs leading-5 text-muted">Prototype only. It does not submit transcripts to chat or save recordings. TTS inference cannot currently be interrupted inside the native engine; Stop halts playback and requests best-effort operation cancellation.</p>
      </div>
    </main>
  );
}
