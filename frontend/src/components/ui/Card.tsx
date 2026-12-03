import type { ComponentPropsWithoutRef } from "react";

/** Semantic section card used for grouped settings and status content. */
export function Card({ className = "", ...props }: ComponentPropsWithoutRef<"section">) {
  return (
    <section
      {...props}
      className={["rounded-xl border border-hairline shadow-surface", className].filter(Boolean).join(" ")}
    />
  );
}
