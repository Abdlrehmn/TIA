import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiError, getVoiceEngineStatus, synthesizeVoiceText, transcribeVoiceRecording } from "../lib/api";
import { VoiceConversationPage } from "./VoiceConversationPage";

vi.mock("../lib/api", () => ({
  ApiError: class extends Error {
    constructor(public readonly code: string, message: string, public readonly status?: number) {
      super(message);
      this.name = "ApiError";
    }
  },
  cancelVoiceOperation: vi.fn().mockResolvedValue(false),
  getVoiceEngineStatus: vi.fn(),
  synthesizeVoiceText: vi.fn(),
  transcribeVoiceRecording: vi.fn(),
}));

vi.mock("../components/core/TIACore", () => ({ TIACore: () => null }));
vi.mock("../components/layout/ModeNavigation", () => ({ ModeNavigation: () => null }));
vi.mock("../components/ui/Orb", () => ({ Orb: () => null }));

const engineStatus = {
  stt: { available: true, engine: "faster-whisper", model: "small" },
  tts: { available: true, engine: "sherpa-onnx VITS", model: "Joe / Fasih", languages: { en: true, ur: true } },
  detail: "mocked test status",
} as const;

class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = [];
  static isTypeSupported() { return true; }

  state: RecordingState = "inactive";
  mimeType = "audio/webm;codecs=opus";
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onstop: (() => void) | null = null;

  constructor(_stream: MediaStream, _options?: MediaRecorderOptions) {
    FakeMediaRecorder.instances.push(this);
  }

  start() {
    this.state = "recording";
    this.ondataavailable?.({ data: new Blob(["local mocked audio"], { type: this.mimeType }) } as BlobEvent);
  }

  stop() {
    if (this.state !== "recording") return;
    this.state = "inactive";
    this.onstop?.();
  }

  pause() { this.state = "paused"; }
  resume() { this.state = "recording"; }
  requestData() {}
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent() { return true; }
}

function setMicrophone(getUserMedia: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
}

function renderVoicePage(onSendMessage = vi.fn((_text: string, settled: (result: { content: string; error?: unknown }) => void) => {
  settled({ content: "Mocked assistant reply" });
})) {
  return render(
    <VoiceConversationPage
      conversation={null}
      isSending={false}
      backendState="online"
      selectedModel="qwen3:4b"
      onSendMessage={onSendMessage}
      onStopChat={vi.fn()}
      onNavigateChat={vi.fn()}
      onOpenSettings={vi.fn()}
    />,
  );
}

async function startAndStopRecording(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Start voice recording" }));
  const recorder = FakeMediaRecorder.instances.at(-1);
  expect(recorder).toBeDefined();
  await user.click(screen.getByRole("button", { name: "Stop recording" }));
  return recorder as FakeMediaRecorder;
}

describe("VoiceConversationPage local STT flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    FakeMediaRecorder.instances = [];
    vi.mocked(getVoiceEngineStatus).mockResolvedValue(engineStatus);
    vi.mocked(synthesizeVoiceText).mockResolvedValue(new Blob(["wav"], { type: "audio/wav" }));
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    vi.mocked(transcribeVoiceRecording).mockResolvedValue({
      success: true,
      text: "Recognized words",
      language: "en",
      language_probability: 0.92,
      processing_duration_ms: 321,
    });
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
    Reflect.deleteProperty(navigator, "mediaDevices");
    vi.unstubAllGlobals();
  });

  it("explains denied microphone permission and allows a retry", async () => {
    const user = userEvent.setup();
    const getUserMedia = vi.fn()
      .mockRejectedValueOnce(new DOMException("Permission denied", "NotAllowedError"))
      .mockResolvedValueOnce({ getTracks: () => [{ stop: vi.fn() }] });
    setMicrophone(getUserMedia);
    renderVoicePage();

    await user.click(await screen.findByRole("button", { name: "Start voice recording" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Microphone access was denied");
    await user.click(screen.getByRole("button", { name: "Start voice recording" }));
    expect(await screen.findByRole("button", { name: "Stop recording" })).toBeTruthy();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it("records, stops the track, uploads audio, and shows an editable transcript", async () => {
    const user = userEvent.setup();
    const stopTrack = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
    setMicrophone(getUserMedia);
    renderVoicePage();

    await startAndStopRecording(user);
    const transcriptField = await screen.findByRole("textbox", { name: /Review transcript/ });
    expect((transcriptField as HTMLTextAreaElement).value).toBe("Recognized words");
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(vi.mocked(transcribeVoiceRecording)).toHaveBeenCalledOnce();
    expect(vi.mocked(transcribeVoiceRecording).mock.calls[0]?.[0].type).toContain("audio/webm");
  });

  it("sends only the edited transcript through the existing chat callback", async () => {
    const user = userEvent.setup();
    const sendMessage = vi.fn((_text: string, settled: (result: { content: string; error?: unknown }) => void) => {
      settled({ content: "Mocked assistant reply" });
    });
    setMicrophone(vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }));
    renderVoicePage(sendMessage);

    await startAndStopRecording(user);
    const transcriptField = await screen.findByRole("textbox", { name: /Review transcript/ });
    await user.clear(transcriptField);
    await user.type(transcriptField, "Corrected by the user");
    await user.click(screen.getByRole("button", { name: "Send to chat" }));

    expect(sendMessage).toHaveBeenCalledWith("Corrected by the user", expect.any(Function));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: /Review transcript/ })).toBeNull());
  });

  it("automatically synthesizes a completed voice reply through the local TTS API", async () => {
    const user = userEvent.setup();
    const sendMessage = vi.fn((_text: string, settled: (result: { content: string; error?: unknown }) => void) => {
      settled({ content: "A completed TIA response." });
    });
    vi.stubGlobal("crypto", { randomUUID: () => "9e0c44f0-15d9-4dbd-b2ad-0eb574d369f5" });
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:local-tts") }));
    setMicrophone(vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }));
    renderVoicePage(sendMessage);

    await startAndStopRecording(user);
    await screen.findByRole("textbox", { name: /Review transcript/ });
    await user.click(screen.getByRole("button", { name: "Send to chat" }));
    await waitFor(() => expect(synthesizeVoiceText).toHaveBeenCalledWith(
      "A completed TIA response.", "9e0c44f0-15d9-4dbd-b2ad-0eb574d369f5", "en", expect.any(AbortSignal),
    ));
    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce());
    const audio = screen.getByLabelText("TIA spoken reply");
    fireEvent.play(audio);
    expect(await screen.findByText("Speaking...")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Stop speech" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Stop speech" }));
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
  });

  it("keeps the user's setting off and allows replay without auto-speaking", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("tia.voice.autoSpeak", "false");
    const sendMessage = vi.fn((_text: string, settled: (result: { content: string; error?: unknown }) => void) => {
      settled({ content: "Saved assistant response." });
    });
    const conversation = {
      id: "conversation-1", title: "Test", createdAt: 1,
      messages: [{ id: "a1", role: "assistant" as const, content: "Saved assistant response.", createdAt: 2 }],
    };
    render(<VoiceConversationPage conversation={conversation} isSending={false} backendState="online" selectedModel="qwen3:4b" onSendMessage={sendMessage} onStopChat={vi.fn()} onNavigateChat={vi.fn()} onOpenSettings={vi.fn()} />);

    const toggle = await screen.findByRole("checkbox", { name: "Speak replies automatically" }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(screen.getByRole("button", { name: "Replay latest reply" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Replay latest reply" }));
    await waitFor(() => expect(synthesizeVoiceText).toHaveBeenCalledOnce());
  });

  it("keeps the chat reply intact when local synthesis fails", async () => {
    const user = userEvent.setup();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(synthesizeVoiceText).mockRejectedValueOnce(new ApiError("http", "local TTS failed", 500));
    vi.stubGlobal("crypto", { randomUUID: () => "9e0c44f0-15d9-4dbd-b2ad-0eb574d369f5" });
    setMicrophone(vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }));
    renderVoicePage();

    await startAndStopRecording(user);
    await screen.findByRole("textbox", { name: /Review transcript/ });
    await user.click(screen.getByRole("button", { name: "Send to chat" }));
    expect((await screen.findByRole("alert")).textContent).toContain("assistant text is ready, but local speech failed");
  });

  it("surfaces upload failure and permits retry without restarting TIA", async () => {
    const user = userEvent.setup();
    setMicrophone(vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }));
    vi.mocked(transcribeVoiceRecording)
      .mockRejectedValueOnce(new ApiError("http", "STT unavailable", 503))
      .mockResolvedValueOnce({
        success: true,
        text: "Retry succeeded",
        language: "ur",
        language_probability: null,
        processing_duration_ms: 110,
      });
    renderVoicePage();

    await startAndStopRecording(user);
    expect((await screen.findByRole("alert")).textContent).toContain("local speech model is unavailable");
    await startAndStopRecording(user);
    expect((await screen.findByRole("textbox", { name: /Review transcript/ }) as HTMLTextAreaElement).value).toBe("Retry succeeded");
  });

  it("stops the recorder and releases microphone tracks on unmount", async () => {
    const user = userEvent.setup();
    const stopTrack = vi.fn();
    setMicrophone(vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] }));
    const view = renderVoicePage();

    await user.click(await screen.findByRole("button", { name: "Start voice recording" }));
    const recorder = FakeMediaRecorder.instances.at(-1);
    expect(recorder?.state).toBe("recording");
    view.unmount();

    expect(stopTrack).toHaveBeenCalledOnce();
    expect(recorder?.state).toBe("inactive");
    expect(recorder?.onstop).toBeNull();
    expect(recorder?.ondataavailable).toBeNull();
  });
});
