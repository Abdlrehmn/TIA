import type { Conversation } from "../../types/chat";
import { useAutoScroll } from "../../hooks/useAutoScroll";
import { MessageBubble } from "./MessageBubble";
import { WelcomeMessage } from "./WelcomeMessage";
import { AssistantLoadingSkeleton } from "./AssistantLoadingSkeleton";

interface ConversationAreaProps {
  conversation: Conversation | null;
  waitingAssistantMessageId: string | null;
  isSynchronizing: boolean;
  isLoadingConversation: boolean;
  conversationLoadError: string | null;
  onRetryLoad: () => void;
}

/** Main conversation region: welcome state or the scrollable message list. */
export function ConversationArea({
  conversation,
  waitingAssistantMessageId,
  isSynchronizing,
  isLoadingConversation,
  conversationLoadError,
  onRetryLoad,
}: ConversationAreaProps) {
  const messageCount = conversation?.messages.length ?? 0;
  const lastMessage = conversation?.messages.at(-1);
  const contentVersion = `${messageCount}:${lastMessage?.id ?? ""}:${lastMessage?.content.length ?? 0}`;
  const scrollRef = useAutoScroll<HTMLDivElement>(contentVersion, conversation?.id ?? null);

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-busy={(isSynchronizing || isLoadingConversation) && !conversation}>
      {conversationLoadError && conversation && (
        <div className="mx-auto mt-3 flex max-w-4xl items-center justify-between gap-3 rounded-lg border border-error/20 bg-error/5 px-3 py-2 text-xs text-error" role="alert">
          <span>{conversationLoadError} Showing the locally cached messages.</span>
          <button type="button" onClick={onRetryLoad} className="shrink-0 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus-ring">Retry</button>
        </div>
      )}
      {(isSynchronizing || isLoadingConversation) && !conversation ? (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-6 py-8" role="status" aria-label="Loading conversation history">
          <div aria-hidden="true" className="w-[min(70%,32rem)] space-y-3 rounded-2xl border border-hairline bg-surface px-4 py-4">
            <div className="h-3 w-32 animate-pulse rounded-full bg-raised" />
            <div className="h-2.5 w-full animate-pulse rounded-full bg-raised/80" />
            <div className="h-2.5 w-[78%] animate-pulse rounded-full bg-raised/80" />
          </div>
          <div aria-hidden="true" className="ml-auto w-[min(56%,24rem)] space-y-3 rounded-2xl border border-accent/20 bg-accent/5 px-4 py-4">
            <div className="h-2.5 w-full animate-pulse rounded-full bg-raised/80" />
            <div className="h-2.5 w-[62%] animate-pulse rounded-full bg-raised/80" />
          </div>
        </div>
      ) : conversationLoadError && !conversation ? (
        <div className="mx-auto flex min-h-full max-w-lg flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-sm text-error" role="alert">{conversationLoadError}</p>
          <button type="button" onClick={onRetryLoad} className="rounded-lg border border-hairline bg-raised px-3 py-2 text-xs text-ink hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus-ring">Retry loading conversation</button>
        </div>
      ) : messageCount === 0 ? (
        <div className="mx-auto flex min-h-full w-full max-w-5xl items-center justify-center">
          <WelcomeMessage />
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-7 px-5 py-7 sm:px-8 sm:py-9">
          {conversation?.messages.map((message) => {
            const isUnstartedAssistant = message.role === "assistant" &&
              message.content.length === 0 && message.completed === false;
            if (isUnstartedAssistant && message.id !== waitingAssistantMessageId) return null;
            if (isUnstartedAssistant) {
              return <AssistantLoadingSkeleton key={message.id} createdAt={message.createdAt} />;
            }
            return <MessageBubble key={message.id} message={message} />;
          })}
        </div>
      )}
    </div>
  );
}
