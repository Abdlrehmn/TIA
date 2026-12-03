import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Button, type ButtonVariant } from "./Button";

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  label: string;
  icon: ReactNode;
  variant?: ButtonVariant;
  className?: string;
}

/** Square icon-only action; a visible title can be added by the caller. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({
  label,
  icon,
  variant = "subtle",
  type = "button",
  className = "",
  ...props
}, ref) {
  return (
    <Button
      {...props}
      ref={ref}
      type={type}
      aria-label={label}
      variant={variant}
      size="small"
      className={["h-11 w-11 shrink-0 rounded-lg p-0", className].filter(Boolean).join(" ")}
    >
      {icon}
    </Button>
  );
});
