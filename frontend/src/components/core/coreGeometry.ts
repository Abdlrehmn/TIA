/**
 * Deterministic geometry and small 3x3 matrix helpers for the TIA Core.
 *
 * Everything here is pure and seeded, so the Core looks identical on every
 * launch. Buffers are interleaved Float32Arrays that the renderer uploads once.
 */

export type Vec3 = [number, number, number];
export type Mat3 = Float32Array;

// ---------------------------------------------------------------- matrices --

export function mat3Identity(): Mat3 {
  return new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
}

/** Column-major product `a * b`. Safe when `out` aliases an input. */
export function mat3Mul(a: Mat3, b: Mat3, out: Mat3 = new Float32Array(9)): Mat3 {
  const result = new Float32Array(9);
  for (let column = 0; column < 3; column += 1) {
    for (let row = 0; row < 3; row += 1) {
      let sum = 0;
      for (let k = 0; k < 3; k += 1) sum += a[k * 3 + row] * b[column * 3 + k];
      result[column * 3 + row] = sum;
    }
  }
  out.set(result);
  return out;
}

export function rotX(angle: number): Mat3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return new Float32Array([1, 0, 0, 0, c, s, 0, -s, c]);
}

export function rotY(angle: number): Mat3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return new Float32Array([c, 0, -s, 0, 1, 0, s, 0, c]);
}

export function rotZ(angle: number): Mat3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return new Float32Array([c, s, 0, -s, c, 0, 0, 0, 1]);
}

export function applyMat3(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
    m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
    m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
  ];
}

// -------------------------------------------------------------------- misc --

/** Small, fast, seedable PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

// ---------------------------------------------------------------- icosphere --

export interface Icosphere {
  vertices: Vec3[];
  faces: [number, number, number][];
  edges: [number, number][];
}

const PHI = (1 + Math.sqrt(5)) / 2;

export function createIcosphere(subdivisions: number): Icosphere {
  const vertices: Vec3[] = (
    [
      [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
      [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
      [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
    ] as Vec3[]
  ).map(normalize);

  let faces: [number, number, number][] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  const cache = new Map<string, number>();
  const midpoint = (first: number, second: number): number => {
    const key = first < second ? `${first}:${second}` : `${second}:${first}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const a = vertices[first];
    const b = vertices[second];
    const index = vertices.push(normalize([a[0] + b[0], a[1] + b[1], a[2] + b[2]])) - 1;
    cache.set(key, index);
    return index;
  };

  for (let level = 0; level < subdivisions; level += 1) {
    const next: [number, number, number][] = [];
    for (const [a, b, c] of faces) {
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }

  const edgeMap = new Map<string, [number, number]>();
  for (const [a, b, c] of faces) {
    for (const [first, second] of [[a, b], [b, c], [c, a]] as const) {
      const key = first < second ? `${first}:${second}` : `${second}:${first}`;
      edgeMap.set(key, [first, second]);
    }
  }
  return { vertices, faces, edges: [...edgeMap.values()] };
}

/**
 * Dual lattice (hexagon/pentagon cells): one vertex per icosphere face, joined
 * across every shared edge. It reads as a finer, different "computational"
 * structure than the triangular shell around it.
 */
function createDualLattice(sphere: Icosphere): { vertices: Vec3[]; edges: [number, number][] } {
  const vertices = sphere.faces.map(([a, b, c]) => {
    const va = sphere.vertices[a];
    const vb = sphere.vertices[b];
    const vc = sphere.vertices[c];
    return normalize([va[0] + vb[0] + vc[0], va[1] + vb[1] + vc[1], va[2] + vb[2] + vc[2]]);
  });
  const owners = new Map<string, number[]>();
  sphere.faces.forEach(([a, b, c], faceIndex) => {
    for (const [first, second] of [[a, b], [b, c], [c, a]] as const) {
      const key = first < second ? `${first}:${second}` : `${second}:${first}`;
      const list = owners.get(key);
      if (list) list.push(faceIndex);
      else owners.set(key, [faceIndex]);
    }
  });
  const edges: [number, number][] = [];
  for (const faceIndices of owners.values()) {
    if (faceIndices.length === 2) edges.push([faceIndices[0], faceIndices[1]]);
  }
  return { vertices, edges };
}

// ---------------------------------------------------------- buffer layouts --

/** Segment instance: a(3) b(3) t0 t1 weight seed. */
export const SEGMENT_FLOATS = 10;
/** Sprite instance: pos(3) axis(3) size phase tint radius speed brightness. */
export const SPRITE_FLOATS = 12;
/** Face vertex: pos(3) barycentric(3) normal(3) seed. */
export const FACE_FLOATS = 10;

function pushSegment(
  out: number[],
  a: Vec3,
  b: Vec3,
  scale: number,
  t0: number,
  t1: number,
  weight: number,
  seed: number,
): void {
  out.push(a[0] * scale, a[1] * scale, a[2] * scale, b[0] * scale, b[1] * scale, b[2] * scale, t0, t1, weight, seed);
}

function pushSprite(
  out: number[],
  position: Vec3,
  size: number,
  phase: number,
  tint: number,
  brightness: number,
  radius = 1,
  speed = 0,
  axis: Vec3 = [0, 1, 0],
): void {
  out.push(position[0], position[1], position[2], axis[0], axis[1], axis[2], size, phase, tint, radius, speed, brightness);
}

// ------------------------------------------------------------------- rings --

export interface RingSpec {
  /** Semi-axes of the ellipse in its local XY plane (core radius = 1). */
  a: number;
  b: number;
  /** Static orientation: Rz(tilt[2]) * Rx(tilt[0]) * Ry(tilt[1]). */
  tilt: Vec3;
  /** Slow precession about the Y axis, radians per orbit-time unit. */
  spin: number;
  /** Light-point travel speed in ring cycles per orbit-time unit (signed). */
  speed: number;
  /** Starting ring parameters (0..1) of the travelling light points. */
  heads: number[];
  /** Which heads use the accent colour (same length as `heads`). */
  accentHeads: boolean[];
  width: number;
  alpha: number;
  accent: boolean;
}

export const RINGS: readonly RingSpec[] = [
  { a: 1.2, b: 1.17, tilt: [1.26, 0, -0.45], spin: 0.05, speed: 0.045, heads: [0.08, 0.58], accentHeads: [false, false], width: 1.6, alpha: 0.78, accent: false },
  { a: 1.14, b: 1.08, tilt: [0, 1.19, 0.6], spin: -0.04, speed: -0.06, heads: [0.3, 0.8], accentHeads: [false, true], width: 1.4, alpha: 0.62, accent: false },
  { a: 1.27, b: 1.15, tilt: [1.36, 0, 1.26], spin: 0.03, speed: 0.035, heads: [0.45], accentHeads: [false], width: 1.15, alpha: 0.5, accent: false },
  { a: 1.07, b: 1.04, tilt: [0.5, 0.9, 0.2], spin: -0.06, speed: 0.08, heads: [0.15], accentHeads: [true], width: 1.0, alpha: 0.4, accent: true },
];

export const RING_SEGMENTS = 192;

export function ringStaticMatrix(spec: RingSpec): Mat3 {
  return mat3Mul(rotZ(spec.tilt[2]), mat3Mul(rotX(spec.tilt[0]), rotY(spec.tilt[1])));
}

export function ringLocalPoint(spec: RingSpec, parameter: number): Vec3 {
  const angle = parameter * Math.PI * 2;
  return [Math.cos(angle) * spec.a, Math.sin(angle) * spec.b, 0];
}

// -------------------------------------------------------------- satellites --

export interface SatelliteSpec {
  a: number;
  b: number;
  tilt: Vec3;
  speed: number;
  phase: number;
  scale: number;
  spinX: number;
  spinY: number;
  shape: "octahedron" | "tetrahedron" | "diamond";
}

export const SATELLITES: readonly SatelliteSpec[] = [
  { a: 1.13, b: 1.1, tilt: [0.9, 0.3, -0.5], speed: 0.021, phase: 0.1, scale: 0.058, spinX: 0.5, spinY: 0.8, shape: "octahedron" },
  { a: 1.18, b: 1.12, tilt: [-0.7, 0.2, 0.9], speed: -0.016, phase: 0.55, scale: 0.05, spinX: -0.6, spinY: 0.45, shape: "tetrahedron" },
  { a: 1.1, b: 1.06, tilt: [0.3, -1.0, 0.4], speed: 0.027, phase: 0.82, scale: 0.044, spinX: 0.4, spinY: -0.7, shape: "diamond" },
];

export const SATELLITE_MAX_SEGMENTS = 12 * 3;

export function satelliteShape(shape: SatelliteSpec["shape"]): { vertices: Vec3[]; edges: [number, number][] } {
  let vertices: Vec3[];
  if (shape === "tetrahedron") {
    const k = 1 / Math.sqrt(3);
    vertices = [[k, k, k], [k, -k, -k], [-k, k, -k], [-k, -k, k]];
  } else {
    vertices = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    if (shape === "diamond") vertices = vertices.map(([x, y, z]) => [x * 0.8, y * 1.55, z * 0.8] as Vec3);
  }
  const edges: [number, number][] = [];
  for (let i = 0; i < vertices.length; i += 1) {
    for (let j = i + 1; j < vertices.length; j += 1) {
      const opposite =
        shape !== "tetrahedron" &&
        Math.abs(vertices[i][0] + vertices[j][0]) < 1e-6 &&
        Math.abs(vertices[i][1] + vertices[j][1]) < 1e-6 &&
        Math.abs(vertices[i][2] + vertices[j][2]) < 1e-6;
      if (!opposite) edges.push([i, j]);
    }
  }
  return { vertices, edges };
}

// ------------------------------------------------------------------ whole --

export interface CoreGeometry {
  frameSegments: Float32Array;
  meshSegments: Float32Array;
  latticeSegments: Float32Array;
  ringSegments: Float32Array[];
  faces: Float32Array;
  faceVertexCount: number;
  meshNodes: Float32Array;
  latticeNodes: Float32Array;
  particles: Float32Array;
  /** Prefix-uniform: the first N particles are an even sample of all of them. */
  maxParticles: number;
}

export const LATTICE_RADIUS = 0.64;
export const MAX_PARTICLES = 360;

export function buildCoreGeometry(): CoreGeometry {
  const random = mulberry32(0x71a0c0de);
  const level1 = createIcosphere(1);
  const level2 = createIcosphere(2);

  // Bold icosahedral frame (level 1) over the fine triangular mesh (level 2).
  const frame: number[] = [];
  for (const [a, b] of level1.edges) {
    pushSegment(frame, level1.vertices[a], level1.vertices[b], 1, 0, 1, random(), random());
  }
  const mesh: number[] = [];
  for (const [a, b] of level2.edges) {
    pushSegment(mesh, level2.vertices[a], level2.vertices[b], 1, 0, 1, random(), random());
  }

  const dual = createDualLattice(level2);
  const lattice: number[] = [];
  for (const [a, b] of dual.edges) {
    pushSegment(lattice, dual.vertices[a], dual.vertices[b], LATTICE_RADIUS, 0, 1, random(), random());
  }

  const rings = RINGS.map((spec, ringIndex) => {
    const out: number[] = [];
    for (let index = 0; index < RING_SEGMENTS; index += 1) {
      const t0 = index / RING_SEGMENTS;
      const t1 = (index + 1) / RING_SEGMENTS;
      pushSegment(out, ringLocalPoint(spec, t0), ringLocalPoint(spec, t1), 1, t0, t1, ringIndex / RINGS.length, random());
    }
    return new Float32Array(out);
  });

  const faces: number[] = [];
  const corners: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (const [a, b, c] of level2.faces) {
    const va = level2.vertices[a];
    const vb = level2.vertices[b];
    const vc = level2.vertices[c];
    const normal = normalize([va[0] + vb[0] + vc[0], va[1] + vb[1] + vc[1], va[2] + vb[2] + vc[2]]);
    const seed = random();
    [va, vb, vc].forEach((vertex, corner) => {
      faces.push(vertex[0], vertex[1], vertex[2], ...corners[corner], normal[0], normal[1], normal[2], seed);
    });
  }

  // Nodes: every geodesic vertex, with a restrained set of highlighted nodes.
  const meshNodes: number[] = [];
  level2.vertices.forEach((vertex, index) => {
    const highlight = index % 11 === 0;
    const tint = highlight ? (index % 22 === 0 ? 1 : 0.5) : 0;
    pushSprite(meshNodes, vertex, highlight ? 2.7 : 1.35, random(), tint, highlight ? 0.95 : 0.5);
  });
  const latticeNodes: number[] = [];
  dual.vertices.forEach((vertex, index) => {
    if (index % 2 !== 0) return;
    pushSprite(
      latticeNodes,
      [vertex[0] * LATTICE_RADIUS, vertex[1] * LATTICE_RADIUS, vertex[2] * LATTICE_RADIUS],
      1.05,
      random(),
      0,
      0.4,
    );
  });

  // Particles: seeded, uniformly spread on the sphere, banded by radius.
  const particles: number[] = [];
  for (let index = 0; index < MAX_PARTICLES; index += 1) {
    const z = random() * 2 - 1;
    const azimuth = random() * Math.PI * 2;
    const ring = Math.sqrt(1 - z * z);
    const direction: Vec3 = [ring * Math.cos(azimuth), z, ring * Math.sin(azimuth)];
    const band = random();
    const radius = band < 0.45 ? 1.04 + random() * 0.34 : band < 0.8 ? 0.72 + random() * 0.28 : 0.3 + random() * 0.32;
    const axis = normalize([(random() - 0.5) * 0.7, 1, (random() - 0.5) * 0.7]);
    const speed = (0.05 + random() * 0.23) * (random() < 0.5 ? -1 : 1);
    const size = 0.8 + random() * 1.5;
    pushSprite(particles, direction, size, random(), random() < 0.1 ? 0.5 : 0, 0.28 + random() * 0.5, radius, speed, axis);
  }

  return {
    frameSegments: new Float32Array(frame),
    meshSegments: new Float32Array(mesh),
    latticeSegments: new Float32Array(lattice),
    ringSegments: rings,
    faces: new Float32Array(faces),
    faceVertexCount: level2.faces.length * 3,
    meshNodes: new Float32Array(meshNodes),
    latticeNodes: new Float32Array(latticeNodes),
    particles: new Float32Array(particles),
    maxParticles: MAX_PARTICLES,
  };
}
