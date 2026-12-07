import { useEffect, useRef, useState } from "react";
import type { Conversation, ConversationSummary, Message } from "../types/chat";
import { loadConversations, saveConversations } from "../lib/storage";
import {
  archiveConversation as archiveConversationRequest,
  deleteConversation as deleteConversationRequest,
  getArchivedConversations,
  getConversation,
  getConversationSummaries,
  renameConversation as renameConversationRequest,
  restoreConversation as restoreConversationRequest,
  searchConversationSummaries,
  setConversationPinned as setConversationPinnedRequest,
  synchronizeConversations,
} from "../lib/api";
import { ApiError } from "../lib/api";
import { MAX_TITLE_LENGTH } from "../lib/constants";
import { uid } from "../lib/uid";

type LoadedConversations = Record<string, Conversation>;
type SearchResult = { items: ConversationSummary[]; hasMore: boolean; nextOffset: number };

function titleFrom(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  return trimmed.length <= MAX_TITLE_LENGTH
    ? trimmed
    : trimmed.slice(0, MAX_TITLE_LENGTH - 1) + "…";
}

function summaryFromConversation(conversation: Conversation): ConversationSummary {
  const latestMessageAt = conversation.messages.reduce(
    (latest, message) => Math.max(latest, Number.isFinite(message.createdAt) ? message.createdAt : 0),
    conversation.createdAt,
  );
  return {
    id: conversation.id,
    title: conversation.title,
    createdAt: conversation.createdAt,
    updatedAt: Number.isFinite(conversation.updatedAt) ? conversation.updatedAt as number : latestMessageAt,
    archived: conversation.archived === true,
    pinned: conversation.pinned === true,
    messageCount: conversation.messages.length,
  };
}

function normalizeLocalConversation(conversation: Conversation): Conversation {
  const messages = conversation.messages.filter((message) =>
    message.role !== "assistant" || message.content.length > 0 || message.completed !== false,
  );
  return {
    ...conversation,
    updatedAt: summaryFromConversation(conversation).updatedAt,
    archived: conversation.archived === true,
    pinned: conversation.pinned === true,
    messageCount: messages.length,
    messages,
  };
}

function sortSummaries(items: ConversationSummary[]): ConversationSummary[] {
  return [...items].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

function isCacheCurrent(conversation: Conversation | undefined, summary: ConversationSummary | undefined): boolean {
  return Boolean(conversation && summary &&
    Number.isFinite(conversation.updatedAt) &&
    (conversation.updatedAt as number) >= summary.updatedAt &&
    conversation.messages.length >= summary.messageCount);
}

function mergeServerDetail(server: Conversation, live: Conversation | undefined): Conversation {
  if (!live) return server;
  const liveMessages = new Map(live.messages.map((message) => [message.id, message]));
  const serverIds = new Set(server.messages.map((message) => message.id));
  const messages = server.messages.map((message) => {
    const current = liveMessages.get(message.id);
    return current?.completed === false ? current : message;
  });
  messages.push(...live.messages.filter((message) => !serverIds.has(message.id)));
  return {
    ...server,
    title: live.title !== "New chat" && server.title === "New chat" ? live.title : server.title,
    updatedAt: Math.max(server.updatedAt ?? server.createdAt, live.updatedAt ?? live.createdAt),
    messages,
    messageCount: messages.length,
  };
}

function makeConversation(): Conversation {
  const now = Date.now();
  return {
    id: uid(),
    title: "New chat",
    createdAt: now,
    updatedAt: now,
    archived: false,
    pinned: false,
    messageCount: 0,
    messages: [],
  };
}

export function useConversations() {
  const [initialLocal] = useState<Conversation[]>(() => (loadConversations() ?? []).map(normalizeLocalConversation));
  const [summaries, setSummaries] = useState<ConversationSummary[]>(() =>
    sortSummaries(initialLocal.filter((item) => !item.archived).map(summaryFromConversation)),
  );
  const [archivedSummaries, setArchivedSummaries] = useState<ConversationSummary[]>([]);
  const [loaded, setLoaded] = useState<LoadedConversations>(() =>
    Object.fromEntries(initialLocal.map((item) => [item.id, item])),
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isSynchronizing, setIsSynchronizing] = useState(true);
  const [loadingConversationId, setLoadingConversationId] = useState<string | null>(null);
  const [conversationLoadError, setConversationLoadError] = useState<string | null>(null);
  const [conversationLoadErrorId, setConversationLoadErrorId] = useState<string | null>(null);
  const [archivedLoaded, setArchivedLoaded] = useState(false);
  const [isLoadingArchived, setIsLoadingArchived] = useState(false);
  const [archivedError, setArchivedError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<SearchResult | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  const summariesRef = useRef(summaries);
  summariesRef.current = summaries;
  const archivedRef = useRef(archivedSummaries);
  archivedRef.current = archivedSummaries;
  const inflightDetails = useRef(new Map<string, { controller: AbortController; promise: Promise<Conversation | null> }>());
  const searchController = useRef<AbortController | null>(null);
  const searchGeneration = useRef(0);
  const archivedLoadPromise = useRef<Promise<void> | null>(null);
  const searchRequestRef = useRef<{ query: string; includeArchived: boolean; offset: number } | null>(null);
  const searchPageLoading = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void synchronizeConversations(initialLocal).then((persisted) => {
      if (cancelled) return;
      const normal = persisted.filter((item) => !item.archived);
      setSummaries((current) => {
        const live = new Map(current.map((item) => [item.id, item]));
        const persistedIds = new Set(normal.map((item) => item.id));
        const merged = normal.map((stored) => {
          const local = live.get(stored.id);
          return local && local.updatedAt > stored.updatedAt
            ? { ...stored, title: local.title, updatedAt: local.updatedAt, messageCount: local.messageCount }
            : stored;
        });
        merged.push(...current.filter((item) => !persistedIds.has(item.id)));
        return sortSummaries(merged);
      });
      setActiveId((current) => current ?? normal[0]?.id ?? null);
    }).catch((error: unknown) => {
      if (!cancelled) {
        console.warn("TIA: backend conversation sync failed; keeping local conversations.", error);
        setActiveId((current) => current ?? summariesRef.current[0]?.id ?? null);
      }
    }).finally(() => {
      if (!cancelled) setIsSynchronizing(false);
    });
    return () => {
      cancelled = true;
      for (const request of inflightDetails.current.values()) request.controller.abort();
      searchController.current?.abort();
    };
  }, [initialLocal]);

  useEffect(() => {
    saveConversations(Object.values(loaded));
  }, [loaded]);

  const activeSummary = summaries.find((item) => item.id === activeId) ??
    archivedSummaries.find((item) => item.id === activeId) ?? null;
  const active = activeId ? loaded[activeId] ?? null : null;

  function upsertSummary(summary: ConversationSummary): void {
    if (summary.archived) {
      setSummaries((current) => current.filter((item) => item.id !== summary.id));
      setArchivedSummaries((current) => sortSummaries([...current.filter((item) => item.id !== summary.id), summary]));
    } else {
      setArchivedSummaries((current) => current.filter((item) => item.id !== summary.id));
      setSummaries((current) => sortSummaries([...current.filter((item) => item.id !== summary.id), summary]));
    }
    setLoaded((current) => {
      const existing = current[summary.id];
      return existing
        ? { ...current, [summary.id]: { ...existing, ...summary, messages: existing.messages, messageCount: existing.messages.length } }
        : current;
    });
  }

  function ensureConversationLoaded(id: string): Promise<Conversation | null> {
    const summary = summariesRef.current.find((item) => item.id === id) ?? archivedRef.current.find((item) => item.id === id);
    const cached = loadedRef.current[id];
    if (isCacheCurrent(cached, summary)) return Promise.resolve(cached ?? null);
    const existing = inflightDetails.current.get(id);
    if (existing) return existing.promise;

    const controller = new AbortController();
    setLoadingConversationId(id);
    setConversationLoadError(null);
    setConversationLoadErrorId(null);
    const promise = getConversation(id, { signal: controller.signal }).then((server) => {
      setLoaded((current) => ({ ...current, [id]: mergeServerDetail(server, current[id]) }));
      return server;
    }).catch((error: unknown) => {
      if (!(error instanceof ApiError && error.code === "aborted")) {
        console.warn("TIA: could not load conversation messages.", error);
        setConversationLoadError("Could not load this conversation. Try selecting it again.");
        setConversationLoadErrorId(id);
      }
      return null;
    }).finally(() => {
      inflightDetails.current.delete(id);
      setLoadingConversationId((current) => current === id ? null : current);
    });
    inflightDetails.current.set(id, { controller, promise });
    return promise;
  }

  useEffect(() => {
    if (!isSynchronizing && activeId) void ensureConversationLoaded(activeId);
  }, [activeId, isSynchronizing]);

  async function refreshSummaries(): Promise<void> {
    try {
      const latest = await getConversationSummaries();
      setSummaries(sortSummaries(latest.filter((item) => !item.archived)));
      if (archivedLoaded) {
        const archived = await getArchivedConversations();
        setArchivedSummaries(sortSummaries(archived));
      }
    } catch (error: unknown) {
      console.warn("TIA: could not refresh conversation history.", error);
      throw error;
    }
  }

  function newChat(): void {
    const empty = summariesRef.current.find((item) => item.messageCount === 0 && !item.archived);
    if (empty) {
      setActiveId(empty.id);
      return;
    }
    const conversation = makeConversation();
    setLoaded((current) => ({ ...current, [conversation.id]: conversation }));
    setSummaries((current) => sortSummaries([summaryFromConversation(conversation), ...current]));
    setActiveId(conversation.id);
  }

  function selectChat(id: string): void {
    setActiveId(id);
    if (!isSynchronizing) void ensureConversationLoaded(id);
  }

  function sendMessage(text: string): { conversationId: string; messageId: string; createdAt: number } | null {
    const content = text.trim();
    if (!content) return null;

    const createdAt = Date.now();
    const messageId = uid();
    const userMessage: Message = { id: messageId, role: "user", content, createdAt };
    const conversationId = activeId && [...summariesRef.current, ...archivedRef.current].some((item) => item.id === activeId)
      ? activeId
      : uid();
    const existingSummary = [...summariesRef.current, ...archivedRef.current].find((item) => item.id === conversationId);

    setLoaded((prev) => {
      const existing = prev[conversationId] ?? makeConversation();
      const next: Conversation = {
        ...existing,
        id: conversationId,
        title: existing.messages.length === 0 ? titleFrom(content) : existing.title,
        updatedAt: createdAt,
        archived: existing.archived ?? false,
        messages: [...existing.messages, userMessage],
      };
      return { ...prev, [conversationId]: next };
    });
    setSummaries((prev) => {
      if (existingSummary?.archived) return prev;
      const existing = prev.find((item) => item.id === conversationId);
      const base = existing ?? {
        id: conversationId,
        title: titleFrom(content),
        createdAt,
        updatedAt: createdAt,
        archived: false,
        pinned: false,
        messageCount: 0,
      };
      const updated = { ...base, title: base.messageCount === 0 ? titleFrom(content) : base.title, updatedAt: createdAt, messageCount: base.messageCount + 1 };
      if (updated.archived) return prev;
      return sortSummaries([...prev.filter((item) => item.id !== conversationId), updated]);
    });
    if (existingSummary?.archived) {
      setArchivedSummaries((prev) => sortSummaries(prev.map((item) => item.id === conversationId
        ? { ...item, title: item.messageCount === 0 ? titleFrom(content) : item.title, updatedAt: createdAt, messageCount: item.messageCount + 1 }
        : item)));
    }
    setActiveId(conversationId);
    return { conversationId, messageId, createdAt };
  }

  function createAssistantMessage(conversationId: string): { id: string; createdAt: number } {
    const createdAt = Date.now();
    const reply: Message = { id: uid(), role: "assistant", content: "", createdAt, completed: false };
    setLoaded((prev) => {
      const conversation = prev[conversationId];
      return conversation
        ? { ...prev, [conversationId]: { ...conversation, messages: [...conversation.messages, reply] } }
        : prev;
    });
    setSummaries((prev) => sortSummaries(prev.map((item) => item.id === conversationId
      ? { ...item, messageCount: item.messageCount + 1, updatedAt: Math.max(item.updatedAt, createdAt) }
      : item)));
    setArchivedSummaries((prev) => sortSummaries(prev.map((item) => item.id === conversationId
      ? { ...item, messageCount: item.messageCount + 1, updatedAt: Math.max(item.updatedAt, createdAt) }
      : item)));
    return { id: reply.id, createdAt };
  }

  function appendAssistantMessage(conversationId: string, messageId: string, content: string): void {
    if (!content) return;
    setLoaded((prev) => ({
      ...prev,
      ...(prev[conversationId] ? {
        [conversationId]: {
          ...prev[conversationId],
          messages: prev[conversationId].messages.map((message) => message.id === messageId
            ? { ...message, content: message.content + content }
            : message),
        },
      } : {}),
    }));
  }

  function removeAssistantMessage(conversationId: string, messageId: string): void {
    setLoaded((prev) => {
      const conversation = prev[conversationId];
      if (!conversation) return prev;
      const messages = conversation.messages.filter((message) => message.id !== messageId);
      return { ...prev, [conversationId]: { ...conversation, messages, messageCount: messages.length } };
    });
    setSummaries((prev) => prev.map((item) => item.id === conversationId
      ? { ...item, messageCount: Math.max(0, item.messageCount - 1) }
      : item));
    setArchivedSummaries((prev) => prev.map((item) => item.id === conversationId
      ? { ...item, messageCount: Math.max(0, item.messageCount - 1) }
      : item));
  }

  function completeAssistantMessage(conversationId: string, messageId: string): void {
    const completedAt = Date.now();
    setLoaded((prev) => {
      const conversation = prev[conversationId];
      if (!conversation) return prev;
      const messages = conversation.messages.map((message) => message.id === messageId
        ? { ...message, completed: true }
        : message);
      return { ...prev, [conversationId]: { ...conversation, updatedAt: completedAt, messages } };
    });
    setSummaries((prev) => sortSummaries(prev.map((item) => item.id === conversationId
      ? { ...item, updatedAt: Math.max(item.updatedAt, completedAt) }
      : item)));
    setArchivedSummaries((prev) => sortSummaries(prev.map((item) => item.id === conversationId
      ? { ...item, updatedAt: Math.max(item.updatedAt, completedAt) }
      : item)));
  }

  async function pinChat(id: string, pinned: boolean): Promise<void> {
    upsertSummary(await setConversationPinnedRequest(id, pinned));
  }

  async function renameChat(id: string, title: string): Promise<void> {
    const updatedAt = Date.now();
    upsertSummary(await renameConversationRequest(id, title.trim(), updatedAt));
  }

  async function archiveChat(id: string): Promise<void> {
    const summary = await archiveConversationRequest(id);
    upsertSummary(summary);
    if (activeId === id) setActiveId(summariesRef.current.find((item) => item.id !== id)?.id ?? null);
  }

  async function restoreChat(id: string): Promise<void> {
    upsertSummary(await restoreConversationRequest(id));
  }

  async function removeChat(id: string): Promise<void> {
    await deleteConversationRequest(id);
    setSummaries((current) => current.filter((item) => item.id !== id));
    setArchivedSummaries((current) => current.filter((item) => item.id !== id));
    setLoaded((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    if (activeId === id) setActiveId(summariesRef.current.find((item) => item.id !== id && !item.archived)?.id ?? null);
  }

  async function loadArchived(): Promise<void> {
    if (archivedLoaded) return;
    if (archivedLoadPromise.current) return archivedLoadPromise.current;
    setIsLoadingArchived(true);
    setArchivedError(null);
    const promise = getArchivedConversations().then((archived) => {
      setArchivedSummaries(sortSummaries(archived));
      setArchivedLoaded(true);
    }).catch((error: unknown) => {
      console.warn("TIA: could not load archived conversations.", error);
      setArchivedError("Could not load archived conversations. Try again.");
    }).finally(() => {
      setIsLoadingArchived(false);
      archivedLoadPromise.current = null;
    });
    archivedLoadPromise.current = promise;
    return promise;
  }

  async function searchChats(query: string, includeArchived: boolean): Promise<void> {
    searchController.current?.abort();
    const generation = ++searchGeneration.current;
    setSearchError(null);
    if (!query.trim()) {
      setSearchResults(null);
      searchRequestRef.current = null;
      searchPageLoading.current = false;
      setIsSearching(false);
      return;
    }
    const controller = new AbortController();
    searchController.current = controller;
    searchRequestRef.current = { query, includeArchived, offset: 0 };
    setIsSearching(true);
    try {
      const result = await searchConversationSummaries(query, {
        includeArchived,
        limit: 50,
        signal: controller.signal,
      });
      if (generation === searchGeneration.current) {
        searchRequestRef.current.offset = result.items.length;
        setSearchResults({ items: result.items, hasMore: result.hasMore, nextOffset: result.items.length });
      }
    } catch (error: unknown) {
      if (generation === searchGeneration.current && !(error instanceof ApiError && error.code === "aborted")) {
        console.warn("TIA: conversation search failed.", error);
        setSearchError("Conversation search failed. Check the backend connection and try again.");
        setSearchResults(null);
      }
    } finally {
      if (generation === searchGeneration.current) setIsSearching(false);
    }
  }

  function clearSearch(): void {
    searchGeneration.current += 1;
    searchController.current?.abort();
    searchController.current = null;
    searchRequestRef.current = null;
    searchPageLoading.current = false;
    setIsSearching(false);
    setSearchError(null);
    setSearchResults(null);
  }

  async function loadMoreSearchResults(): Promise<void> {
    const request = searchRequestRef.current;
    const current = searchResults;
    if (!request || !current?.hasMore || isSearching || searchPageLoading.current || request.offset > 100_000) return;
    const generation = searchGeneration.current;
    const controller = new AbortController();
    searchController.current?.abort();
    searchController.current = controller;
    searchPageLoading.current = true;
    setIsSearching(true);
    setSearchError(null);
    try {
      const page = await searchConversationSummaries(request.query, {
        includeArchived: request.includeArchived,
        limit: 50,
        offset: request.offset,
        signal: controller.signal,
      });
      if (generation === searchGeneration.current) {
        const nextOffset = page.offset + page.items.length;
        request.offset = nextOffset;
        setSearchResults({ items: [...current.items, ...page.items], hasMore: page.hasMore, nextOffset });
      }
    } catch (error: unknown) {
      if (generation === searchGeneration.current && !(error instanceof ApiError && error.code === "aborted")) {
        console.warn("TIA: conversation search page failed.", error);
        setSearchError("Could not load more conversation results.");
      }
    } finally {
      searchPageLoading.current = false;
      if (generation === searchGeneration.current) setIsSearching(false);
    }
  }

  return {
    conversations: summaries,
    archivedConversations: archivedSummaries,
    activeId,
    activeSummary,
    active,
    isSynchronizing,
    loadingConversationId,
    conversationLoadError: conversationLoadErrorId === activeId ? conversationLoadError : null,
    isLoadingArchived,
    archivedLoaded,
    archivedError,
    searchResults,
    isSearching,
    searchError,
    refreshSummaries,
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
    searchResultsHasMore: searchResults?.hasMore ?? false,
  };
}
