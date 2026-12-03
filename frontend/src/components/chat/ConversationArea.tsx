import type { Conversation } from "../../types/chat";
import { useAutoScroll } from "../../hooks/useAutoScroll";
import { MessageBubble } from "./MessageBubble";
import { WelcomeMessage } from "./WelcomeMessage";
import { AssistantLoadingSkeleton } from "./AssistantLoadingSkeleton";

interface ConversationAreaProps {
  conversation: Conversation | null;
  waitingAssistantMessageId: string | null;
  isSynchronizing: boolean;
}

/** Main conversation region: welcome state or the scrollable message list. */
export function ConversationArea({ conversation, waitingAssistantMessageId, isSynchronizing }: ConversationAreaProps) {
  const messageCount = conversation?.messages.length ?? 0;
  const scrollRef = useAutoScroll<HTMLDivElement>(messageCount);

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto" aria-busy={isSynchronizing && !conversation}>
      {isSynchronizing && !conversation ? (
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
      ) : messageCount === 0 ? (
        <WelcomeMessage />
      ) : (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 py-6">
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
