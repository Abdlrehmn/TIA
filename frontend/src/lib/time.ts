import type { ConversationSummary } from "../types/chat";

/** Format a timestamp as a short local time, e.g. "14:05". */
export function formatTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || !Number.isFinite(new Date(timestamp).getTime())) return "Unknown time";
  return new Date(timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export type ConversationDateGroup = "Today" | "Yesterday" | "Previous 7 Days" | "Older";

function localDayNumber(timestamp: number): number | null {
  if (!Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

export function conversationDateGroup(timestamp: number, now = Date.now()): ConversationDateGroup {
  const day = localDayNumber(timestamp);
  const today = localDayNumber(now);
  if (day === null || today === null) return "Older";
  const age = today - day;
  if (age <= 0) return "Today";
  if (age === 1) return "Yesterday";
  if (age <= 7) return "Previous 7 Days";
  return "Older";
}

export function groupConversationsByDate(
  conversations: ConversationSummary[],
  now = Date.now(),
): Array<{ label: ConversationDateGroup; conversations: ConversationSummary[] }> {
  const labels: ConversationDateGroup[] = ["Today", "Yesterday", "Previous 7 Days", "Older"];
  const groups = new Map(labels.map((label) => [label, [] as ConversationSummary[]]));
  for (const conversation of conversations) {
    groups.get(conversationDateGroup(conversation.updatedAt, now))?.push(conversation);
  }
  return labels.flatMap((label) => {
    const items = groups.get(label) ?? [];
    items.sort((a, b) => {
      const aValid = Number.isFinite(a.updatedAt);
      const bValid = Number.isFinite(b.updatedAt);
      if (aValid !== bValid) return aValid ? -1 : 1;
      return (bValid ? b.updatedAt - a.updatedAt : 0) || a.id.localeCompare(b.id);
    });
    return items.length ? [{ label, conversations: items }] : [];
  });
}
