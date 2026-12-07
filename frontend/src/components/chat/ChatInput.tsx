import { useRef, useState } from "react";
import type { ChangeEvent, FormEvent, KeyboardEvent } from "react";
import { Mic, SendHorizontal, Square } from "lucide-react";
import { IconButton } from "../ui/IconButton";
import { Textarea } from "../ui/Textarea";

interface ChatInputProps {
  onSend: (text: string) => void;
  onStop: () => void;
  isSending: boolean;
  disabled?: boolean;
  isSendingInBackground?: boolean;
  backgroundConversationTitle?: string;
}

/**
 * Bottom input bar: working text input + send button, and the microphone
 * button as a visual placeholder only (voice input arrives in a later
 * phase, so it is rendered disabled with an honest tooltip).
 */
export function ChatInput({
  onSend,
  onStop,
  isSending,
  disabled = false,
  isSendingInBackground = false,
  backgroundConversationTitle,
}: ChatInputProps) {
  const [text, setText] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const canSend = text.trim().length > 0;

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    onSend(text);
    setText("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
  }

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    const textarea = event.currentTarget;
    setText(textarea.value);
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
    textarea.style.overflowY = textarea.scrollHeight > 160 ? "auto" : "hidden";
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <form onSubmit={submit} className="border-t border-hairline/80 bg-abyss/95 px-4 py-3 sm:px-6 sm:py-4">
      <div className="mx-auto flex w-full max-w-4xl items-end gap-2.5 rounded-2xl border border-hairline bg-surface p-2 shadow-surface focus-within:border-accent/35 focus-within:shadow-focus">
        <Textarea
          ref={textareaRef}
          value={text}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          disabled={isSending || disabled}
          rows={1}
          placeholder="Message TIA… (English or Roman Urdu)"
          aria-label="Message input"
          className="max-h-40 min-h-11 flex-1 resize-none border-0 bg-transparent px-3 py-2.5 focus:border-transparent focus:ring-0"
        />
        {isSending ? (
          <IconButton
            onClick={onStop}
            label={isSendingInBackground ? "Stop response in another conversation" : "Stop generation"}
            title={isSendingInBackground ? "Stop response in another conversation" : "Stop generation"}
            variant="accent"
            className="rounded-xl"
            icon={<Square size={16} fill="currentColor" />}
          />
        ) : (
          <IconButton
            type="submit"
            disabled={!canSend || disabled}
            label="Send message"
            variant="accent"
            className="rounded-xl"
            icon={<SendHorizontal size={18} />}
          />
        )}
        <button
          type="button"
          disabled
          title="Microphone input is not implemented yet — coming in a later phase."
          aria-label="Microphone (not implemented yet)"
          className="flex h-11 w-11 shrink-0 cursor-not-allowed items-center justify-center rounded-xl border border-hairline bg-raised/50 text-faint"
        >
          <Mic size={18} />
        </button>
      </div>
      <p className="mx-auto mt-2 flex w-full max-w-4xl justify-between gap-3 px-1 text-[10px] text-faint sm:text-[11px]">
        <span>{isSending
          ? isSendingInBackground
            ? `Response running in ${backgroundConversationTitle || "another conversation"} · Stop to cancel`
            : "TIA is responding · Stop to cancel"
          : "Enter to send · Shift+Enter for a new line"}</span>
        <span aria-live="polite">{isSending ? (isSendingInBackground ? "Background response running" : "Generating response") : ""}</span>
      </p>
    </form>
  );
}
