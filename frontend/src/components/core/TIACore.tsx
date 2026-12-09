import { useEffect, useMemo, useState, type ComponentType, type CSSProperties } from "react";
import CrystalizedBall from "./CrystalizedBall.jsx";

export type TIACoreState = "idle" | "thinking" | "listening" | "speaking" | "error";

interface CrystalizedBallProps {
  preset: "plasma";
  color: string;
  theme: "dark" | "light";
  size: number;
  crackle: number;
  fill: number;
  interactive: boolean;
  hoverStrength: number;
  strands: number;
  flares: number;
  glow: number;
  sparks: number;
  particleCount: number;
  motion: "rise" | "fall" | "drift" | "orbit";
  depth: number;
  sway: number;
  twinkle: number;
  haze: number;
  dustSpeed: number;
  speed: number;
  className: string;
  style: CSSProperties;
}

const TypedCrystalizedBall = CrystalizedBall as ComponentType<CrystalizedBallProps>;
const CORE_CYAN = "#06b6d4";

interface TIACoreProps {
  state: TIACoreState;
  size?: number | string;
  className?: string;
  label?: string;
  decorative?: boolean;
  /** Optional real measured amplitude (0..1); no amplitude is invented. */
  audioLevel?: number | null;
}

const STATE_SPEED: Record<TIACoreState, number> = {
  idle: 1,
  listening: 1.07,
  thinking: 1.15,
  speaking: 1.09,
  error: 0.45,
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function readTheme(): "dark" | "light" {
  const mode = document.documentElement.dataset.theme;
  if (mode === "light") return "light";
  if (mode === "system" && window.matchMedia("(prefers-color-scheme: light)").matches) return "light";
  return "dark";
}

/** TIA's five-state Core, rendered by the React Bits CrystalizedBall source. */
export function TIACore({
  state,
  size = 72,
  className = "",
  label,
  decorative = false,
  audioLevel,
}: TIACoreProps) {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  useEffect(() => {
    const root = document.documentElement;
    const systemTheme = window.matchMedia("(prefers-color-scheme: light)");
    const updateTheme = () => setTheme(readTheme());
    const observer = new MutationObserver(updateTheme);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    systemTheme.addEventListener("change", updateTheme);
    updateTheme();
    return () => {
      observer.disconnect();
      systemTheme.removeEventListener("change", updateTheme);
    };
  }, []);

  const measuredLevel = typeof audioLevel === "number" && Number.isFinite(audioLevel)
    ? clamp(audioLevel, 0, 1)
    : 0;
  const coreStyle = useMemo<CSSProperties>(() => ({
    opacity: state === "error" ? 0.78 : 1,
    transition: "opacity 360ms ease",
  }), [state]);
  const rootStyle = {
    "--tia-core-size": typeof size === "number" ? `${size}px` : size,
  } as CSSProperties;

  return (
    <div
      className={`tia-core tia-core--${state} ${className}`.trim()}
      data-state={state}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : label ?? `TIA Core, ${state}`}
      aria-hidden={decorative ? true : undefined}
      style={rootStyle}
    >
      <TypedCrystalizedBall
        preset="plasma"
        color={CORE_CYAN}
        theme={theme}
        size={0.7}
        crackle={0.65}
        fill={0.7}
        interactive
        hoverStrength={0.7}
        strands={8}
        flares={0.7}
        glow={0.95}
        sparks={0.8}
        particleCount={24500}
        motion="orbit"
        depth={0.8}
        sway={0.6}
        twinkle={0.6}
        haze={1.1}
        dustSpeed={1.65}
        speed={clamp(STATE_SPEED[state] + measuredLevel * 0.2, 0.3, 1.5)}
        className="tia-core__crystal"
        style={coreStyle}
      />
    </div>
  );
}
