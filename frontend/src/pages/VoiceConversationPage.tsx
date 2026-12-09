import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, CircleStop, Mic, MicOff, Play, Send, Settings, Square } from "lucide-react";
import { TIACore, type TIACoreState } from "../components/core/TIACore";
import { ApiError, cancelVoiceOperation, getVoiceEngineStatus, synthesizeVoiceText, transcribeVoiceRecording, type VoiceEngineStatus } from "../lib/api";
import type { BackendConnectionState } from "../hooks/useBackendHealth";
import type { Conversation } from "../types/chat";
import { IconButton } from "../components/ui/IconButton";
import { ModeNavigation } from "../components/layout/ModeNavigation";
import { Orb } from "../components/ui/Orb";
import { Badge, type BadgeTone } from "../components/ui/Badge";

const MAX_RECORDING_MS = 60_000;

interface VoiceConversationPageProps {
  conversation: Conversation | null;
  isSending: boolean;
  backendState: BackendConnectionState;
  selectedModel: string | null;
  onSendMessage: (text: string, onSettled: (result: { content: string; error?: unknown }) => void) => void;
  onStopChat: () => void;
  onNavigateChat: () => void;
  onOpenSettings: () => void;
}

function friendlyError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 503) return "A local speech model is unavailable. Check the local voice setup.";
    if (error.status === 413) return "That recording is too large. Try a shorter recording.";
    if (error.status === 415) return "This device produced an audio format TIA cannot read.";
    if (error.status === 400 || error.status === 422) return "TIA could not read the recording or recognize speech. Record a clear clip and try again.";
    if (error.status === 500) return "Local speech recognition failed. Check the model and audio setup, then retry.";
    if (error.status === 401) return "The local TIA session is unavailable. Restart TIA and try again.";
    if (error.code === "network") return "TIA could not reach its local voice service.";
    if (error.code === "timeout") return "The local voice request took too long. Try again.";
  }
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "Microphone access was denied. Allow microphone access for TIA in Windows, then try again.";
  }
  return error instanceof Error ? error.message : "The voice request failed. Try again.";
}

function friendlyTtsError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 503) return "A local speech voice is unavailable. Check the voice setup.";
    if (error.status === 422) return "This response exceeds the local speech request limits.";
    if (error.status === 500) return "The local speech synthesizer could not generate audio.";
    if (error.status === 401) return "The local TIA session is unavailable. Restart TIA and try again.";
    if (error.code === "network") return "TIA could not reach its local speech service.";
    if (error.code === "timeout") return "Local speech generation took too long.";
  }
  return error instanceof Error ? error.message : "Local speech generation failed.";
}

function newOperationId(): string {
  return crypto.randomUUID();
}

export function VoiceConversationPage({
  conversation,
  isSending,
  backendState,
  selectedModel,
  onSendMessage,
  onStopChat,
  onNavigateChat,
  onOpenSettings,
}: VoiceConversationPageProps) {
  const [engineStatus, setEngineStatus] = useState<VoiceEngineStatus | null>(null);
  const [stage, setStage] = useState<"idle" | "listening" | "transcribing" | "review" | "thinking" | "synthesizing" | "speaking" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [transcriptDraft, setTranscriptDraft] = useState("");
  const [transcriptLanguage, setTranscriptLanguage] = useState<string | null>(null);
  const [transcriptDuration, setTranscriptDuration] = useState<number | null>(null);
  const [nearBottom, setNearBottom] = useState(true);
  const [transcriptExpanded, setTranscriptExpanded] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(() => {
    try { return window.localStorage.getItem("tia.voice.autoSpeak") !== "false"; }
    catch (cause) { console.warn("TIA voice: could not read the spoken-reply preference.", cause); return true; }
  });
  const [speechLanguage, setSpeechLanguage] = useState<"auto" | "en" | "ur">("auto");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const recordingRef = useRef(false);
  const startLockRef = useRef(false);
  const captureCancelledRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const operationRef = useRef<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const speechControllerRef = useRef<AbortController | null>(null);
  const speechOperationRef = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const previousMessageCountRef = useRef(0);
  const mountedRef = useRef(false);
  const previousConversationIdRef = useRef(conversation?.id ?? null);

  useEffect(() => {
    const controller = new AbortController();
    void getVoiceEngineStatus({ signal: controller.signal }).then(setEngineStatus).catch((cause: unknown) => {
      if (!(cause instanceof ApiError && cause.code === "aborted")) {
        console.warn("TIA voice: could not load local engine availability.", cause);
        setNotice("Voice engine availability could not be checked. Try again after checking the local backend.");
      }
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem("tia.voice.autoSpeak", String(autoSpeak)); }
    catch (cause) { console.warn("TIA voice: could not save the spoken-reply preference.", cause); }
  }, [autoSpeak]);

  const stopPlayback = useCallback((updateStage = true) => {
    audioRef.current?.pause();
    if (audioRef.current) audioRef.current.currentTime = 0;
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    setAudioUrl(null);
    const operationId = speechOperationRef.current;
    if (operationId) {
      void cancelVoiceOperation(operationId).catch((cause: unknown) => {
        console.warn("TIA voice: failed to request speech cancellation.", cause);
      });
    }
    speechControllerRef.current?.abort();
    speechControllerRef.current = null;
    speechOperationRef.current = null;
    if (updateStage) setStage(isSending ? "thinking" : "idle");
  }, [isSending]);

  useEffect(() => {
    const nextId = conversation?.id ?? null;
    if (previousConversationIdRef.current !== nextId) stopPlayback();
    previousConversationIdRef.current = nextId;
  }, [conversation?.id, stopPlayback]);

  const speakText = async (text: string) => {
    if (text.length > 2_000) {
      setStage("error");
      setError("This assistant reply is longer than the local speech limit. The complete text remains available to read.");
      return;
    }
    const language = speechLanguage === "auto"
      ? (/[\u0600-\u06ff]/u.test(text) ? "ur" : "en")
      : speechLanguage;
    if (!engineStatus?.tts.languages[language]) {
      setStage("error");
      setError(`The local ${language === "ur" ? "Urdu" : "English"} voice is unavailable. Your text reply is still saved.`);
      return;
    }
    stopPlayback(false);
    const operationId = newOperationId();
    const controller = new AbortController();
    speechOperationRef.current = operationId;
    speechControllerRef.current = controller;
    setStage("synthesizing");
    setError(null);
    setNotice("Generating a local spoken reply...");
    try {
      const blob = await synthesizeVoiceText(text, operationId, language, controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      const nextUrl = URL.createObjectURL(blob);
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = nextUrl;
      setAudioUrl(nextUrl);
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      if (controller.signal.aborted || !mountedRef.current || !audioRef.current) return;
      await audioRef.current.play();
    } catch (cause) {
      if (!(cause instanceof ApiError && cause.code === "aborted")) {
        console.warn("TIA voice: local speech synthesis or playback failed.", cause);
        setStage("error");
        setError(`The assistant text is ready, but local speech failed: ${friendlyTtsError(cause)}`);
      }
    } finally {
      if (speechOperationRef.current === operationId) {
        speechOperationRef.current = null;
        speechControllerRef.current = null;
      }
    }
  };

  useEffect(() => {
    if (isSending && stage !== "listening" && stage !== "transcribing") {
      setStage("thinking");
    } else if (!isSending && stage === "thinking") {
      setStage("idle");
    }
  }, [isSending, stage]);

  useEffect(() => {
    const transcript = transcriptRef.current;
    const messageCount = conversation?.messages.length ?? 0;
    if (nearBottomRef.current && transcript) {
      const hasNewMessage = messageCount > previousMessageCountRef.current;
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      transcript.scrollTo({
        top: transcript.scrollHeight,
        behavior: hasNewMessage && !reducedMotion ? "smooth" : "auto",
      });
    }
    previousMessageCountRef.current = messageCount;
  }, [conversation?.id, conversation?.messages.length, conversation?.messages.at(-1)?.content, transcriptExpanded]);

  const releaseMicrophone = useCallback(() => {
    if (recordTimerRef.current !== null) window.clearTimeout(recordTimerRef.current);
    recordTimerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recordingRef.current = false;
  }, []);

  const stopVoice = useCallback(() => {
    stopPlayback();
    captureCancelledRef.current = true;
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.onstop = null;
      recorderRef.current.ondataavailable = null;
      recorderRef.current.stop();
    }
    chunksRef.current = [];
    releaseMicrophone();
    const operationId = operationRef.current;
    if (operationId && controllerRef.current) {
      void cancelVoiceOperation(operationId).catch((cause: unknown) => {
        console.warn("TIA voice: failed to request local operation cancellation.", cause);
      });
      controllerRef.current.abort();
    }
    operationRef.current = null;
    controllerRef.current = null;
    setStage("idle");
  }, [releaseMicrophone, stopPlayback]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        stopVoice();
        if (isSending) onStopChat();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isSending, onStopChat, stopVoice]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      releaseMicrophone();
      if (recorderRef.current?.state === "recording") {
        recorderRef.current.onstop = null;
        recorderRef.current.ondataavailable = null;
        recorderRef.current.stop();
      }
      chunksRef.current = [];
      controllerRef.current?.abort();
      if (operationRef.current) {
        void cancelVoiceOperation(operationRef.current).catch((cause: unknown) => {
          console.warn("TIA voice: failed to cancel a request while leaving voice mode.", cause);
        });
      }
      audioRef.current?.pause();
      speechControllerRef.current?.abort();
      if (speechOperationRef.current) {
        void cancelVoiceOperation(speechOperationRef.current).catch((cause: unknown) => {
          console.warn("TIA voice: failed to cancel speech while leaving voice mode.", cause);
        });
      }
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    };
  }, [releaseMicrophone]);

  const transcribeRecording = async (blob: Blob) => {
    if (!blob.size) {
      setStage("error");
      setError("No audio was captured. Check the microphone and try again.");
      return;
    }
    const operationId = newOperationId();
    const controller = new AbortController();
    operationRef.current = operationId;
    controllerRef.current = controller;
    setStage("transcribing");
    setError(null);
    setNotice(null);
    try {
      const transcript = await transcribeVoiceRecording(blob, operationId, controller.signal);
      if (controller.signal.aborted) return;
      const text = transcript.text.trim();
      if (!text) {
        setStage("idle");
        setNotice("No speech was recognized. Try speaking a little closer to the microphone.");
        return;
      }
      setTranscriptDraft(text);
      setTranscriptLanguage(transcript.language);
      setTranscriptDuration(transcript.processing_duration_ms);
      setStage("review");
    } catch (cause) {
      if (!(cause instanceof ApiError && cause.code === "aborted")) {
        setStage("error");
        setError(friendlyError(cause));
      }
    } finally {
      if (operationRef.current === operationId) {
        operationRef.current = null;
        controllerRef.current = null;
      }
    }
  };

  const submitTranscript = async () => {
    const text = transcriptDraft.trim();
    if (!text || isSending) return;
    stopPlayback(false);
    setStage("thinking");
    setError(null);
    setNotice(null);
    try {
      let assistantReply = "";
      await new Promise<void>((resolve, reject) => {
        onSendMessage(text, (result) => {
          if (result.error) reject(result.error);
          else { assistantReply = result.content; resolve(); }
        });
      });
      setTranscriptDraft("");
      setTranscriptLanguage(null);
      setTranscriptDuration(null);
      setStage("idle");
      if (autoSpeak && assistantReply.trim()) await speakText(assistantReply);
    } catch (cause) {
      setStage("error");
      setError(`The reviewed transcript could not be sent: ${friendlyError(cause)}`);
    }
  };

  const startRecording = async () => {
    if (startLockRef.current || recordingRef.current || (stage !== "idle" && stage !== "error" && stage !== "review")) return;
    if (!engineStatus?.stt.available) {
      setStage("error");
      setError("Local speech recognition is unavailable. Check the voice setup diagnostics.");
      return;
    }
    startLockRef.current = true;
    captureCancelledRef.current = false;
    setError(null);
    setNotice(null);
    setTranscriptDraft("");
    setTranscriptLanguage(null);
    setTranscriptDuration(null);
    stopPlayback();
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        throw new Error("Microphone recording is not available in this Tauri WebView.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current || captureCancelledRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const mimeType = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"]
        .find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        recorder.onstop = null;
        recorder.ondataavailable = null;
        recorderRef.current = null;
        chunksRef.current = [];
        releaseMicrophone();
        setStage("error");
        setError("Microphone recording failed. Check the selected Windows input device and try again.");
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        chunksRef.current = [];
        recorder.onstop = null;
        recorder.ondataavailable = null;
        recorderRef.current = null;
        releaseMicrophone();
        void transcribeRecording(blob);
      };
      recorder.start(250);
      recordingRef.current = true;
      setStage("listening");
      recordTimerRef.current = window.setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, MAX_RECORDING_MS);
    } catch (cause) {
      releaseMicrophone();
      if (!mountedRef.current || captureCancelledRef.current) return;
      setStage("error");
      setError(friendlyError(cause));
    } finally {
      startLockRef.current = false;
    }
  };

  const stopRecording = () => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  };

  const navigateChat = () => {
    stopVoice();
    onNavigateChat();
  };

  const coreState: TIACoreState = stage === "listening" ? "listening"
    : stage === "speaking" ? "speaking"
    : stage === "thinking" || stage === "transcribing" || stage === "synthesizing" ? "thinking"
        : stage === "error" ? "error" : "idle";
  const statusLabel = stage === "listening" ? "Listening..."
    : stage === "transcribing" ? "Transcribing locally..."
    : stage === "thinking" ? "Sending to your conversation..."
      : stage === "synthesizing" ? "Preparing a spoken reply..."
        : stage === "speaking" ? "Speaking..."
      : stage === "review" ? "Review transcript"
            : stage === "error" && error?.toLowerCase().includes("microphone") ? "Microphone unavailable"
              : stage === "error" ? "Voice needs attention"
                : !engineStatus && backendState === "offline" ? "Local voice service unavailable"
                  : !engineStatus ? "Checking local voice..."
                    : !engineStatus.stt.available ? "Voice setup needed"
                      : "Ready to talk";
  const messageCount = conversation?.messages.length ?? 0;
  const latestMessages = (conversation?.messages ?? []).slice(-6);
  const latestAssistantReply = [...(conversation?.messages ?? [])].reverse().find((message) => message.role === "assistant" && message.completed !== false && message.content.trim());
  const listeningAvailable = engineStatus?.stt.available === true;
  const micDisabled = !listeningAvailable || !engineStatus || (stage !== "idle" && stage !== "error" && stage !== "review" && stage !== "listening");
  const stateHint = !engineStatus && backendState === "offline"
    ? "TIA's local backend is offline. Chat and local voice are unavailable until it reconnects."
    : !engineStatus
      ? "Checking local speech components..."
    : !engineStatus.stt.available
      ? "Local speech recognition needs configuration. You can still switch to Chat."
      : "Press the microphone to record. Review the local transcript before sending it to your current conversation.";
  const canStop = stage === "transcribing" || stage === "thinking" || stage === "synthesizing" || stage === "speaking" || isSending;
  const micLabel = stage === "listening"
    ? "Stop recording"
    : listeningAvailable
      ? "Start voice recording"
      : "Microphone unavailable. Local speech recognition needs configuration.";

  const backendTone: BadgeTone = backendState === "online" ? "success" : backendState === "offline" ? "error" : "neutral";
  const backendLabel = backendState === "online" ? "Connected" : backendState === "offline" ? "Backend offline" : "Connecting";

  return (
    <main className="relative flex h-full min-h-0 flex-col overflow-hidden bg-abyss text-ink">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_43%,var(--tia-accent-glow),transparent_53%)] opacity-50" />
      <header className="relative z-10 flex min-h-16 items-center gap-3 border-b border-hairline/70 px-4 sm:px-7">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <Orb size={32} />
          <div className="min-w-0">
            <p className="text-sm font-semibold tracking-wide">TIA</p>
            <p className="truncate text-[10px] text-faint">{conversation?.title || "Personal AI companion"}</p>
          </div>
        </div>
        <ModeNavigation mode="voice" onNavigateVoice={() => undefined} onNavigateChat={navigateChat} />
        <Badge tone={backendTone} className="hidden shrink-0 whitespace-nowrap md:inline-flex">
          <span className={`h-1.5 w-1.5 rounded-full ${backendState === "online" ? "bg-success" : backendState === "offline" ? "bg-error" : "bg-faint"}`} aria-hidden="true" />
          {backendLabel}
        </Badge>
        {selectedModel && <Badge tone="neutral" className="hidden max-w-36 shrink-0 truncate lg:inline-flex" title={`Selected local model: ${selectedModel}`}>{selectedModel}</Badge>}
        <IconButton label="Open Settings" title="Settings" onClick={onOpenSettings} icon={<Settings size={17} aria-hidden="true" />} />
      </header>

      <div className="relative z-0 flex min-h-0 flex-1 flex-col items-center px-4 pb-4 pt-3 sm:px-8 sm:pt-5">
        <section aria-label="Voice assistant status" className="flex min-h-0 w-full flex-1 flex-col items-center">
          <p className="shrink-0 text-[10px] font-medium uppercase tracking-[0.22em] text-accent-text/80 sm:text-[11px]">Your space, your assistant</p>
          <div className="tia-core-stage">
            <TIACore state={coreState} size="100%" label={`TIA Core, ${statusLabel}`} className="max-h-full max-w-full" />
          </div>
          <div className="flex shrink-0 flex-col items-center">
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Hello, I'm TIA</h1>
            <h2 className={`mt-1 text-sm font-medium tracking-tight sm:text-base ${!listeningAvailable && stage === "idle" ? "text-warning" : "text-ink"}`} aria-live="polite">{statusLabel}</h2>
            <p className="mt-1 max-w-xl px-3 text-center text-[11px] leading-4 text-muted sm:text-xs">{stateHint}</p>
          </div>

          {transcriptLanguage !== null && <section aria-label="Review recognized speech" className="mt-2 w-full max-w-2xl shrink-0 rounded-xl border border-accent/20 bg-surface/75 p-3 shadow-surface">
            <div className="mb-2 flex items-center justify-between gap-3">
              <label htmlFor="voice-transcript-draft" className="text-xs font-semibold text-ink">Review transcript{transcriptLanguage ? ` · ${transcriptLanguage}` : ""}</label>
              <span className="text-[10px] text-faint">{transcriptDuration === null ? "Local transcription" : `${transcriptDuration} ms`}</span>
            </div>
            <textarea
              id="voice-transcript-draft"
              value={transcriptDraft}
              onChange={(event) => setTranscriptDraft(event.currentTarget.value)}
              rows={Math.min(5, Math.max(2, transcriptDraft.split("\n").length + 1))}
              maxLength={20_000}
              className="w-full resize-y rounded-lg border border-hairline bg-abyss/70 px-3 py-2 text-sm leading-6 text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-describedby="voice-transcript-meta"
            />
            <div className="mt-2 flex items-center justify-between gap-3" id="voice-transcript-meta">
              <p className="text-[10px] text-muted">Edit any recognition mistakes before sending.</p>
              <button type="button" disabled={!transcriptDraft.trim() || isSending} onClick={() => void submitTranscript()} className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-accent px-3 text-xs font-semibold text-abyss transition-colors hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-50">
                <Send size={14} aria-hidden="true" /> Send to chat
              </button>
            </div>
          </section>}

          {messageCount > 0 && <div className="mt-1 w-full max-w-4xl shrink-0">
            <div className="mb-1 flex items-center justify-between px-1">
              <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-faint">Recent conversation · {messageCount}</p>
              <button
                type="button"
                aria-expanded={transcriptExpanded}
                aria-controls="voice-transcript"
                onClick={() => setTranscriptExpanded((expanded) => !expanded)}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted transition-colors hover:bg-raised/70 hover:text-ink focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                {transcriptExpanded ? "Collapse" : "Expand"}
                {transcriptExpanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
              </button>
            </div>
            <section
              id="voice-transcript"
              ref={transcriptRef}
              aria-label="Recent conversation messages"
              className={`flex w-full flex-col gap-2 overflow-y-auto overscroll-contain px-1 py-1 transition-[max-height] duration-normal ease-standard ${transcriptExpanded ? "max-h-[28vh] sm:max-h-[34vh]" : "max-h-[9vh] sm:max-h-[12vh]"}`}
              onScroll={(event) => {
                const element = event.currentTarget;
                const nextNearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 64;
                nearBottomRef.current = nextNearBottom;
                setNearBottom(nextNearBottom);
              }}
            >
              {latestMessages.map((message) => (
                <div key={message.id} className={`w-fit max-w-[92%] rounded-2xl px-3.5 py-2.5 text-sm leading-5 sm:max-w-[82%] ${message.role === "user" ? "ml-auto rounded-br-md border border-accent/15 bg-accent/10 text-ink" : "mr-auto rounded-bl-md border border-hairline/70 bg-surface/80 text-ink"}`}>
                  <p className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">{message.role === "user" ? "You" : "TIA"}</p>
                  <p className="whitespace-pre-wrap break-words">{message.content || (message.completed === false ? "..." : "")}</p>
                </div>
              ))}
              {!nearBottom && latestMessages.length > 0 && (
                <button type="button" className="sticky bottom-1 self-center rounded-full border border-hairline bg-raised px-3 py-1 text-xs text-muted shadow-surface" onClick={() => {
                  if (transcriptRef.current) transcriptRef.current.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
                  nearBottomRef.current = true;
                  setNearBottom(true);
                }}>Latest message</button>
              )}
            </section>
          </div>}
        </section>

        {(error || notice) && <p role={error ? "alert" : "status"} className={`mb-2 max-w-2xl rounded-lg px-3 py-2 text-center text-xs ${error ? "border border-error/30 bg-error/10 text-error" : "text-muted"}`}>{error ?? notice}</p>}

        <div className="flex w-full max-w-2xl flex-wrap items-center justify-center gap-3 text-xs text-muted">
          <label className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-hairline bg-surface/70 px-3">
            <input type="checkbox" checked={autoSpeak} onChange={(event) => setAutoSpeak(event.currentTarget.checked)} disabled={!engineStatus?.tts.available} className="accent-accent" />
            Speak replies automatically
          </label>
          <label className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-hairline bg-surface/70 px-3">
            Reply voice
            <select aria-label="Reply voice language" value={speechLanguage} onChange={(event) => setSpeechLanguage(event.currentTarget.value as "auto" | "en" | "ur")} className="bg-transparent text-ink outline-none">
              <option value="auto">Auto</option>
              <option value="en" disabled={!engineStatus?.tts.languages.en}>English</option>
              <option value="ur" disabled={!engineStatus?.tts.languages.ur}>Urdu</option>
            </select>
          </label>
          <button type="button" disabled={!latestAssistantReply || !engineStatus?.tts.available} onClick={() => latestAssistantReply && void speakText(latestAssistantReply.content)} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-hairline bg-surface/70 px-3 text-ink hover:bg-raised disabled:cursor-not-allowed disabled:opacity-50">
            <Play size={14} aria-hidden="true" /> Replay latest reply
          </button>
          {(stage === "speaking" || stage === "synthesizing") && <button type="button" onClick={() => stopPlayback()} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-hairline bg-surface/70 px-3 text-ink hover:bg-raised">
            <Square size={14} aria-hidden="true" /> Stop speech
          </button>}
          {audioUrl && <audio ref={audioRef} controls src={audioUrl} aria-label="TIA spoken reply" onPlay={() => { setStage("speaking"); setNotice("TIA is speaking."); }} onEnded={() => { setStage("idle"); setNotice("Playback complete."); }} onPause={() => { if (stage === "speaking") setStage("idle"); }} className="h-9 max-w-full" />}
        </div>
        <p className="max-w-2xl text-center text-[10px] leading-4 text-faint">Auto chooses Urdu for Urdu-script text and English for Latin-script text. Roman Urdu is not transliterated or quality-verified; choose Urdu manually to try it.</p>

        <footer className="relative flex w-full shrink-0 flex-col items-center gap-3 border-t border-hairline/60 pt-4 sm:pt-5">
          <div className="flex min-h-[76px] items-center justify-center gap-3 rounded-full border border-hairline/70 bg-surface/55 px-3 py-2 shadow-surface sm:min-h-[88px] sm:gap-4 sm:px-4">
            {canStop && <IconButton
              label="Stop voice processing"
              title="Stop voice processing (Escape)"
              onClick={() => {
                stopVoice();
                if (isSending) onStopChat();
              }}
              variant="subtle"
              className="h-10 w-10 rounded-full"
              icon={<CircleStop size={16} />}
            />}
            <button
              type="button"
              disabled={micDisabled}
              onClick={stage === "listening" ? stopRecording : () => void startRecording()}
              aria-label={micLabel}
              aria-pressed={stage === "listening"}
              title={micLabel}
              className={`relative flex h-[68px] w-[68px] items-center justify-center rounded-full border shadow-focus transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-4 focus-visible:ring-offset-abyss disabled:cursor-not-allowed sm:h-[80px] sm:w-[80px] ${stage === "listening" ? "border-error/50 bg-error/15 text-error shadow-[0_0_36px_color-mix(in_srgb,var(--tia-error)_25%,transparent)]" : micDisabled ? "border-hairline bg-raised/60 text-faint shadow-none" : "border-accent/50 bg-accent/15 text-accent-text hover:bg-accent/25 hover:shadow-focus"}`}
            >
              {stage === "listening" ? <CircleStop size={26} /> : listeningAvailable ? <Mic size={27} /> : <MicOff size={26} />}
            </button>
          </div>
          <p className="text-center text-[11px] text-faint" aria-live="polite">{stage === "listening"
            ? "Tap to stop recording · up to 60 seconds"
            : !engineStatus
              ? "Checking local voice availability..."
              : !listeningAvailable
                ? "Microphone unavailable · switch to Chat while speech setup is pending"
                : canStop
                  ? "Escape stops voice processing"
                  : stage === "review"
                    ? "Transcript is editable · send it when ready"
                    : "Start listening"}</p>
        </footer>
      </div>
    </main>
  );
}
