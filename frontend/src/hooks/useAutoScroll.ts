import { useEffect, useLayoutEffect, useRef } from "react";

/** Stay pinned while the reader is at the bottom; preserve position otherwise. */
export function useAutoScroll<T extends HTMLElement>(contentVersion: string | number, conversationId: string | null) {
  const ref = useRef<T | null>(null);
  const wasAtBottom = useRef(true);
  const previousConversation = useRef(conversationId);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const updatePosition = () => {
      wasAtBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 96;
    };
    element.addEventListener("scroll", updatePosition, { passive: true });
    updatePosition();
    return () => element.removeEventListener("scroll", updatePosition);
  }, []);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const changedConversation = previousConversation.current !== conversationId;
    previousConversation.current = conversationId;
    if (changedConversation || wasAtBottom.current) {
      element.scrollTop = element.scrollHeight;
      wasAtBottom.current = true;
    }
  }, [contentVersion, conversationId]);

  return ref;
}
