import type { HTMLAttributes } from "react";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "error" | "info";

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

const tones: Record<BadgeTone, string> = {
  neutral: "border-hairline bg-raised/50 text-muted",
  accent: "border-accent/25 bg-accent/10 text-accent-text",
  success: "border-success/25 bg-success/10 text-success",
  warning: "border-warning/25 bg-warning/10 text-warning",
  error: "border-error/25 bg-error/10 text-error",
  info: "border-info/25 bg-info/10 text-info",
};

/** Compact semantic status label; pair color with text or an icon. */
export function Badge({ tone = "neutral", className = "", ...props }: BadgeProps) {
  return (
    <span
      {...props}
      className={["inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium", tones[tone], className].filter(Boolean).join(" ")}
    />
  );
}
