import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { ChatInput } from "../components/chat/ChatInput";
import { useBackendHealth } from "../hooks/useBackendHealth";
import { useConversations } from "../hooks/useConversations";
import { ApiError, getProviderSettings, streamChatMessage } from "../lib/api";
import { Badge, type BadgeTone } from "../components/ui/Badge";
import { IconButton } from "../components/ui/IconButton";
import { VoiceConversationPage } from "./VoiceConversationPage";
import { ModeNavigation } from "../components/layout/ModeNavigation";

const Sidebar = lazy(() => import("../components/layout/Sidebar").then((module) => ({ default: module.Sidebar })));
const ConversationArea = lazy(() => import("../components/chat/ConversationArea").then((module) => ({ default: module.ConversationArea })));
const SettingsModal = lazy(() => import("../components/ui/SettingsModal").then((module) => ({ default: module.SettingsModal })));
const VoiceDiagnosticsPage = lazy(() => import("./VoicePrototypePage").then((module) => ({ default: module.VoiceDiagnosticsPage })));

interface ChatPageProps {
  mode: "voice" | "chat";
  diagnosticsMode: boolean;
  onNavigateVoice: () => void;
  onNavigateChat: () => void;
}

function replyForApiError(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return "The backend request failed unexpectedly. Please try again.";
  }

  switch (error.code) {
    case "network":
      return "I couldn't connect to the backend. Check that it is running, then try again.";
    case "auth_unavailable":
      return "TIA's local API session is unavailable. Restart TIA and try again.";
    case "http":
      if (error.status === 401 || error.status === 403) {
        return "TIA could not authenticate with its local backend. Restart TIA's development launcher and try again.";
      }
      if (error.status === 503) {
        return "TIA's local AI is unavailable. Make sure Ollama is running, then try again.";
      }
      return error.status === 422
        ? "The backend rejected this message. Please check it and try again."
        : `The backend request failed (HTTP ${error.status ?? "unknown"}). Please try again.`;
    case "timeout":
      return "The backend took too long to respond. Please try again.";
    case "invalid_json":
    case "invalid_response":
      return "The backend returned an invalid response. Please try again later.";
    case "aborted":
      return "The backend request was cancelled.";
    case "invalid_request":
      return "Please enter a message before sending it.";
    case "stream":
      return error.message;
  }
}

/** The single application screen: sidebar + conversation + input. */
export function ChatPage({ mode, diagnosticsMode, onNavigateVoice, onNavigateChat }: ChatPageProps) {
  const {
    conversations,
    archivedConversations,
    isSynchronizing,
    activeId,
    active,
    activeSummary,
    loadingConversationId,
    conversationLoadError,
    isLoadingArchived,
    archivedError,
    searchResults,
    isSearching,
    searchError,
    newChat,
    selectChat,
    sendMessage,
    createAssistantMessage,
    appendAssistantMessage,
    removeAssistantMessage,
    completeAssistantMessage,
    pinChat,
    renameChat,
    archiveChat,
    restoreChat,
    removeChat,
    loadArchived,
    searchChats,
    clearSearch,
    loadMoreSearchResults,
  } = useConversations();
  const { state: backendState } = useBackendHealth();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [waitingAssistantByConversation, setWaitingAssistantByConversation] = useState<Record<string, string>>({});
  const requestInProgress = useRef(false);
  const activeRequest = useRef<AbortController | null>(null);
  const activeStreamConversationId = useRef<string | null>(null);
  const activeStreamSettled = useRef<Promise<void> | null>(null);

  async function refreshSelectedModel(signal?: AbortSignal): Promise<void> {
    try {
      const settings = await getProviderSettings({ signal });
      if (!signal?.aborted) setSelectedModel(settings.ollama.model);
    } catch (error: unknown) {
      if (!(signal?.aborted || (error instanceof ApiError && error.code === "aborted"))) {
        console.warn("TIA: could not load the selected local model for the application header.", error);
      }
    }
  }

  useEffect(() => () => {
    activeRequest.current?.abort();
  }, []);

  useEffect(() => {
    if (backendState !== "online") return;
    const controller = new AbortController();
    void refreshSelectedModel(controller.signal);
    return () => controller.abort();
  }, [backendState]);

  function handleSelectChat(id: string): void {
    selectChat(id);
  }

  function handleNewChat(): void {
    newChat();
  }

  async function cancelStreamForConversation(conversationId: string): Promise<void> {
    if (activeStreamConversationId.current !== conversationId) return;
    activeRequest.current?.abort();
    await activeStreamSettled.current;
  }

  async function handleArchiveChat(conversationId: string): Promise<void> {
    await cancelStreamForConversation(conversationId);
    await archiveChat(conversationId);
  }

  async function handleDeleteChat(conversationId: string): Promise<void> {
    await cancelStreamForConversation(conversationId);
    await removeChat(conversationId);
  }

  function handleSend(text: string, onSettled?: (result: { content: string; error?: unknown }) => void): void {
    if (requestInProgress.current) {
      onSettled?.({ content: "", error: new Error("TIA is already responding. Wait for the current reply or stop it first.") });
      return;
    }

    const turn = sendMessage(text);
    if (!turn) {
      onSettled?.({ content: "", error: new Error("A non-empty message is required.") });
      return;
    }
    const conversationId = turn.conversationId;
    const activeConversationId = conversationId;
    const assistant = createAssistantMessage(activeConversationId);
    const assistantMessageId = assistant.id;
    setWaitingAssistantByConversation((current) => ({ ...current, [activeConversationId]: assistantMessageId }));
    const controller = new AbortController();
    let settleStream!: () => void;
    const settled = new Promise<void>((resolve) => { settleStream = resolve; });

    requestInProgress.current = true;
    activeRequest.current = controller;
    activeStreamConversationId.current = activeConversationId;
    activeStreamSettled.current = settled;
    setIsSending(true);

    let pendingContent = "";
    let receivedContent = "";
    let animationFrame: number | null = null;
    let waitingForFirstContent = true;

    function flushContent(): void {
      if (animationFrame !== null) {
        window.cancelAnimationFrame(animationFrame);
        animationFrame = null;
      }
      if (!pendingContent) return;
      const content = pendingContent;
      pendingContent = "";
      receivedContent += content;
      appendAssistantMessage(activeConversationId, assistantMessageId, content);
    }

    function queueContent(content: string): void {
      pendingContent += content;
      if (content && waitingForFirstContent) {
        waitingForFirstContent = false;
        setWaitingAssistantByConversation((current) => {
          if (current[activeConversationId] !== assistantMessageId) return current;
          const next = { ...current };
          delete next[activeConversationId];
          return next;
        });
        flushContent();
        return;
      }
      if (animationFrame === null) {
        animationFrame = window.requestAnimationFrame(flushContent);
      }
    }

    void streamChatMessage(text.trim(), queueContent, {
      conversation_id: conversationId,
      user_message_id: turn.messageId,
      assistant_message_id: assistantMessageId,
      user_created_at: turn.createdAt,
      assistant_created_at: assistant.createdAt,
      conversation_created_at: activeSummary?.createdAt ?? turn.createdAt,
      conversation_title: activeSummary && activeSummary.messageCount > 0
        ? activeSummary.title
        : text.trim().slice(0, 200),
    }, {
      signal: controller.signal,
      timeoutMs: 120_000,
    })
      .then(() => {
        // streamChatMessage resolves only after a complete SSE done event.
        flushContent();
        completeAssistantMessage(activeConversationId, assistantMessageId);
        onSettled?.({ content: receivedContent });
      })
      .catch((error: unknown) => {
        flushContent();
        if (error instanceof ApiError && error.code === "aborted") {
          if (!receivedContent) removeAssistantMessage(activeConversationId, assistantMessageId);
          else completeAssistantMessage(activeConversationId, assistantMessageId);
          onSettled?.({ content: receivedContent, error });
          return;
        }
        console.warn("TIA backend chat stream failed:", error);
        const errorMessage = replyForApiError(error);
        appendAssistantMessage(
          activeConversationId,
          assistantMessageId,
          receivedContent ? `\n\n${errorMessage}` : errorMessage,
        );
        completeAssistantMessage(activeConversationId, assistantMessageId);
        onSettled?.({ content: receivedContent, error });
      })
      .finally(() => {
        flushContent();
        if (activeRequest.current === controller) activeRequest.current = null;
        if (activeStreamConversationId.current === activeConversationId) activeStreamConversationId.current = null;
        requestInProgress.current = false;
        setWaitingAssistantByConversation((current) => {
          if (current[activeConversationId] !== assistantMessageId) return current;
          const next = { ...current };
          delete next[activeConversationId];
          return next;
        });
        setIsSending(false);
        settleStream();
      });
  }

  function stopGeneration(): void {
    activeRequest.current?.abort();
  }

  function handleVoiceSend(text: string, onSettled: (result: { content: string; error?: unknown }) => void): void {
    handleSend(text, onSettled);
  }

  const backendLabel = backendState === "online"
    ? "Backend online"
    : backendState === "offline"
      ? "Backend offline"
      : "Backend checking";
  const backendTone: BadgeTone = backendState === "online"
    ? "success"
    : backendState === "offline"
      ? "error"
      : "neutral";
  const streamConversationTitle = [...conversations, ...archivedConversations]
    .find((item) => item.id === activeStreamConversationId.current)?.title;

  if (diagnosticsMode) {
    return <Suspense fallback={<main className="flex h-full items-center justify-center bg-abyss text-sm text-muted" role="status">Opening diagnostics...</main>}><VoiceDiagnosticsPage onBack={onNavigateVoice} /></Suspense>;
  }

  if (mode === "voice") {
    return <>
      <VoiceConversationPage
        conversation={active}
        isSending={isSending}
        backendState={backendState}
        selectedModel={selectedModel}
        onSendMessage={handleVoiceSend}
        onStopChat={stopGeneration}
        onNavigateChat={onNavigateChat}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      {settingsOpen && <Suspense fallback={null}><SettingsModal onClose={() => {
        setSettingsOpen(false);
        void refreshSelectedModel();
      }} /></Suspense>}
    </>;
  }

  return (
    <div className="flex h-full min-w-0 overflow-hidden bg-abyss">
      <Suspense fallback={<aside aria-hidden="true" className="h-full w-16 shrink-0 border-r border-hairline bg-deep sm:w-64" />}>
      <Sidebar
        conversations={conversations}
        archivedConversations={archivedConversations}
        isLoadingHistory={isSynchronizing}
        activeId={activeId}
        collapsed={sidebarCollapsed}
        isLoadingArchived={isLoadingArchived}
        archivedError={archivedError}
        searchResults={searchResults}
        isSearching={isSearching}
        searchError={searchError}
        onNewChat={handleNewChat}
        onSelectChat={handleSelectChat}
        onOpenSettings={() => setSettingsOpen(true)}
        onExpandSidebar={() => setSidebarCollapsed(false)}
        onSearch={searchChats}
        onClearSearch={clearSearch}
        onLoadMoreSearch={loadMoreSearchResults}
        onLoadArchived={loadArchived}
        onPin={pinChat}
        onRename={renameChat}
        onArchive={handleArchiveChat}
        onRestore={restoreChat}
        onDelete={handleDeleteChat}
      />
      </Suspense>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-14 items-center gap-3 border-b border-hairline/80 px-3 sm:px-5">
          <IconButton
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
            label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!sidebarCollapsed}
            aria-controls="tia-sidebar"
            className="h-9 w-9 rounded-lg"
            icon={sidebarCollapsed
              ? <PanelLeftOpen size={17} aria-hidden="true" />
              : <PanelLeftClose size={17} aria-hidden="true" />}
          />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold text-ink">
              {activeSummary ? activeSummary.title : "Welcome to TIA"}
            </h1>
          </div>
          <ModeNavigation mode="chat" onNavigateVoice={onNavigateVoice} onNavigateChat={onNavigateChat} />
          <Badge tone={backendTone} className="shrink-0 whitespace-nowrap">
            <span className={`h-1.5 w-1.5 rounded-full ${backendState === "online" ? "bg-success" : backendState === "offline" ? "bg-error" : "bg-faint"}`} aria-hidden="true" />
            <span className="hidden sm:inline">{backendLabel}</span>
            <span className="sm:hidden">{backendState === "online" ? "Online" : backendState === "offline" ? "Offline" : "Checking"}</span>
          </Badge>
          {selectedModel && (
            <Badge tone="neutral" className="hidden max-w-48 shrink-0 truncate sm:inline-flex" title={`Selected local model: ${selectedModel}`}>
              Model · {selectedModel}
            </Badge>
          )}
        </header>
        <Suspense fallback={<div className="min-h-0 flex-1" role="status" aria-label="Loading conversation workspace" />}>
        <ConversationArea
          conversation={active}
          waitingAssistantMessageId={activeId ? waitingAssistantByConversation[activeId] ?? null : null}
          isSynchronizing={isSynchronizing}
          isLoadingConversation={loadingConversationId === activeId}
          conversationLoadError={conversationLoadError}
          onRetryLoad={() => { if (activeId) selectChat(activeId); }}
        />
        </Suspense>
        <ChatInput
          onSend={handleSend}
          onStop={stopGeneration}
          isSending={isSending}
          disabled={isSynchronizing || Boolean(activeId && (!active || loadingConversationId === activeId))}
          isSendingInBackground={isSending && activeStreamConversationId.current !== activeId}
          backgroundConversationTitle={streamConversationTitle}
        />
      </main>
      {settingsOpen && <Suspense fallback={null}>
        <SettingsModal onClose={() => {
          setSettingsOpen(false);
          void refreshSelectedModel();
        }} />
      </Suspense>}
    </div>
  );
}
