import { useEffect, useRef, type CSSProperties } from "react";

export type TIACoreState = "idle" | "thinking" | "listening" | "speaking" | "error";

interface TIACoreProps {
  state: TIACoreState;
  size?: number | string;
  className?: string;
  label?: string;
  decorative?: boolean;
}

interface Point3D {
  x: number;
  y: number;
  z: number;
}

type Triangle = readonly [number, number, number];
type Edge = readonly [number, number];

const PHI = (1 + Math.sqrt(5)) / 2;

function normalize(point: Point3D): Point3D {
  const length = Math.hypot(point.x, point.y, point.z);
  return { x: point.x / length, y: point.y / length, z: point.z / length };
}

function createIcosphere(): { vertices: Point3D[]; faces: Triangle[]; edges: Edge[] } {
  const vertices: Point3D[] = [
    [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
    [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
    [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
  ].map(([x, y, z]) => normalize({ x, y, z }));

  let faces: Triangle[] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  const midpointCache = new Map<string, number>();
  const midpoint = (first: number, second: number): number => {
    const key = first < second ? `${first}:${second}` : `${second}:${first}`;
    const cached = midpointCache.get(key);
    if (cached !== undefined) return cached;
    const a = vertices[first];
    const b = vertices[second];
    const index = vertices.push(normalize({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })) - 1;
    midpointCache.set(key, index);
    return index;
  };

  for (let subdivision = 0; subdivision < 2; subdivision += 1) {
    faces = faces.flatMap(([a, b, c]) => {
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]] as Triangle[];
    });
  }

  const edgeMap = new Map<string, Edge>();
  for (const [a, b, c] of faces) {
    for (const [first, second] of [[a, b], [b, c], [c, a]] as const) {
      const key = first < second ? `${first}:${second}` : `${second}:${first}`;
      edgeMap.set(key, [first, second]);
    }
  }

  return { vertices, faces, edges: [...edgeMap.values()] };
}

const ICOSPHERE = createIcosphere();
const FRAME_INTERVAL_MS = 1000 / 30;
const CAMERA_DISTANCE = 3.7;
const FOCAL_LENGTH = 3.2;

function readThemeColor(property: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(property).trim() || fallback;
}

/**
 * Reusable geometric hologram. A subdivided icosahedron supplies the actual
 * triangular mesh; Canvas performs perspective projection and depth shading.
 */
export function TIACore({
  state,
  size = 72,
  className = "",
  label,
  decorative = false,
}: TIACoreProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  const drawRef = useRef<() => void>(() => undefined);
  stateRef.current = state;
  const style = {
    "--tia-core-size": typeof size === "number" ? `${size}px` : size,
  } as CSSProperties;
  const densityClass = typeof size === "number" && size < 80 ? "tia-core--compact" : "";

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) {
      console.warn("TIA Core: this WebView could not create a 2D canvas context.");
      return;
    }

    let width = 0;
    let height = 0;
    let yaw = 0.24;
    let pitch = -0.12;
    let previousFrame = 0;
    let animationFrame = 0;
    let isVisible = document.visibilityState === "visible";
    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let wireColor = "#a7dceb";
    let backColor = "#8fadeb";
    let highlightColor = "#d2f5ff";
    let accentColor = "#36d9f5";

    const updatePalette = () => {
      wireColor = readThemeColor("--tia-core-wire", wireColor);
      backColor = readThemeColor("--tia-core-blue", backColor);
      highlightColor = readThemeColor("--tia-core-highlight", highlightColor);
      accentColor = readThemeColor("--tia-accent", accentColor);
      draw();
    };

    const project = (point: Point3D, radius: number, centerX: number, centerY: number, yawOffset = 0) => {
      const cosYaw = Math.cos(yaw + yawOffset);
      const sinYaw = Math.sin(yaw + yawOffset);
      const rotatedX = point.x * cosYaw - point.z * sinYaw;
      const rotatedZ = point.x * sinYaw + point.z * cosYaw;
      const cosPitch = Math.cos(pitch);
      const sinPitch = Math.sin(pitch);
      const rotatedY = point.y * cosPitch - rotatedZ * sinPitch;
      const depth = point.y * sinPitch + rotatedZ * cosPitch;
      const perspective = FOCAL_LENGTH / (CAMERA_DISTANCE - depth);
      return {
        x: centerX + rotatedX * radius * perspective,
        y: centerY + rotatedY * radius * perspective,
        depth,
      };
    };

    function draw() {
      if (!canvas || !context || width <= 0 || height <= 0) return;
      const activeState = stateRef.current;
      const lineOpacity = activeState === "thinking" ? 1 : activeState === "listening" ? 1.08 : activeState === "error" ? 0.48 : 0.78;
      context.clearRect(0, 0, width, height);

      const centerX = width / 2;
      const centerY = height / 2;
      const radius = Math.min(width, height) * 0.51;
      const projected = ICOSPHERE.vertices.map((vertex) => project(vertex, radius, centerX, centerY));

      // Two restrained radial washes create a lit glass volume without a
      // heavy blur filter or an additional render layer.
      const atmosphere = context.createRadialGradient(
        centerX - radius * 0.24, centerY - radius * 0.32, radius * 0.04,
        centerX, centerY, radius * 1.02,
      );
      atmosphere.addColorStop(0, highlightColor);
      atmosphere.addColorStop(0.46, accentColor);
      atmosphere.addColorStop(1, "transparent");
      context.beginPath();
      context.arc(centerX, centerY, radius, 0, Math.PI * 2);
      context.fillStyle = atmosphere;
      context.globalAlpha = activeState === "error" ? 0.08 : activeState === "listening" ? 0.2 : activeState === "thinking" ? 0.16 : 0.12;
      context.fill();

      // A very faint front-face wash gives the triangular linework depth
      // without filling the sphere like a glass ball.
      context.beginPath();
      for (const [a, b, c] of ICOSPHERE.faces) {
        if ((projected[a].depth + projected[b].depth + projected[c].depth) / 3 < 0.1) continue;
        context.moveTo(projected[a].x, projected[a].y);
        context.lineTo(projected[b].x, projected[b].y);
        context.lineTo(projected[c].x, projected[c].y);
        context.closePath();
      }
      context.fillStyle = wireColor;
      context.globalAlpha = activeState === "thinking" ? 0.042 : 0.024;
      context.fill();

      const buckets = Array.from({ length: 6 }, () => new Path2D());
      const depths = Array.from({ length: 6 }, () => 0);
      const counts = Array.from({ length: 6 }, () => 0);
      for (const [a, b] of ICOSPHERE.edges) {
        const first = projected[a];
        const second = projected[b];
        const averageDepth = (first.depth + second.depth) / 2;
        const bucket = Math.min(5, Math.max(0, Math.floor((averageDepth + 1) * 3)));
        buckets[bucket].moveTo(first.x, first.y);
        buckets[bucket].lineTo(second.x, second.y);
        depths[bucket] += averageDepth;
        counts[bucket] += 1;
      }

      for (let bucket = 0; bucket < buckets.length; bucket += 1) {
        if (counts[bucket] === 0) continue;
        const averageDepth = depths[bucket] / counts[bucket];
        const depthAlpha = 0.07 + bucket * 0.068;
        context.beginPath();
        context.strokeStyle = averageDepth < 0.05 ? backColor : wireColor;
        context.globalAlpha = Math.min(0.54, depthAlpha * lineOpacity);
        context.lineWidth = 0.65 + bucket * 0.095;
        context.stroke(buckets[bucket]);
      }

      // A smaller, slightly rotated inner lattice suggests a second depth
      // plane inside the transparent shell. It reuses the same fixed mesh.
      const inner = ICOSPHERE.vertices.map((vertex) => project(vertex, radius * 0.58, centerX, centerY, 0.34));
      context.beginPath();
      for (const [firstIndex, secondIndex] of ICOSPHERE.edges) {
        const first = inner[firstIndex];
        const second = inner[secondIndex];
        if ((first.depth + second.depth) / 2 < -0.2) continue;
        context.moveTo(first.x, first.y);
        context.lineTo(second.x, second.y);
      }
      context.strokeStyle = backColor;
      context.globalAlpha = activeState === "thinking" || activeState === "listening" ? 0.16 : 0.105;
      context.lineWidth = 0.55;
      context.stroke();

      for (let index = 0; index < projected.length; index += 1) {
        const point = projected[index];
        const depthAmount = Math.max(0.12, (point.depth + 1) / 2);
        const isHighlight = index % 11 === 0;
        context.beginPath();
        context.arc(point.x, point.y, isHighlight ? 1.45 : 0.72, 0, Math.PI * 2);
        context.fillStyle = isHighlight ? (index % 2 === 0 ? accentColor : highlightColor) : backColor;
        context.globalAlpha = depthAmount * lineOpacity * (isHighlight ? 0.96 : 0.38);
        context.fill();
      }

      context.globalAlpha = 1;
    }

    const resize = () => {
      const bounds = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = bounds.width;
      height = bounds.height;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw();
    };

    drawRef.current = draw;

    const tick = (timestamp: number) => {
      if (!isVisible || motionPreference.matches) return;
      if (!previousFrame || timestamp - previousFrame >= FRAME_INTERVAL_MS) {
        const deltaSeconds = previousFrame ? Math.min((timestamp - previousFrame) / 1000, 0.08) : 0;
        previousFrame = timestamp;
        const activeState = stateRef.current;
        const activity = activeState === "thinking" ? 0.34 : activeState === "listening" ? 0.26 : activeState === "speaking" ? 0.2 : 0.14;
        yaw += deltaSeconds * activity;
        const tilt = activeState === "thinking" ? 0.085 : activeState === "listening" ? 0.07 : 0.045;
        pitch = -0.12 + Math.sin(timestamp * (activeState === "thinking" ? 0.00019 : 0.00013)) * tilt;
        draw();
      }
      animationFrame = window.requestAnimationFrame(tick);
    };

    const startAnimation = () => {
      window.cancelAnimationFrame(animationFrame);
      previousFrame = 0;
      if (isVisible && !motionPreference.matches) animationFrame = window.requestAnimationFrame(tick);
      else draw();
    };

    const handleMotionPreference = () => startAnimation();
    const handleVisibility = () => {
      isVisible = document.visibilityState === "visible";
      startAnimation();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    const paletteObserver = new MutationObserver(updatePalette);
    paletteObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-theme"] });
    motionPreference.addEventListener("change", handleMotionPreference);
    document.addEventListener("visibilitychange", handleVisibility);
    updatePalette();
    resize();
    startAnimation();

    return () => {
      window.cancelAnimationFrame(animationFrame);
      resizeObserver.disconnect();
      paletteObserver.disconnect();
      motionPreference.removeEventListener("change", handleMotionPreference);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useEffect(() => {
    drawRef.current();
  }, [state]);

  return (
    <div
      className={`tia-core tia-core--${state} ${densityClass} ${className}`}
      data-state={state}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : label ?? `TIA Core, ${state}`}
      aria-hidden={decorative ? true : undefined}
      style={style}
    >
      <span className="tia-core__halo" aria-hidden="true" />
      <span className="tia-core__ring tia-core__ring--outer" aria-hidden="true"><span /></span>
      <span className="tia-core__ring tia-core__ring--inner" aria-hidden="true"><span /></span>
      <span className="tia-core__ring tia-core__ring--tilted" aria-hidden="true"><span /></span>
      <canvas ref={canvasRef} className="tia-core__mesh" aria-hidden="true" />
      <span className="tia-core__satellite tia-core__satellite--one" aria-hidden="true">
        <svg viewBox="0 0 40 40" focusable="false">
          <path d="M20 2 36 11 33 29 20 38 5 28 4 11 20 2Zm0 0v19m16-10L20 21 4 11m29 18L20 21 5 28m15-7v17" />
        </svg>
      </span>
      <span className="tia-core__satellite tia-core__satellite--two" aria-hidden="true">
        <svg viewBox="0 0 32 32" focusable="false">
          <path d="m16 2 13 23-25 4L16 2Zm0 0 1 14m12 9-12-9M4 29l13-13" />
        </svg>
      </span>
    </div>
  );
}
