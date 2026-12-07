/**
 * Animation state for the TIA Core: per-state targets, smooth interpolation
 * and the accumulated phases the renderer reads every frame.
 *
 * All motion is time based. Speeds are interpolated, and positions are
 * integrated from the interpolated speeds, so state changes never make the
 * object jump or reverse.
 */

export type TIACoreState = "idle" | "thinking" | "listening" | "speaking" | "error";
export type CoreQuality = "high" | "medium" | "low";
export type RGB = [number, number, number];

export interface CoreParams {
  /** Shell rotation speed, rad/s. */
  rot: number;
  /** Breathing amplitude (fraction of radius). */
  breathe: number;
  energy: number;
  turb: number;
  coreScale: number;
  halo: number;
  shell: number;
  edge: number;
  flow: number;
  orbit: number;
  particle: number;
  particleAlpha: number;
  ripple: number;
  wave: number;
  warn: number;
  pulse: number;
  tilt: number;
  heads: number;
  scan: number;
}

export const STATE_TARGETS: Record<TIACoreState, CoreParams> = {
  idle: {
    rot: 0.1, breathe: 0.016, energy: 0.64, turb: 0.35, coreScale: 1, halo: 0.82, shell: 0.82, edge: 0.74,
    flow: 0.12, orbit: 1, particle: 1, particleAlpha: 0.55, ripple: 0, wave: 0, warn: 0, pulse: 0,
    tilt: 0.04, heads: 0.75, scan: 0.28,
  },
  listening: {
    rot: 0.14, breathe: 0.02, energy: 0.92, turb: 0.55, coreScale: 1.04, halo: 1.05, shell: 0.96, edge: 0.86,
    flow: 0.3, orbit: 1.7, particle: 1.6, particleAlpha: 0.82, ripple: 1, wave: 0, warn: 0, pulse: 0,
    tilt: 0.05, heads: 0.95, scan: 0.45,
  },
  thinking: {
    rot: 0.26, breathe: 0.014, energy: 0.86, turb: 1, coreScale: 1, halo: 0.95, shell: 0.9, edge: 1,
    flow: 1, orbit: 2.1, particle: 2.2, particleAlpha: 0.88, ripple: 0, wave: 0, warn: 0, pulse: 0,
    tilt: 0.07, heads: 1, scan: 0.9,
  },
  speaking: {
    rot: 0.16, breathe: 0.018, energy: 1, turb: 0.65, coreScale: 1, halo: 1.1, shell: 1, edge: 0.92,
    flow: 0.36, orbit: 1.4, particle: 1.3, particleAlpha: 0.76, ripple: 0, wave: 1, warn: 0, pulse: 1,
    tilt: 0.05, heads: 0.9, scan: 0.5,
  },
  error: {
    rot: 0.035, breathe: 0.01, energy: 0.3, turb: 0.15, coreScale: 0.94, halo: 0.36, shell: 0.55, edge: 0.42,
    flow: 0, orbit: 0.35, particle: 0.3, particleAlpha: 0.25, ripple: 0, wave: 0, warn: 1, pulse: 0,
    tilt: 0.02, heads: 0.3, scan: 0.08,
  },
};

const PARAM_KEYS = Object.keys(STATE_TARGETS.idle) as (keyof CoreParams)[];

/** Everything the renderer needs for one frame. */
export interface CoreFrame extends CoreParams {
  time: number;
  spin: number;
  orbitT: number;
  particleT: number;
  flowT: number;
  rippleT: number;
  waveT: number;
  scanPos: number;
  /** Breathing multiplier applied to the shell geometry (~1). */
  breath: number;
  /** Final energy / core scale after the speaking pulse and audio level. */
  energyEff: number;
  coreScaleEff: number;
  pitch: number;
  roll: number;
}

const TAU = 0.42; // seconds, exponential smoothing time constant
const STATIC_TIME = 2.6; // pleasing fixed pose used for reduced-motion rendering

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export class CoreAnimator {
  private readonly current: CoreParams = { ...STATE_TARGETS.idle };
  private time = 0;
  private spin = 0.7;
  private orbitT = 3;
  private particleT = 5;
  private flowT = 11;
  private rippleT = 0;
  private waveT = 0;
  private scanT = 0;
  private level = 0;
  readonly frame: CoreFrame;

  constructor() {
    this.frame = this.compose(null);
  }

  /** Jump straight to a state (used for reduced-motion rendering). */
  snap(state: TIACoreState): void {
    Object.assign(this.current, STATE_TARGETS[state]);
    this.time = STATIC_TIME;
    this.compose(null);
  }

  /**
   * Advance the simulation.
   * @param audioLevel Real, measured amplitude in 0..1, or null/undefined when
   *   no measurement exists. It is never synthesised here.
   */
  step(dt: number, state: TIACoreState, audioLevel: number | null | undefined): CoreFrame {
    const target = STATE_TARGETS[state];
    const blend = 1 - Math.exp(-dt / TAU);
    for (const key of PARAM_KEYS) this.current[key] += (target[key] - this.current[key]) * blend;

    const measured = typeof audioLevel === "number" && Number.isFinite(audioLevel) ? clamp01(audioLevel) : null;
    this.level += ((measured ?? 0) - this.level) * (1 - Math.exp(-dt / 0.09));

    this.time += dt;
    this.spin += this.current.rot * dt;
    this.orbitT += this.current.orbit * dt;
    this.particleT += this.current.particle * dt;
    this.flowT += (0.35 + this.current.turb * 0.85) * dt;
    this.rippleT += dt * (0.6 + this.current.ripple * 0.4);
    this.waveT += dt * (0.6 + this.current.wave * 0.5);
    this.scanT += dt * (0.1 + this.current.scan * 0.3);
    return this.compose(measured);
  }

  private compose(measured: number | null): CoreFrame {
    const c = this.current;
    const time = this.time;

    // Speaking: follow the measured amplitude when one exists; otherwise a
    // calm, deliberate rhythmic pulse (a stylistic motion, not an audio value).
    const rhythm = 0.5 + 0.5 * Math.sin(time * Math.PI * 2 * 0.9) * (0.88 + 0.12 * Math.sin(time * 2.3));
    const pulseSignal = measured !== null ? this.level : rhythm;
    const pulse = c.pulse * (pulseSignal - 0.5);
    const listenBoost = measured !== null ? this.level * c.ripple * 0.35 : 0;

    const breath = 1 + c.breathe * Math.sin((time * Math.PI * 2) / 7.2);
    const frame: CoreFrame = {
      ...c,
      time,
      spin: this.spin,
      orbitT: this.orbitT,
      particleT: this.particleT,
      flowT: this.flowT,
      rippleT: this.rippleT,
      waveT: this.waveT,
      scanPos: (this.scanT % 2.6) - 1.3,
      breath,
      energyEff: c.energy * (1 + pulse * 0.4) + listenBoost,
      coreScaleEff: c.coreScale * (1 + (breath - 1) * 1.6) * (1 + pulse * 0.07),
      pitch: -0.24 + Math.sin(time * 0.13) * c.tilt,
      roll: 0.04 + Math.sin(time * 0.09) * c.tilt * 0.5,
    };
    if (this.frame === undefined) return frame;
    Object.assign(this.frame, frame);
    return this.frame;
  }
}

// ------------------------------------------------------------------ quality --

export interface QualitySettings {
  dprCap: number;
  particles: number;
  steps: number;
  octaves: number;
  faces: boolean;
  latticeNodes: boolean;
  trail: number;
  /** Minimum milliseconds between rendered frames (0 = every display frame). */
  frameMs: number;
}

export const QUALITY: Record<CoreQuality, QualitySettings> = {
  high: { dprCap: 2, particles: 360, steps: 28, octaves: 3, faces: true, latticeNodes: true, trail: 6, frameMs: 0 },
  medium: { dprCap: 1.5, particles: 200, steps: 18, octaves: 3, faces: true, latticeNodes: true, trail: 4, frameMs: 1000 / 45 },
  low: { dprCap: 1, particles: 90, steps: 10, octaves: 2, faces: false, latticeNodes: false, trail: 3, frameMs: 1000 / 30 },
};

export const QUALITY_ORDER: CoreQuality[] = ["high", "medium", "low"];

// ------------------------------------------------------------------ palette --

export interface CorePalette {
  deep: RGB;
  cyan: RGB;
  ice: RGB;
  white: RGB;
  blue: RGB;
  accent: RGB;
  warn: RGB;
}

const DEFAULT_PALETTE: CorePalette = {
  deep: [0.03, 0.36, 0.66],
  cyan: [0.5, 0.91, 0.96],
  ice: [0.65, 0.86, 0.92],
  white: [0.82, 0.96, 1],
  blue: [0.56, 0.68, 0.92],
  accent: [0.21, 0.85, 0.96],
  warn: [1, 0.48, 0.52],
};

function parseColor(value: string, fallback: RGB): RGB {
  const text = value.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((digit) => digit + digit).join("") : hex[1];
    return [
      Number.parseInt(digits.slice(0, 2), 16) / 255,
      Number.parseInt(digits.slice(2, 4), 16) / 255,
      Number.parseInt(digits.slice(4, 6), 16) / 255,
    ];
  }
  const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i.exec(text);
  if (rgb) return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255];
  return fallback;
}

/** Read the live TIA design tokens so accent and theme changes carry through. */
export function readCorePalette(): CorePalette {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: RGB): RGB => parseColor(style.getPropertyValue(name), fallback);
  return {
    deep: DEFAULT_PALETTE.deep,
    cyan: read("--tia-core-node", DEFAULT_PALETTE.cyan),
    ice: read("--tia-core-wire", DEFAULT_PALETTE.ice),
    white: read("--tia-core-highlight", DEFAULT_PALETTE.white),
    blue: read("--tia-core-blue", DEFAULT_PALETTE.blue),
    accent: read("--tia-accent", DEFAULT_PALETTE.accent),
    warn: read("--tia-error", DEFAULT_PALETTE.warn),
  };
}
