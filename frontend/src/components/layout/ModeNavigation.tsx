import { MessageSquareText, Mic2 } from "lucide-react";

export type PrimaryMode = "voice" | "chat";

interface ModeNavigationProps {
  mode: PrimaryMode;
  onNavigateVoice: () => void;
  onNavigateChat: () => void;
  compact?: boolean;
}

export function ModeNavigation({ mode, onNavigateVoice, onNavigateChat, compact = false }: ModeNavigationProps) {
  const baseClass = "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
  const inactiveClass = "text-muted hover:bg-raised/70 hover:text-ink";
  const activeClass = "bg-accent-muted text-accent-text";

  return (
    <nav aria-label="Primary navigation" className="inline-flex items-center gap-1 rounded-xl border border-hairline/70 bg-surface/60 p-1">
      <button
        type="button"
        aria-label="Voice mode"
        aria-current={mode === "voice" ? "page" : undefined}
        onClick={onNavigateVoice}
        className={`${baseClass} ${mode === "voice" ? activeClass : inactiveClass}`}
      >
        <Mic2 size={15} aria-hidden="true" />
        <span className={compact ? "hidden sm:inline" : undefined}>Voice</span>
      </button>
      <button
        type="button"
        aria-label="Chat mode"
        aria-current={mode === "chat" ? "page" : undefined}
        onClick={onNavigateChat}
        className={`${baseClass} ${mode === "chat" ? activeClass : inactiveClass}`}
      >
        <MessageSquareText size={15} aria-hidden="true" />
        <span className={compact ? "hidden sm:inline" : undefined}>Chat</span>
      </button>
    </nav>
  );
}
