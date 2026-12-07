import { useCallback, useEffect, useRef, useState } from "react";
import { AudioLines, ChevronDown, ChevronUp, CircleStop, Mic, MicOff, Settings, Square, Waves } from "lucide-react";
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
    if (error.status === 401) return "The local TIA session is unavailable. Restart TIA and try again.";
    if (error.code === "network") return "TIA could not reach its local voice service.";
    if (error.code === "timeout") return "The local voice request took too long. Try again.";
  }
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "Microphone access was denied. Allow microphone access for TIA in Windows, then try again.";
  }
  return error instanceof Error ? error.message : "The voice request failed. Try again.";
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
  const [stage, setStage] = useState<"idle" | "listening" | "transcribing" | "thinking" | "synthesizing" | "speaking" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [nearBottom, setNearBottom] = useState(true);
  const [transcriptExpanded, setTranscriptExpanded] = useState(false);
  const recordingRef = useRef(false);
  const startLockRef = useRef(false);
  const captureCancelledRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const operationRef = useRef<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const previousMessageCountRef = useRef(0);
  const mountedRef = useRef(false);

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
    if (isSending && stage !== "listening" && stage !== "transcribing" && stage !== "synthesizing" && stage !== "speaking") {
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

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !audioUrl) return;
    void audio.play().catch((cause: unknown) => {
      setStage("error");
      setError(`Speech was generated but could not be played: ${friendlyError(cause)}`);
    });
  }, [audioUrl]);

  const releaseMicrophone = useCallback(() => {
    if (recordTimerRef.current !== null) window.clearTimeout(recordTimerRef.current);
    recordTimerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recordingRef.current = false;
  }, []);

  const stopVoice = useCallback(() => {
    captureCancelledRef.current = true;
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    releaseMicrophone();
    audioRef.current?.pause();
    if (audioRef.current) audioRef.current.currentTime = 0;
    const operationId = operationRef.current;
    if (operationId && controllerRef.current) {
      void cancelVoiceOperation(operationId).catch((cause: unknown) => {
        console.warn("TIA voice: failed to request local operation cancellation.", cause);
      });
      controllerRef.current.abort();
    }
    operationRef.current = null;
    controllerRef.current = null;
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    setAudioUrl(null);
    setStage("idle");
  }, [releaseMicrophone]);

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
      controllerRef.current?.abort();
      if (operationRef.current) {
        void cancelVoiceOperation(operationRef.current).catch((cause: unknown) => {
          console.warn("TIA voice: failed to cancel a request while leaving voice mode.", cause);
        });
      }
      audioRef.current?.pause();
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    };
  }, [releaseMicrophone]);

  const synthesizeResponse = async (text: string, language: "en" | "ur") => {
    if (text.length > 500) {
      setStage("idle");
      setNotice("Your full reply is saved in the conversation. Local speech output is limited to 500 characters per request.");
      return;
    }
    if (!engineStatus?.tts.languages[language]) {
      setStage("idle");
      setNotice(language === "ur"
        ? "Your reply is in the conversation. Urdu speech output is not configured yet."
        : "Your reply is in the conversation. English speech output is not configured yet.");
      return;
    }
    const operationId = newOperationId();
    const controller = new AbortController();
    operationRef.current = operationId;
    controllerRef.current = controller;
    setStage("synthesizing");
    setNotice(null);
    try {
      const blob = await synthesizeVoiceText(text, operationId, language, controller.signal);
      if (controller.signal.aborted) return;
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      setStage("speaking");
      setAudioUrl(url);
    } catch (cause) {
      if (!(cause instanceof ApiError && cause.code === "aborted")) {
        setStage("error");
        setError(`Your reply is saved in the conversation, but local speech output failed: ${friendlyError(cause)}`);
      }
    } finally {
      if (operationRef.current === operationId) {
        operationRef.current = null;
        controllerRef.current = null;
      }
    }
  };

  const transcribeAndReply = async (blob: Blob) => {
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
      setStage("thinking");
      const responseText = await new Promise<string>((resolve, reject) => {
        onSendMessage(text, (result) => {
          if (result.error) reject(result.error);
          else resolve(result.content);
        });
      });
      if (controller.signal.aborted || !responseText.trim()) return;
      await synthesizeResponse(responseText, transcript.language.toLowerCase().startsWith("ur") ? "ur" : "en");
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

  const startRecording = async () => {
    if (startLockRef.current || recordingRef.current || (stage !== "idle" && stage !== "error")) return;
    if (!engineStatus?.stt.available) {
      setStage("error");
      setError("Local speech recognition is unavailable. Check the voice setup diagnostics.");
      return;
    }
    startLockRef.current = true;
    captureCancelledRef.current = false;
    setError(null);
    setNotice(null);
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    setAudioUrl(null);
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
        releaseMicrophone();
        setStage("error");
        setError("Microphone recording failed. Check the selected Windows input device and try again.");
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        chunksRef.current = [];
        releaseMicrophone();
        void transcribeAndReply(blob);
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
    : stage === "thinking" || stage === "transcribing" || stage === "synthesizing" ? "thinking"
      : stage === "speaking" ? "speaking"
        : stage === "error" ? "error" : "idle";
  const statusLabel = stage === "listening" ? "Listening..."
    : stage === "transcribing" ? "Transcribing locally..."
      : stage === "thinking" ? "Thinking..."
        : stage === "synthesizing" ? "Preparing local speech..."
          : stage === "speaking" ? "TIA is speaking..."
            : stage === "error" && error?.toLowerCase().includes("microphone") ? "Microphone unavailable"
              : stage === "error" ? "Voice needs attention"
                : !engineStatus && backendState === "offline" ? "Local voice service unavailable"
                  : !engineStatus ? "Checking local voice..."
                    : !engineStatus.stt.available ? "Voice setup needed"
                      : "Ready to talk";
  const messageCount = conversation?.messages.length ?? 0;
  const latestMessages = (conversation?.messages ?? []).slice(-6);
  const listeningAvailable = engineStatus?.stt.available === true;
  const micDisabled = !listeningAvailable || !engineStatus || (stage !== "idle" && stage !== "error");
  const stateHint = !engineStatus && backendState === "offline"
    ? "TIA's local backend is offline. Chat and local voice are unavailable until it reconnects."
    : !engineStatus
      ? "Checking local speech components..."
    : !engineStatus.stt.available
      ? "Local speech recognition needs configuration. You can still switch to Chat."
      : "Press the microphone to speak. TIA will transcribe and reply using your current chat.";
  const coreSize = transcriptExpanded
    ? "clamp(145px, min(26vw, 30vh), 300px)"
    : "clamp(180px, min(38vw, 44vh), 380px)";
  const canStop = stage === "transcribing" || stage === "thinking" || stage === "synthesizing" || stage === "speaking" || isSending;
  const micLabel = stage === "listening"
    ? "Stop recording and send"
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
          <div className="relative flex min-h-0 w-full flex-1 flex-col items-center justify-center overflow-visible">
            <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.22em] text-accent-text/80 sm:text-[11px]">Your space, your assistant</p>
            <TIACore state={coreState} size={coreSize} label={`TIA Core, ${statusLabel}`} className="max-h-full max-w-full" />
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Hello, I'm TIA</h1>
            <h2 className={`mt-1 text-sm font-medium tracking-tight sm:text-base ${!listeningAvailable && stage === "idle" ? "text-warning" : "text-ink"}`} aria-live="polite">{statusLabel}</h2>
            <p className="mt-1 max-w-xl px-3 text-center text-[11px] leading-4 text-muted sm:text-xs">{stateHint}</p>
          </div>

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

        <footer className="relative flex w-full shrink-0 flex-col items-center gap-3 border-t border-hairline/60 pt-4 sm:pt-5">
          <div className="flex min-h-[76px] items-center justify-center gap-3 rounded-full border border-hairline/70 bg-surface/55 px-3 py-2 shadow-surface sm:min-h-[88px] sm:gap-4 sm:px-4">
            {canStop && <IconButton
              label="Stop voice processing or playback"
              title="Stop voice processing or playback (Escape)"
              onClick={() => {
                stopVoice();
                if (isSending) onStopChat();
              }}
              variant="subtle"
              className="h-10 w-10 rounded-full"
              icon={stage === "speaking" ? <Square size={15} /> : <Waves size={16} />}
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
            ? "Tap to stop and send · up to 60 seconds"
            : !engineStatus
              ? "Checking local voice availability..."
              : !listeningAvailable
                ? "Microphone unavailable · switch to Chat while speech setup is pending"
                : canStop
                  ? "Escape stops voice processing or playback"
                  : "Press to speak · Escape stops voice or response"}</p>
        </footer>
        <audio ref={audioRef} src={audioUrl ?? undefined} className="hidden" onPlay={() => setStage("speaking")} onEnded={() => {
          setStage("idle");
          setNotice("Reply complete. Press the microphone when you're ready to speak again.");
        }} onError={() => {
          if (audioUrl) {
            setStage("error");
            setError("TIA generated speech, but this audio could not be played.");
          }
        }} />
        <span className="sr-only"><AudioLines aria-hidden="true" /> Voice responses use local speech synthesis when the matching model is configured.</span>
      </div>
    </main>
  );
}
