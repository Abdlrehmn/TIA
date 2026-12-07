/**
 * GLSL ES 3.00 shaders for the TIA Core (WebGL2).
 *
 * Every pass is additive, so no depth buffer or sorting is needed. Front/back
 * separation comes from view-space depth: far geometry is dimmer, bluer,
 * thinner, and partly occluded by the translucent shell and the energy core.
 */

/** Shared perspective. SPHERE_NDC is the on-screen silhouette radius in NDC. */
export const CAMERA_DISTANCE = 4.2;
export const FOCAL_LENGTH = 3.6;
export const SPHERE_NDC = 0.69;
/** Silhouette radius of a unit sphere under this perspective (tangent cone). */
const SILHOUETTE_FACTOR = FOCAL_LENGTH / Math.sqrt(CAMERA_DISTANCE * CAMERA_DISTANCE - 1);
export const PROJECTION_SCALE = SPHERE_NDC / SILHOUETTE_FACTOR;

const PROJECTION = /* glsl */ `
const float CAM = ${CAMERA_DISTANCE.toFixed(3)};
const float FOC = ${FOCAL_LENGTH.toFixed(3)};
uniform float uScale;
float persp(float z) { return FOC / (CAM - z); }
`;

// ------------------------------------------------------------------ core ----

export const CORE_VERTEX = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p * 2.0 - 1.0;
  gl_Position = vec4(vUv, 0.0, 1.0);
}
`;

export const CORE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform float uSil;
uniform float uFlowT, uRipT, uWaveT;
uniform float uCoreR, uEnergy, uTurb, uHalo, uShell, uRipple, uWaveAmt, uWarn;
uniform int uSteps, uOctaves;
uniform vec3 uCDeep, uCCyan, uCIce, uCWhite, uCBlue, uAccent, uWarnCol;

float sq(float x) { return x * x; }

// smoothstep with edge0 > edge1 is undefined in GLSL, so reversed fades use this.
float fade(float e0, float e1, float x) {
  float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i);
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
             mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
}

float fbm(vec3 p) {
  float sum = 0.0;
  float weight = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 3; i++) {
    if (i >= uOctaves) break;
    sum += amp * vnoise(p);
    weight += amp;
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    amp *= 0.5;
  }
  return sum / max(weight, 0.001);
}

void main() {
  vec2 q = vUv / uSil;
  float r = length(q);
  vec3 col = vec3(0.0);

  // Outer atmosphere: soft, bounded falloff that reaches zero before the canvas edge.
  float atmosphere = exp(-max(r - 0.85, 0.0) * 3.1) * fade(1.46, 1.02, r);
  col += mix(uCDeep, uCCyan, 0.35) * atmosphere * 0.2 * uHalo;

  // Translucent shells: Fresnel rim, thin outer shell, scattered highlights.
  float inside = fade(1.0, 0.985, r);
  float z = sqrt(max(1.0 - r * r, 0.0));
  vec3 n = vec3(q, z);
  float edge = 1.0 - z;
  col += uCIce * pow(edge, 2.4) * inside * 0.34 * uShell;
  col += uCBlue * pow(edge, 5.0) * inside * 0.4 * uShell;
  col += uCIce * exp(-sq((r - 1.035) / 0.012)) * 0.26 * uShell;
  vec3 keyDir = normalize(vec3(-0.45, 0.62, 0.65));
  float key = max(dot(n, keyDir), 0.0);
  col += uCWhite * (pow(key, 38.0) * 0.26 + pow(key, 7.0) * 0.05) * inside * uShell;
  vec3 fillDir = normalize(vec3(0.6, -0.5, 0.4));
  col += uCCyan * pow(max(dot(n, fillDir), 0.0), 10.0) * pow(edge, 2.0) * inside * 0.2 * uShell;
  col += mix(uCDeep, uCBlue, 0.3) * inside * (0.04 + 0.05 * (1.0 - r)) * uHalo;

  // Volumetric energy core: ray-marched, domain-warped, ridged noise.
  float rc = uCoreR;
  if (r < rc) {
    float z0 = sqrt(rc * rc - r * r);
    float dz = 2.0 * z0 / float(uSteps);
    float jitter = hash12(gl_FragCoord.xy);
    vec3 acc = vec3(0.0);
    float transmit = 1.0;
    for (int i = 0; i < 64; i++) {
      if (i >= uSteps) break;
      float zz = z0 - (float(i) + jitter) * dz;
      vec3 p = vec3(q, zz) / rc;
      float rr = length(p);
      float fall = fade(1.0, 0.05, rr);
      vec3 flow = vec3(0.0, -uFlowT * 0.3, uFlowT * 0.21);
      float warp = fbm(p * 1.3 + flow * 0.5);
      float n = fbm(p * 2.2 + flow + vec3(warp * 1.7));
      float ridge = clamp(1.0 - abs(2.0 * n - 1.0), 0.0, 1.0);
      float vein = pow(ridge, 5.0);
      float dens = fall * (0.28 + 0.95 * n) + vein * fall * fall * uTurb * 1.1;
      float heat = pow(fall, 1.5);
      vec3 emit = mix(uCDeep, uCCyan, smoothstep(0.0, 0.55, heat));
      emit = mix(emit, uCIce, smoothstep(0.45, 0.95, heat) * 0.8);
      emit += uCWhite * pow(fall, 6.0) * 0.55 * (0.6 + 0.4 * n);
      emit += uAccent * vein * 0.1;
      float segment = dz / rc;
      acc += transmit * emit * dens * segment * 2.4;
      transmit *= exp(-dens * segment * 0.9);
    }
    col += acc * uEnergy;
  }
  float spill = exp(-max(r - rc, 0.0) * 5.5) * fade(1.05, 0.4, r);
  col += mix(uCCyan, uCBlue, 0.45) * spill * 0.17 * uEnergy;
  col += uCWhite * exp(-sq(r / (rc * 0.34))) * 0.2 * uEnergy;

  // Speaking: gentle energy waves travelling from the core to the shell.
  for (int i = 0; i < 2; i++) {
    float ph = fract(uWaveT * 0.42 + float(i) * 0.5);
    float wr = rc + ph * (0.98 - rc);
    float amp = (1.0 - ph) * (1.0 - ph) * smoothstep(0.0, 0.1, ph);
    col += uCCyan * exp(-sq((r - wr) / 0.035)) * amp * 0.3 * uWaveAmt * inside;
  }
  // Listening: rings expanding outward from the shell.
  for (int i = 0; i < 3; i++) {
    float ph = fract(uRipT * 0.32 + float(i) / 3.0);
    float rr = 1.045 + ph * 0.34;
    float amp = (1.0 - ph) * smoothstep(0.0, 0.12, ph);
    col += uCIce * exp(-sq((r - rr) / 0.014)) * amp * 0.42 * uRipple;
  }

  // Gentle highlight roll-off keeps the core luminous without clipping flat.
  col = 1.0 - exp(-col * 1.35);

  // Restrained warning: pull colour toward the error token, never flash.
  float lum = dot(col, vec3(0.3, 0.55, 0.15));
  col = mix(col, lum * uWarnCol * 1.25, clamp(uWarn, 0.0, 1.0) * 0.62);

  col += (hash12(gl_FragCoord.xy) - 0.5) * (1.5 / 255.0);
  col = max(col, 0.0);
  outColor = vec4(col, min(1.0, max(col.r, max(col.g, col.b))));
}
`;

// -------------------------------------------------------------- segments ----

export const SEGMENT_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec3 aA;
layout(location = 2) in vec3 aB;
layout(location = 3) in vec4 aP;

uniform mat3 uMat;
uniform vec2 uViewport;
uniform float uWidth;
uniform float uCap;
uniform float uBreath;
${PROJECTION}
out float vDist;
out float vHalf;
out float vDepth;
out float vAlong;
out vec4 vP;
out vec3 vObj;

void main() {
  vec3 va = uMat * (aA * uBreath);
  vec3 vb = uMat * (aB * uBreath);
  vec2 halfView = 0.5 * uViewport;
  vec2 pa = va.xy * persp(va.z) * uScale * halfView;
  vec2 pb = vb.xy * persp(vb.z) * uScale * halfView;
  vec2 d = pb - pa;
  float len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float depth = mix(va.z, vb.z, aCorner.x);
  float depth01 = smoothstep(-1.2, 1.2, depth);
  float hw = 0.5 * uWidth * mix(0.72, 1.12, depth01);
  float pad = 1.5;
  vec2 pos = mix(pa, pb, aCorner.x) + dir * (aCorner.x * 2.0 - 1.0) * uCap + nrm * aCorner.y * (hw + pad);
  gl_Position = vec4(pos / halfView, 0.0, 1.0);
  vDist = aCorner.y * (hw + pad);
  vHalf = hw;
  vDepth = depth;
  vAlong = aCorner.x;
  vP = aP;
  vObj = mix(aA, aB, aCorner.x);
}
`;

export const SEGMENT_FRAGMENT = `#version 300 es
precision highp float;
in float vDist;
in float vHalf;
in float vDepth;
in float vAlong;
in vec4 vP;
in vec3 vObj;
out vec4 outColor;

uniform vec3 uColFront, uColBack, uHot, uWaveDir;
uniform vec4 uHeads;
uniform vec2 uViewport;
uniform float uAlpha, uRear, uTime, uFlowAmt, uFlowSpeed, uFlowDensity, uHeadAmt, uHeatGain;
uniform float uScan, uScanPos, uIsRing, uSphereRpx, uCoreR, uOcclShell, uOcclCore;

float sq(float x) { return x * x; }
float fade(float e0, float e1, float x) {
  float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
float wrapGlow(float t, float h, float w) {
  float d = abs(fract(t - h + 0.5) - 0.5);
  return exp(-(d * d) / (w * w));
}

void main() {
  float d = abs(vDist);
  float body = 1.0 - smoothstep(vHalf - 0.6, vHalf + 0.9, d);
  float glow = exp(-d * d / (vHalf * vHalf * 2.6 + 1.0)) * 0.42;
  float line = clamp(body + glow, 0.0, 1.0);

  float depth01 = smoothstep(-1.15, 1.15, vDepth);
  float bright = mix(uRear, 1.0, depth01);
  vec3 col = mix(uColBack, uColFront, depth01);

  float heat = 0.0;
  if (uIsRing > 0.5) {
    float t = mix(vP.x, vP.y, vAlong);
    heat = (wrapGlow(t, uHeads.x, 0.035) + wrapGlow(t, uHeads.y, 0.035) + wrapGlow(t, uHeads.z, 0.035)) * uHeadAmt;
  } else {
    float gate = step(1.0 - uFlowDensity, vP.z);
    float head = fract(uTime * uFlowSpeed * (0.6 + 0.8 * vP.w) + vP.w * 7.31);
    heat = gate * exp(-sq((vAlong - head) / 0.22)) * uFlowAmt;
  }

  float scan = uScan * exp(-sq((dot(normalize(vObj + vec3(1e-5)), uWaveDir) - uScanPos) * 4.2));

  // Rear geometry sits behind the translucent shell and the energy core.
  float rs = length(gl_FragCoord.xy - 0.5 * uViewport) / uSphereRpx;
  float rear = fade(0.15, -0.45, vDepth);
  float occ = rear * (uOcclShell * fade(1.02, 0.9, rs) + uOcclCore * fade(uCoreR * 1.2, uCoreR * 0.5, rs));

  float visible = line * (1.0 - clamp(occ, 0.0, 0.85));
  vec3 rgb = col * (uAlpha * bright * (1.0 + 0.9 * scan)) + uHot * (heat * uHeatGain);
  rgb *= visible;
  outColor = vec4(rgb, min(1.0, max(rgb.r, max(rgb.g, rgb.b))));
}
`;

// --------------------------------------------------------------- sprites ----

export const SPRITE_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec3 aPos;
layout(location = 2) in vec3 aAxis;
layout(location = 3) in vec4 aS;
layout(location = 4) in vec2 aM;

uniform mat3 uMat;
uniform vec2 uViewport;
uniform float uSizePx;
uniform float uBreath;
uniform float uTP;
uniform int uMode;
${PROJECTION}
out vec2 vC;
out float vDepth;
out float vBright;
out float vTint;
out float vPhase;

vec3 rotateAxis(vec3 v, vec3 k, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}

void main() {
  vec3 p;
  if (uMode == 1) {
    float radius = aS.w * (1.0 + 0.05 * sin(uTP * 0.55 + aS.y * 6.2831));
    p = rotateAxis(aPos * radius, normalize(aAxis), uTP * aM.x + aS.y * 6.2831);
  } else if (uMode == 0) {
    p = aPos * uBreath;
  } else {
    p = aPos;
  }
  vec3 v = uMat * p;
  float k = persp(v.z);
  vec2 halfView = 0.5 * uViewport;
  vec2 center = v.xy * k * uScale * halfView;
  vec2 pos = center + aCorner * (aS.x * uSizePx * k);
  gl_Position = vec4(pos / halfView, 0.0, 1.0);
  vC = aCorner;
  vDepth = v.z;
  vBright = aM.y;
  vTint = aS.z;
  vPhase = aS.y;
}
`;

export const SPRITE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vC;
in float vDepth;
in float vBright;
in float vTint;
in float vPhase;
out vec4 outColor;

uniform vec3 uColA, uColB, uColC;
uniform float uTime, uAlpha, uRear;

void main() {
  float r = length(vC);
  if (r > 1.0) discard;
  float core = exp(-r * r * 9.0);
  float halo = exp(-r * r * 2.6) * 0.32;
  float depth01 = smoothstep(-1.2, 1.2, vDepth);
  float twinkle = 0.8 + 0.2 * sin(uTime * 1.7 + vPhase * 18.85);
  float b = vBright * mix(uRear, 1.0, depth01) * twinkle * uAlpha;
  vec3 tint = vTint < 0.5 ? mix(uColA, uColB, vTint * 2.0) : mix(uColB, uColC, (vTint - 0.5) * 2.0);
  vec3 rgb = (tint * (core + halo) + uColB * core * core * 0.3) * b;
  outColor = vec4(rgb, min(1.0, max(rgb.r, max(rgb.g, rgb.b))));
}
`;

// ----------------------------------------------------------------- faces ----

export const FACE_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aBary;
layout(location = 2) in vec3 aNrm;
layout(location = 3) in float aSeed;

uniform mat3 uMat;
uniform float uBreath;
${PROJECTION}
out vec3 vBary;
out vec3 vViewN;
out vec3 vObjN;
out float vSeed;

void main() {
  vec3 v = uMat * (aPos * uBreath);
  gl_Position = vec4(v.xy * persp(v.z) * uScale, 0.0, 1.0);
  vBary = aBary;
  vViewN = uMat * aNrm;
  vObjN = aNrm;
  vSeed = aSeed;
}
`;

export const FACE_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vBary;
in vec3 vViewN;
in vec3 vObjN;
in float vSeed;
out vec4 outColor;

uniform vec3 uColFront, uColBack, uHot, uWaveDir;
uniform float uTime, uAlpha, uScan, uScanPos, uFlowAmt;

float sq(float x) { return x * x; }

void main() {
  float front = smoothstep(-0.25, 0.55, vViewN.z);
  float edge = 1.0 - smoothstep(0.0, 0.16, min(min(vBary.x, vBary.y), vBary.z));
  float scan = exp(-sq((dot(normalize(vObjN), uWaveDir) - uScanPos) * 3.2));
  float spark = smoothstep(0.88, 1.0, 0.5 + 0.5 * sin(uTime * 0.5 + vSeed * 37.0));
  float a = (0.02 + 0.1 * scan * uScan + 0.1 * spark * (0.4 + uFlowAmt)) * mix(0.45, 1.0, front) * uAlpha;
  vec3 rgb = mix(uColBack, uColFront, front) * a * (0.5 + 0.9 * edge) + uHot * (scan * uScan * 0.05 + spark * 0.07) * front * uAlpha;
  outColor = vec4(rgb, min(1.0, max(rgb.r, max(rgb.g, rgb.b))));
}
`;
