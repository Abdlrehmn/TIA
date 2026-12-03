import { forwardRef, type ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "accent" | "secondary" | "subtle" | "danger";
export type ButtonSize = "small" | "medium";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const variants: Record<ButtonVariant, string> = {
  primary: "border border-accent/35 bg-accent text-on-accent hover:bg-accent-hover active:bg-accent-active",
  accent: "border border-accent/30 bg-accent/10 text-accent-text hover:bg-accent/15 active:bg-accent/20",
  secondary: "border border-hairline bg-raised text-ink hover:border-accent/40 hover:bg-raised/80 active:bg-surface",
  subtle: "border border-transparent bg-transparent text-muted hover:bg-raised hover:text-ink active:bg-surface",
  danger: "border border-error/35 bg-error/10 text-error hover:bg-error/15 active:bg-error/20",
};

const sizes: Record<ButtonSize, string> = {
  small: "min-h-8 gap-1.5 rounded-md px-2.5 text-xs",
  medium: "min-h-10 gap-2 rounded-lg px-3.5 text-sm",
};

/** Shared text button with consistent keyboard and disabled states. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({
  variant = "secondary",
  size = "medium",
  type = "button",
  className = "",
  ...props
}, ref) {
  return (
    <button
      {...props}
      ref={ref}
      type={type}
      className={[
        "inline-flex items-center justify-center font-medium transition-colors duration-fast ease-standard focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        sizes[size],
        variants[variant],
        className,
      ].filter(Boolean).join(" ")}
    />
  );
});
