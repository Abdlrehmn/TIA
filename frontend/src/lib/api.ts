/** Typed HTTP access to the local TIA backend. */

import type { Conversation, ConversationSummary } from "../types/chat";

export interface HealthResponse {
  status: "healthy";
  app: "TIA";
  version: "0.1.0";
}

export type ApiErrorCode =
  | "aborted"
  | "http"
  | "invalid_request"
  | "invalid_json"
  | "invalid_response"
  | "network"
  | "auth_unavailable"
  | "stream"
  | "timeout";

export class ApiError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_API_BASE_URL = "http://127.0.0.1:8000";
const configuredBaseUrl = import.meta.env.VITE_TIA_API_BASE_URL?.trim();

function apiBaseUrl(value: string | undefined): string {
  if (!value) return DEFAULT_API_BASE_URL;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "http:" ||
      !["localhost", "127.0.0.1"].includes(url.hostname.toLowerCase()) ||
      !["", "/"].includes(url.pathname) ||
      url.username || url.password || url.search || url.hash
    ) {
      throw new Error("API URL must use an unauthenticated loopback HTTP origin.");
    }
    return url.origin;
  } catch (error) {
    console.warn("TIA: ignoring a non-loopback API URL override.", error);
    return DEFAULT_API_BASE_URL;
  }
}

export const API_BASE_URL = apiBaseUrl(configuredBaseUrl);

type TauriBridgeWindow = Window & {
  __TAURI__?: {
    core?: {
      invoke<T>(command: string): Promise<T>;
    };
  };
};

let apiTokenPromise: Promise<string> | null = null;

async function loadApiToken(): Promise<string> {
  const tauriInvoke = (window as TauriBridgeWindow).__TAURI__?.core?.invoke;
  let token: unknown;
  if (tauriInvoke) {
    try {
      token = await tauriInvoke<string>("get_api_token");
    } catch {
      throw new ApiError("auth_unavailable", "TIA's secure API session is unavailable.");
    }
  } else {
    throw new ApiError("auth_unavailable", "Run TIA inside its authenticated desktop session to access the local API.");
  }
  if (typeof token !== "string" || token.length < 43) {
    throw new ApiError("auth_unavailable", "TIA's secure API session is unavailable.");
  }
  return token;
}

async function getApiToken(): Promise<string> {
  if (!apiTokenPromise) apiTokenPromise = loadApiToken();
  try {
    return await apiTokenPromise;
  } catch (error) {
    apiTokenPromise = null;
    throw error;
  }
}

function isHealthResponse(value: unknown): value is HealthResponse {
  if (typeof value !== "object" || value === null) return false;

  const response = value as Record<string, unknown>;
  return (
    response.status === "healthy" &&
    response.app === "TIA" &&
    response.version === "0.1.0"
  );
}

async function requestJson(path: string, options: RequestOptions = {}): Promise<unknown> {
  const controller = new AbortController();
  let didTimeout = false;
  const timeoutId = window.setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  const abortRequest = () => controller.abort();
  options.signal?.addEventListener("abort", abortRequest, { once: true });

  try {
    const token = await getApiToken();
    const response = await fetch(new URL(path, `${API_BASE_URL}/`), {
      method: options.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
      redirect: "error",
    });

    if (!response.ok) {
      throw new ApiError("http", `Backend request failed with HTTP ${response.status}.`, response.status);
    }
    if (response.status === 204) return undefined;

    try {
      return await response.json();
    } catch {
      throw new ApiError("invalid_json", "Backend returned invalid JSON.");
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (didTimeout) throw new ApiError("timeout", "Backend request timed out.");
    if (controller.signal.aborted) throw new ApiError("aborted", "Backend request was cancelled.");
    throw new ApiError("network", "Could not connect to the TIA backend.");
  } finally {
    window.clearTimeout(timeoutId);
    options.signal?.removeEventListener("abort", abortRequest);
  }
}

export async function getBackendHealth(options?: RequestOptions): Promise<HealthResponse> {
  const response = await requestJson("health", options);
  if (!isHealthResponse(response)) {
    throw new ApiError("invalid_response", "Backend returned an unexpected health response.");
  }
  return response;
}

export interface VoiceEngineStatus {
  stt: { available: boolean; engine: string; model: string | null };
  tts: { available: boolean; engine: string; model: string | null; languages: { en: boolean; ur: boolean } };
  detail: string;
}

export interface VoiceTranscript {
  success: true;
  text: string;
  language: string;
  language_probability: number | null;
  processing_duration_ms: number;
}

export async function getVoiceEngineStatus(options?: RequestOptions): Promise<VoiceEngineStatus> {
  const response = await requestJson("api/v1/voice/status", options);
  if (typeof response !== "object" || response === null) {
    throw new ApiError("invalid_response", "Backend returned invalid voice engine status.");
  }
  const value = response as Record<string, unknown>;
  const isEngine = (engine: unknown): engine is VoiceEngineStatus["stt"] =>
    typeof engine === "object" && engine !== null &&
    typeof (engine as Record<string, unknown>).available === "boolean" &&
    typeof (engine as Record<string, unknown>).engine === "string" &&
    ((engine as Record<string, unknown>).model === null || typeof (engine as Record<string, unknown>).model === "string");
  const tts = value.tts;
  const ttsLanguages = typeof tts === "object" && tts !== null ? (tts as Record<string, unknown>).languages : null;
  if (!isEngine(value.stt) || !isEngine(tts) || typeof ttsLanguages !== "object" || ttsLanguages === null ||
    typeof (ttsLanguages as Record<string, unknown>).en !== "boolean" || typeof (ttsLanguages as Record<string, unknown>).ur !== "boolean" ||
    typeof value.detail !== "string") {
    throw new ApiError("invalid_response", "Backend returned invalid voice engine status.");
  }
  return response as VoiceEngineStatus;
}

async function requestVoiceBinary(path: string, options: {
  body?: BodyInit;
  contentType?: string;
  operationId: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  const controller = new AbortController();
  let didTimeout = false;
  const timeoutId = window.setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, options.timeoutMs ?? 120_000);
  const abortRequest = () => controller.abort();
  options.signal?.addEventListener("abort", abortRequest, { once: true });
  try {
    const token = await getApiToken();
    const response = await fetch(new URL(path, `${API_BASE_URL}/`), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-TIA-Operation-ID": options.operationId,
        ...(options.contentType ? { "Content-Type": options.contentType } : {}),
      },
      body: options.body,
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) {
      let detail = "";
      try {
        const errorBody: unknown = await response.json();
        if (typeof errorBody === "object" && errorBody !== null && typeof (errorBody as Record<string, unknown>).detail === "string") {
          detail = ` ${(errorBody as Record<string, string>).detail}`;
        }
      } catch {
        // The API can close without a JSON error body; keep the HTTP status useful.
      }
      throw new ApiError("http", `Voice request failed with HTTP ${response.status}.${detail}`, response.status);
    }
    return { bytes: await response.arrayBuffer(), contentType: response.headers.get("content-type") ?? "" };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (didTimeout) throw new ApiError("timeout", "Voice request timed out.");
    if (controller.signal.aborted) throw new ApiError("aborted", "Voice request was cancelled.");
    throw new ApiError("network", "Could not connect to the TIA voice prototype API.");
  } finally {
    window.clearTimeout(timeoutId);
    options.signal?.removeEventListener("abort", abortRequest);
  }
}

export async function transcribeVoiceRecording(
  blob: Blob,
  operationId: string,
  signal?: AbortSignal,
): Promise<VoiceTranscript> {
  const { bytes, contentType } = await requestVoiceBinary("api/v1/voice/transcribe", {
    body: blob,
    contentType: blob.type || "application/octet-stream",
    operationId,
    signal,
  });
  if (!contentType.includes("application/json")) {
    throw new ApiError("invalid_response", "Backend returned an invalid transcription response.");
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ApiError("invalid_json", "Backend returned invalid transcription JSON.");
  }
  if (typeof value !== "object" || value === null) {
    throw new ApiError("invalid_response", "Backend returned invalid transcription data.");
  }
  const result = value as Record<string, unknown>;
  if (result.success !== true || typeof result.text !== "string" || typeof result.language !== "string" ||
    !(result.language_probability === null || (typeof result.language_probability === "number" && Number.isFinite(result.language_probability))) ||
    typeof result.processing_duration_ms !== "number" || !Number.isFinite(result.processing_duration_ms) || result.processing_duration_ms < 0) {
    throw new ApiError("invalid_response", "Backend returned invalid transcription data.");
  }
  return {
    success: true,
    text: result.text,
    language: result.language,
    language_probability: result.language_probability,
    processing_duration_ms: result.processing_duration_ms,
  };
}

export async function synthesizeVoiceText(text: string, operationId: string, language: "en" | "ur", signal?: AbortSignal): Promise<Blob> {
  const { bytes, contentType } = await requestVoiceBinary("api/v1/voice/synthesize", {
    body: JSON.stringify({ text, language }),
    contentType: "application/json",
    operationId,
    signal,
  });
  if (contentType.split(";", 1)[0] !== "audio/wav") {
    throw new ApiError("invalid_response", "Backend returned an invalid generated audio response.");
  }
  return new Blob([bytes], { type: "audio/wav" });
}

export async function cancelVoiceOperation(operationId: string): Promise<boolean> {
  const response = await requestJson("api/v1/voice/cancel", {
    method: "POST",
    body: { operation_id: operationId },
    timeoutMs: 3_000,
  });
  return typeof response === "object" && response !== null && (response as Record<string, unknown>).cancelled === true;
}

export interface ProviderSettingsResponse {
  ollama: {
    provider_id: "ollama";
    display_name: "Ollama";
    role: "model";
    enabled: boolean;
    model: string;
    endpoint: string;
  };
  ddgs: { provider_id: "ddgs"; display_name: string; role: "search"; enabled: boolean };
  scrapling: { provider_id: "scrapling"; display_name: string; role: "retrieval"; enabled: boolean };
  playwright: { provider_id: "playwright"; display_name: string; role: "retrieval"; enabled: boolean };
  model: { primary_id: "ollama"; fallback_ids: [] };
  search: { primary_id: "ddgs"; fallback_ids: [] };
  retrieval: {
    primary_id: "scrapling" | "playwright";
    fallback_ids: Array<"scrapling" | "playwright">;
  };
  supported_provider_ids: {
    model: string[];
    search: string[];
    retrieval: string[];
  };
  runtime_status: Record<string, ProviderAvailabilityState>;
}

export type ProviderAvailabilityState = "unknown" | "available" | "degraded" | "unavailable";

export interface ProviderSettingsUpdate {
  ollama_enabled: boolean;
  ollama_model: string;
  ddgs_enabled: boolean;
  scrapling_enabled: boolean;
  playwright_enabled: boolean;
  search_order: ["ddgs"];
  retrieval_order: Array<"scrapling" | "playwright">;
}

export interface OllamaModelsResponse {
  models: Array<{ name: string }>;
}

function isOllamaModelsResponse(value: unknown): value is OllamaModelsResponse {
  if (typeof value !== "object" || value === null) return false;
  const models = (value as Record<string, unknown>).models;
  return Array.isArray(models) && models.every((model) =>
    typeof model === "object" && model !== null &&
    typeof (model as Record<string, unknown>).name === "string" &&
    (model as Record<string, unknown>).name !== "",
  );
}

function isProviderSettingsResponse(value: unknown): value is ProviderSettingsResponse {
  if (typeof value !== "object" || value === null) return false;
  const response = value as Record<string, unknown>;
  const isProvider = (item: unknown, id: string, name: string, role: string): item is Record<string, unknown> =>
    typeof item === "object" && item !== null &&
    (item as Record<string, unknown>).provider_id === id &&
    (item as Record<string, unknown>).display_name === name &&
    (item as Record<string, unknown>).role === role &&
    typeof (item as Record<string, unknown>).enabled === "boolean";
  const isOrder = (item: unknown, ids: readonly string[]): boolean => {
    if (typeof item !== "object" || item === null) return false;
    const order = item as Record<string, unknown>;
    if (typeof order.primary_id !== "string" || !ids.includes(order.primary_id) || !Array.isArray(order.fallback_ids)) {
      return false;
    }
    return order.fallback_ids.length === 1 &&
      typeof order.fallback_ids[0] === "string" &&
      ids.includes(order.fallback_ids[0]) &&
      order.fallback_ids[0] !== order.primary_id;
  };

  const isSelection = (item: unknown, ids: readonly string[]): boolean => {
    if (typeof item !== "object" || item === null) return false;
    const selection = item as Record<string, unknown>;
    return selection.primary_id === ids[0] && Array.isArray(selection.fallback_ids) && selection.fallback_ids.length === 0;
  };

  const isSupportedIds = (item: unknown, key: "model" | "search" | "retrieval", expected: readonly string[]): boolean => {
    if (typeof item !== "object" || item === null) return false;
    const ids = (item as Record<string, unknown>)[key];
    return Array.isArray(ids) && ids.length === expected.length &&
      ids.every((id, index) => id === expected[index]);
  };

  const supported = response.supported_provider_ids;
  const runtime = response.runtime_status;
  const isRuntimeStatus = (value: unknown): boolean =>
    value === "unknown" || value === "available" || value === "degraded" || value === "unavailable";

  return (
    isProvider(response.ollama, "ollama", "Ollama", "model") &&
    typeof response.ollama.model === "string" && typeof response.ollama.endpoint === "string" &&
    isProvider(response.ddgs, "ddgs", "DDGS", "search") &&
    isProvider(response.scrapling, "scrapling", "Scrapling", "retrieval") &&
    isProvider(response.playwright, "playwright", "Playwright", "retrieval") &&
    isSelection(response.search, ["ddgs"]) &&
    isOrder(response.retrieval, ["scrapling", "playwright"]) &&
    isSelection(response.model, ["ollama"]) &&
    typeof supported === "object" && supported !== null &&
    isSupportedIds(supported, "model", ["ollama"]) &&
    isSupportedIds(supported, "search", ["ddgs"]) &&
    isSupportedIds(supported, "retrieval", ["scrapling", "playwright"]) &&
    typeof runtime === "object" && runtime !== null &&
    ["ollama", "ddgs", "scrapling", "playwright"].every((id) =>
      isRuntimeStatus((runtime as Record<string, unknown>)[id]),
    )
  );
}

export async function getProviderSettings(options?: RequestOptions): Promise<ProviderSettingsResponse> {
  const response = await requestJson("api/v1/settings/providers", options);
  if (!isProviderSettingsResponse(response)) {
    throw new ApiError("invalid_response", "Backend returned invalid provider settings.");
  }
  return response;
}

export async function getOllamaModels(options?: RequestOptions): Promise<OllamaModelsResponse> {
  const response = await requestJson("api/v1/settings/models", options);
  if (!isOllamaModelsResponse(response)) {
    throw new ApiError("invalid_response", "Backend returned an invalid Ollama model list.");
  }
  return response;
}

export async function checkProviderStatuses(options?: RequestOptions): Promise<ProviderSettingsResponse> {
  const response = await requestJson("api/v1/settings/providers/check", {
    ...options,
    method: "POST",
    body: {},
    timeoutMs: options?.timeoutMs ?? 30_000,
  });
  if (!isProviderSettingsResponse(response)) {
    throw new ApiError("invalid_response", "Backend returned invalid provider availability.");
  }
  return response;
}

export async function updateProviderSettings(
  settings: ProviderSettingsUpdate,
  options?: RequestOptions,
): Promise<ProviderSettingsResponse> {
  const response = await requestJson("api/v1/settings/providers", {
    ...options,
    method: "PUT",
    body: settings,
    timeoutMs: options?.timeoutMs ?? 10_000,
  });
  if (!isProviderSettingsResponse(response)) {
    throw new ApiError("invalid_response", "Backend returned invalid provider settings.");
  }
  return response;
}

export interface TestMessageResponse {
  success: true;
  message: string;
  reply: string;
}

function isTestMessageResponse(value: unknown): value is TestMessageResponse {
  if (typeof value !== "object" || value === null) return false;

  const response = value as Record<string, unknown>;
  return (
    response.success === true &&
    typeof response.message === "string" &&
    typeof response.reply === "string"
  );
}

export async function sendTestMessage(
  message: string,
  options?: RequestOptions,
): Promise<TestMessageResponse> {
  if (!message.trim()) {
    throw new ApiError("invalid_request", "Message must not be empty or whitespace.");
  }

  const response = await requestJson("api/v1/chat/test", {
    ...options,
    method: "POST",
    body: { message },
  });

  if (!isTestMessageResponse(response)) {
    throw new ApiError("invalid_response", "Backend returned an unexpected test-message response.");
  }

  return response;
}

function isConversationSummary(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === "string" && item.id.length > 0 &&
    typeof item.title === "string" && Number.isFinite(item.createdAt) &&
    Number.isFinite(item.updatedAt) &&
    typeof item.archived === "boolean" && typeof item.pinned === "boolean" &&
    Number.isSafeInteger(item.messageCount) && (item.messageCount as number) >= 0;
}

function toConversationSummary(value: unknown): ConversationSummary {
  if (typeof value !== "object" || value === null) {
    throw new ApiError("invalid_response", "Backend returned an invalid conversation summary.");
  }
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id || typeof item.title !== "string" ||
    !Number.isFinite(item.createdAt)) {
    throw new ApiError("invalid_response", "Backend returned an invalid conversation summary.");
  }
  // Defaults keep older summary responses readable while the backend contract evolves.
  return {
    id: item.id,
    title: item.title,
    createdAt: item.createdAt as number,
    updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt as number : item.createdAt as number,
    archived: typeof item.archived === "boolean" ? item.archived : false,
    pinned: typeof item.pinned === "boolean" ? item.pinned : false,
    messageCount: Number.isSafeInteger(item.messageCount) && (item.messageCount as number) >= 0
      ? item.messageCount as number
      : 0,
  };
}

function isConversation(value: unknown): value is Conversation {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === "string" && typeof item.title === "string" &&
    Number.isFinite(item.createdAt) && Array.isArray(item.messages) &&
    item.messages.every((message) => typeof message === "object" && message !== null &&
      typeof (message as Record<string, unknown>).id === "string" &&
      ((message as Record<string, unknown>).role === "user" || (message as Record<string, unknown>).role === "assistant") &&
      typeof (message as Record<string, unknown>).content === "string" &&
      Number.isFinite((message as Record<string, unknown>).createdAt));
}

export async function getConversationSummaries(options?: RequestOptions): Promise<ConversationSummary[]> {
  const listed = await requestJson("api/v1/conversations?limit=500", options);
  if (!Array.isArray(listed)) throw new ApiError("invalid_response", "Backend returned invalid conversations.");
  if (!listed.every(isConversationSummary)) {
    throw new ApiError("invalid_response", "Backend returned an invalid conversation summary.");
  }
  return listed.map(toConversationSummary);
}

/** Import the local cache, then fetch only lightweight SQLite history summaries. */
export async function synchronizeConversations(local: Conversation[]): Promise<ConversationSummary[]> {
  if (local.length) {
    const importable = local.map((conversation) => ({
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
      messages: conversation.messages
        .filter((message) => message.role !== "assistant" || (message.completed !== false && Boolean(message.content)))
        .map(({ id, role, content, createdAt }) => ({ id, role, content, createdAt })),
    }));
    await requestJson("api/v1/conversations/import", {
      method: "POST",
      body: { conversations: importable },
      timeoutMs: 30_000,
    });
  }

  return getConversationSummaries();
}

export async function getArchivedConversations(options?: RequestOptions): Promise<ConversationSummary[]> {
  const response = await requestJson("api/v1/conversations?archived_only=true&limit=500", options);
  if (!Array.isArray(response) || !response.every(isConversationSummary)) {
    throw new ApiError("invalid_response", "Backend returned invalid archived conversations.");
  }
  return response.map(toConversationSummary);
}

export async function getConversation(
  id: string,
  options?: RequestOptions,
): Promise<Conversation> {
  const response = await requestJson(`api/v1/conversations/${encodeURIComponent(id)}`, options);
  if (!isConversation(response)) {
    throw new ApiError("invalid_response", "Backend returned an invalid conversation.");
  }
  const summary = toConversationSummary(response);
  return {
    ...summary,
    messages: response.messages.map((message) => ({ ...message, completed: true })),
    messageCount: response.messages.length,
  };
}

function summaryFromResponse(response: unknown): ConversationSummary {
  if (typeof response !== "object" || response === null) {
    throw new ApiError("invalid_response", "Backend returned an invalid conversation summary.");
  }
  const summary = toConversationSummary(response);
  const messages = (response as Record<string, unknown>).messages;
  return Array.isArray(messages) ? { ...summary, messageCount: messages.length } : summary;
}

export async function setConversationPinned(
  id: string,
  pinned: boolean,
  options?: RequestOptions,
): Promise<ConversationSummary> {
  const response = await requestJson(`api/v1/conversations/${encodeURIComponent(id)}/pin`, {
    ...options,
    method: "PUT",
    body: { pinned },
  });
  return summaryFromResponse(response);
}

export async function archiveConversation(
  id: string,
  options?: RequestOptions,
): Promise<ConversationSummary> {
  const response = await requestJson(`api/v1/conversations/${encodeURIComponent(id)}/archive`, {
    ...options,
    method: "PUT",
  });
  return summaryFromResponse(response);
}

export async function restoreConversation(
  id: string,
  options?: RequestOptions,
): Promise<ConversationSummary> {
  const response = await requestJson(`api/v1/conversations/${encodeURIComponent(id)}/archive`, {
    ...options,
    method: "DELETE",
  });
  return summaryFromResponse(response);
}

export async function renameConversation(
  id: string,
  title: string,
  updatedAt: number,
  options?: RequestOptions,
): Promise<ConversationSummary> {
  const response = await requestJson(`api/v1/conversations/${encodeURIComponent(id)}`, {
    ...options,
    method: "PATCH",
    body: { title, updatedAt },
  });
  return summaryFromResponse(response);
}

export async function deleteConversation(id: string, options?: RequestOptions): Promise<void> {
  await requestJson(`api/v1/conversations/${encodeURIComponent(id)}`, {
    ...options,
    method: "DELETE",
  });
}

export async function searchConversationSummaries(
  query: string,
  options: { includeArchived?: boolean; limit?: number; offset?: number; signal?: AbortSignal } = {},
): Promise<{ items: ConversationSummary[]; limit: number; offset: number; hasMore: boolean }> {
  const params = new URLSearchParams({
    q: query,
    include_archived: String(options.includeArchived ?? false),
    limit: String(options.limit ?? 50),
    offset: String(options.offset ?? 0),
  });
  const response = await requestJson(`api/v1/conversations/search?${params}`, { signal: options.signal });
  if (typeof response !== "object" || response === null || Array.isArray(response)) {
    throw new ApiError("invalid_response", "Backend returned invalid conversation search results.");
  }
  const result = response as Record<string, unknown>;
  if (!Array.isArray(result.items) || !result.items.every(isConversationSummary) ||
    !Number.isSafeInteger(result.limit) || !Number.isSafeInteger(result.offset) ||
    typeof result.hasMore !== "boolean") {
    throw new ApiError("invalid_response", "Backend returned invalid conversation search results.");
  }
  return {
    items: result.items.map(toConversationSummary),
    limit: result.limit as number,
    offset: result.offset as number,
    hasMore: result.hasMore,
  };
}

interface StreamOptions {
  signal?: AbortSignal;
  /** Maximum time without network data; reset whenever a stream chunk arrives. */
  timeoutMs?: number;
}

interface SseEvent {
  event: string;
  data: string;
}

function parseSseFrame(frame: string): SseEvent | null {
  let event = "message";
  const data: string[] = [];

  for (const line of frame.split(/\r?\n/)) {
    if (!line || line.startsWith(":")) continue;
    const separator = line.indexOf(":");
    const field = separator < 0 ? line : line.slice(0, separator);
    const value = separator < 0 ? "" : line.slice(separator + 1).replace(/^ /, "");
    if (field === "event") event = value;
    if (field === "data") data.push(value);
  }

  return data.length > 0 ? { event, data: data.join("\n") } : null;
}

function parseSseData(event: SseEvent): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(event.data);
  } catch {
    throw new ApiError("invalid_response", "Backend returned an invalid stream event.");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ApiError("invalid_response", "Backend returned an unexpected stream event.");
  }
  return value as Record<string, unknown>;
}

/** POST a message and incrementally deliver answer-only SSE content deltas. */
export async function streamChatMessage(
  message: string,
  onDelta: (content: string) => void,
  metadata: {
    conversation_id: string;
    user_message_id: string;
    assistant_message_id: string;
    user_created_at: number;
    assistant_created_at: number;
    conversation_created_at: number;
    conversation_title: string;
  },
  options: StreamOptions = {},
): Promise<void> {
  if (!message.trim()) {
    throw new ApiError("invalid_request", "Message must not be empty or whitespace.");
  }

  const controller = new AbortController();
  let didTimeout = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const resetTimeout = () => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, options.timeoutMs ?? 120_000);
  };
  const abortRequest = () => controller.abort();
  options.signal?.addEventListener("abort", abortRequest, { once: true });
  if (options.signal?.aborted) controller.abort();

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let finished = false;
  try {
    resetTimeout();
    let response: Response;
    try {
      const token = await getApiToken();
      response = await fetch(new URL("api/v1/chat/stream", `${API_BASE_URL}/`), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({ message, ...metadata }),
        signal: controller.signal,
        redirect: "error",
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) throw error;
      if (didTimeout) throw new ApiError("timeout", "The chat stream timed out.");
      if (options.signal?.aborted || controller.signal.aborted) {
        throw new ApiError("aborted", "The chat stream was cancelled.");
      }
      throw new ApiError("network", "Could not connect to the TIA backend.");
    }

    if (!response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        // The server may already have closed an error response body.
      }
      throw new ApiError("http", `Backend request failed with HTTP ${response.status}.`, response.status);
    }
    if (!response.body) {
      throw new ApiError("invalid_response", "Backend did not provide a readable chat stream.");
    }

    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let receivedStart = false;
    let receivedDone = false;

    const dispatch = (frame: string) => {
      if (receivedDone) return;
      const event = parseSseFrame(frame);
      if (!event) return;
      const data = parseSseData(event);
      switch (event.event) {
        case "start":
          if (data.success !== true) {
            throw new ApiError("invalid_response", "Backend returned an invalid stream start event.");
          }
          receivedStart = true;
          break;
        case "delta":
          if (!receivedStart || typeof data.content !== "string") {
            throw new ApiError("invalid_response", "Backend returned an invalid content event.");
          }
          if (data.content) onDelta(data.content);
          break;
        case "done":
          if (data.success !== true) {
            throw new ApiError("invalid_response", "Backend returned an invalid stream completion event.");
          }
          receivedDone = true;
          break;
        case "error":
          throw new ApiError(
            "stream",
            typeof data.message === "string" && data.message
              ? data.message
              : "The local model could not complete the response.",
          );
        default:
          throw new ApiError("invalid_response", "Backend returned an unknown stream event.");
      }
    };

    while (true) {
      resetTimeout();
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await reader.read();
      } catch {
        if (didTimeout) throw new ApiError("timeout", "The chat stream timed out.");
        if (options.signal?.aborted || controller.signal.aborted) {
          throw new ApiError("aborted", "The chat stream was cancelled.");
        }
        throw new ApiError("network", "The chat stream connection was interrupted.");
      }

      if (result.done) {
        buffer += decoder.decode();
        if (buffer.trim() && !receivedDone) dispatch(buffer);
        break;
      }

      buffer += decoder.decode(result.value, { stream: true });
      while (true) {
        const separator = /\r?\n\r?\n/.exec(buffer);
        if (!separator || separator.index === undefined) break;
        dispatch(buffer.slice(0, separator.index));
        buffer = buffer.slice(separator.index + separator[0].length);
      }
    }

    if (!receivedStart || !receivedDone) {
      throw new ApiError("invalid_response", "The chat stream ended before a complete response arrived.");
    }
    finished = true;
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    options.signal?.removeEventListener("abort", abortRequest);
    if (reader) {
      if (!finished) {
        try {
          await reader.cancel();
        } catch {
          // The stream may already be closed by cancellation or a network failure.
        }
      }
      reader.releaseLock();
    }
  }
}
