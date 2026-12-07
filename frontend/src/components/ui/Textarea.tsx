import { forwardRef, type TextareaHTMLAttributes } from "react";

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {}

/** Shared multiline field foundation for chat and future settings forms. */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ className = "", ...props }, ref) {
  return (
    <textarea
      {...props}
      ref={ref}
      className={[
        "min-w-0 rounded-lg border border-hairline bg-surface px-3 py-2.5 text-sm leading-relaxed text-ink transition-colors duration-fast placeholder:text-faint focus:border-focus-ring focus:outline-none focus:ring-2 focus:ring-focus-ring/20 disabled:cursor-not-allowed disabled:opacity-55",
        className,
      ].filter(Boolean).join(" ")}
    />
  );
});
