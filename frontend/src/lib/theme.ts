/** Small, non-persistent theme and accent helpers for future appearance UI. */

export type ThemeMode = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";

export const DEFAULT_ACCENT = "#36d9f5";

export interface AccentTokens {
  accent: string;
  hover: string;
  active: string;
  muted: string;
  glow: string;
  text: string;
  onAccent: string;
  focusRing: string;
}

export interface AppearanceOptions {
  mode: ThemeMode;
  accent?: string;
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

const ACCENT_PROPERTIES = [
  "--tia-accent",
  "--tia-accent-hover",
  "--tia-accent-active",
  "--tia-accent-muted",
  "--tia-accent-glow",
  "--tia-accent-text",
  "--tia-on-accent",
  "--tia-focus-ring",
] as const;

/** Normalize #RGB or #RRGGBB input. Return null for malformed values. */
export function normalizeHex(value: string): string | null {
  const trimmed = value.trim();
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (!match) return null;
  const digits = match[1];
  const expanded = digits.length === 3
    ? [...digits].map((digit) => digit + digit).join("")
    : digits;
  return "#" + expanded.toLowerCase();
}

function parseHex(value: string): RGB {
  const normalized = normalizeHex(value);
  if (!normalized) throw new TypeError("Expected a 3- or 6-digit HEX color.");
  const digits = normalized.slice(1);
  return {
    r: Number.parseInt(digits.slice(0, 2), 16),
    g: Number.parseInt(digits.slice(2, 4), 16),
    b: Number.parseInt(digits.slice(4, 6), 16),
  };
}

function toHex({ r, g, b }: RGB): string {
  const channels = [r, g, b].map((channel) => Math.round(channel).toString(16).padStart(2, "0"));
  return "#" + channels.join("");
}

function mix(color: RGB, other: RGB, amount: number): RGB {
  return {
    r: color.r + (other.r - color.r) * amount,
    g: color.g + (other.g - color.g) * amount,
    b: color.b + (other.b - color.b) * amount,
  };
}

function linearize(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(color: RGB): number {
  return 0.2126 * linearize(color.r) + 0.7152 * linearize(color.g) + 0.0722 * linearize(color.b);
}

function contrastRatio(first: RGB, second: RGB): number {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function contrastSafeColor(color: RGB, background: RGB, minimum: number): RGB {
  if (contrastRatio(color, background) >= minimum) return color;
  const black = { r: 0, g: 0, b: 0 };
  const white = { r: 255, g: 255, b: 255 };
  const target = contrastRatio(black, background) >= contrastRatio(white, background) ? black : white;
  for (let amount = 0.02; amount <= 1; amount += 0.02) {
    const candidate = mix(color, target, amount);
    if (contrastRatio(candidate, background) >= minimum) return candidate;
  }
  return target;
}

function rgba({ r, g, b }: RGB, alpha: number): string {
  return "rgb(" + Math.round(r) + " " + Math.round(g) + " " + Math.round(b) + " / " + alpha + ")";
}

/** Derive stable interaction colors and contrast-aware text/focus colors. */
export function deriveAccentTokens(hex: string, theme: ResolvedTheme = "dark"): AccentTokens {
  const normalized = normalizeHex(hex);
  if (!normalized) throw new TypeError("Expected a 3- or 6-digit HEX color.");

  const accent = parseHex(normalized);
  const surface = parseHex(theme === "dark" ? "#10243a" : "#ffffff");
  const text = contrastSafeColor(accent, surface, 4.5);
  const focusRing = contrastSafeColor(accent, surface, 3);
  const black = { r: 0, g: 0, b: 0 };
  const white = { r: 255, g: 255, b: 255 };
  const onAccent = contrastRatio(black, accent) >= contrastRatio(white, accent) ? black : white;

  return {
    accent: normalized,
    hover: toHex(mix(accent, white, 0.12)),
    active: toHex(mix(accent, black, 0.1)),
    muted: rgba(accent, 0.14),
    glow: rgba(accent, 0.2),
    text: toHex(text),
    onAccent: toHex(onAccent),
    focusRing: toHex(focusRing),
  };
}

function resolvedTheme(mode: ThemeMode, media?: MediaQueryList): ResolvedTheme {
  if (mode !== "system") return mode;
  return media?.matches ? "light" : "dark";
}

function applyAccent(root: HTMLElement, hex: string | undefined, theme: ResolvedTheme): void {
  if (hex === undefined) {
    resetAccentColor(root);
    return;
  }
  const tokens = deriveAccentTokens(hex, theme);
  root.style.setProperty("--tia-accent", tokens.accent);
  root.style.setProperty("--tia-accent-hover", tokens.hover);
  root.style.setProperty("--tia-accent-active", tokens.active);
  root.style.setProperty("--tia-accent-muted", tokens.muted);
  root.style.setProperty("--tia-accent-glow", tokens.glow);
  root.style.setProperty("--tia-accent-text", tokens.text);
  root.style.setProperty("--tia-on-accent", tokens.onAccent);
  root.style.setProperty("--tia-focus-ring", tokens.focusRing);
}

/** Apply a preview or active theme in memory. This helper does not persist it. */
export function applyAppearance(
  options: AppearanceOptions,
  root: HTMLElement = document.documentElement,
): () => void {
  root.dataset.theme = options.mode;
  const media = options.mode === "system"
    ? window.matchMedia("(prefers-color-scheme: light)")
    : undefined;
  const updateAccentForSystemTheme = () => {
    applyAccent(root, options.accent, resolvedTheme(options.mode, media));
  };
  updateAccentForSystemTheme();

  if (media) media.addEventListener("change", updateAccentForSystemTheme);
  return () => media?.removeEventListener("change", updateAccentForSystemTheme);
}

/** Restore the stylesheet's cyan defaults without changing the selected theme. */
export function resetAccentColor(root: HTMLElement = document.documentElement): void {
  for (const property of ACCENT_PROPERTIES) root.style.removeProperty(property);
}
