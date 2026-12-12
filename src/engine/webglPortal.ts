import { ShaderUniforms } from '../types';

const VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;

const vec2 POSITIONS[4] = vec2[4](
  vec2(-1.0, -1.0),
  vec2( 1.0, -1.0),
  vec2(-1.0,  1.0),
  vec2( 1.0,  1.0)
);

out vec2 v_screenUv;

void main() {
  vec2 pos = POSITIONS[gl_VertexID];
  v_screenUv = vec2(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5);
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

in vec2 v_screenUv;
out vec4 outColor;

uniform sampler2D u_video;
uniform float u_time;
uniform vec2 u_resolution;
uniform vec2 u_coverScale;
uniform int u_shaderEffect;
uniform vec2 u_poly[4];
uniform int u_polyCount;
uniform float u_portalAlpha;
uniform vec2 u_topPoly[4];
uniform int u_topPolyCount;
uniform float u_topPortalAlpha;
uniform int u_topBwMode;
uniform vec2 u_ringPoly[4];
uniform int u_ringPolyCount;
uniform float u_ringPortalAlpha;
uniform int u_ringBwMode;
uniform vec2 u_orbCenter[2];
uniform float u_orbRadiusPx[2];
uniform float u_orbAlpha[2];
uniform float u_orbSpin[2];
uniform float u_orbEnergy[2];
uniform float u_fxIntensity;
uniform int u_bwMode;
uniform float u_contrast;
uniform float u_grain;
uniform float u_dpr;

const vec3 REC709 = vec3(0.2126, 0.7152, 0.0722);

const float BAYER_4X4[16] = float[16](
   0.0,  8.0,  2.0, 10.0,
  12.0,  4.0, 14.0,  6.0,
   3.0, 11.0,  1.0,  9.0,
  15.0,  7.0, 13.0,  5.0
);

vec2 screenToVideoUv(vec2 screenUv) {
  vec2 v = (screenUv - 0.5) / u_coverScale + 0.5;
  return vec2(1.0 - v.x, v.y);
}

float luma709(vec3 rgb) {
  return dot(rgb, REC709);
}

float applyContrast(float val, float contrast) {
  return clamp((val - 0.5) * contrast + 0.5, 0.0, 1.0);
}

float distToSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float denom = max(dot(ba, ba), 1e-6);
  float h = clamp(dot(pa, ba) / denom, 0.0, 1.0);
  return length(pa - ba * h);
}

// Even-odd signed distance: supports normal quads, triangles, AND crossed bowtie/hourglass shapes!
float polygonSignedDistance(vec2 pPx) {
  bool inside = false;
  float minDist = 1e9;

  for (int i = 0; i < 4; i++) {
    if (i >= u_polyCount) break;
    int j = (i + 1 >= u_polyCount) ? 0 : (i + 1);
    vec2 a = u_poly[i] * u_resolution;
    vec2 b = u_poly[j] * u_resolution;

    minDist = min(minDist, distToSegment(pPx, a, b));

    float dy = b.y - a.y;
    float safeDy = abs(dy) < 1e-5 ? (dy < 0.0 ? -1e-5 : 1e-5) : dy;
    bool intersect = ((a.y > pPx.y) != (b.y > pPx.y)) &&
      (pPx.x < (b.x - a.x) * (pPx.y - a.y) / safeDy + a.x);
    if (intersect) {
      inside = !inside;
    }
  }

  return inside ? -minDist : minDist;
}

float topPolygonSignedDistance(vec2 pPx) {
  bool inside = false;
  float minDist = 1e9;

  for (int i = 0; i < 4; i++) {
    if (i >= u_topPolyCount) break;
    int j = (i + 1 >= u_topPolyCount) ? 0 : (i + 1);
    vec2 a = u_topPoly[i] * u_resolution;
    vec2 b = u_topPoly[j] * u_resolution;

    minDist = min(minDist, distToSegment(pPx, a, b));

    float dy = b.y - a.y;
    float safeDy = abs(dy) < 1e-5 ? (dy < 0.0 ? -1e-5 : 1e-5) : dy;
    bool intersect = ((a.y > pPx.y) != (b.y > pPx.y)) &&
      (pPx.x < (b.x - a.x) * (pPx.y - a.y) / safeDy + a.x);
    if (intersect) {
      inside = !inside;
    }
  }

  return inside ? -minDist : minDist;
}

float ringPolygonSignedDistance(vec2 pPx) {
  bool inside = false;
  float minDist = 1e9;

  for (int i = 0; i < 4; i++) {
    if (i >= u_ringPolyCount) break;
    int j = (i + 1 >= u_ringPolyCount) ? 0 : (i + 1);
    vec2 a = u_ringPoly[i] * u_resolution;
    vec2 b = u_ringPoly[j] * u_resolution;

    minDist = min(minDist, distToSegment(pPx, a, b));

    float dy = b.y - a.y;
    float safeDy = abs(dy) < 1e-5 ? (dy < 0.0 ? -1e-5 : 1e-5) : dy;
    bool intersect = ((a.y > pPx.y) != (b.y > pPx.y)) &&
      (pPx.x < (b.x - a.x) * (pPx.y - a.y) / safeDy + a.x);
    if (intersect) {
      inside = !inside;
    }
  }

  return inside ? -minDist : minDist;
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += amp * valueNoise(p);
    p = rot * p * 2.04 + vec2(13.7, 7.3);
    amp *= 0.5;
  }
  return v;
}

float filmNoise(vec2 fragCoord, float time) {
  float frameSeed = floor(time * 24.0);
  vec2 cell = floor(fragCoord / max(1.0, u_dpr * 0.85));
  float n1 = hash12(cell + vec2(frameSeed * 17.13, frameSeed * 31.71));
  float n2 = hash12(cell * 0.5 + vec2(frameSeed * 43.29, frameSeed * 11.97));
  return (n1 * 0.72 + n2 * 0.28) - 0.5;
}

float bayer4x4(ivec2 pos) {
  int x = pos.x & 3;
  int y = pos.y & 3;
  return (BAYER_4X4[y * 4 + x] + 0.5) / 16.0;
}

vec2 polygonCentroid() {
  vec2 c = vec2(0.0);
  for (int i = 0; i < 4; i++) {
    if (i >= u_polyCount) break;
    c += u_poly[i];
  }
  return c / max(float(u_polyCount), 1.0);
}

vec2 topPolygonCentroid() {
  vec2 c = vec2(0.0);
  for (int i = 0; i < 4; i++) {
    if (i >= u_topPolyCount) break;
    c += u_topPoly[i];
  }
  return c / max(float(u_topPolyCount), 1.0);
}

vec2 ringPolygonCentroid() {
  vec2 c = vec2(0.0);
  for (int i = 0; i < 4; i++) {
    if (i >= u_ringPolyCount) break;
    c += u_ringPoly[i];
  }
  return c / max(float(u_ringPolyCount), 1.0);
}

// TouchDesigner-inspired thermal false-color lookup ramp
vec3 thermalPalette(float t) {
  vec3 c0 = vec3(0.06, 0.02, 0.22); // deep indigo
  vec3 c1 = vec3(0.62, 0.04, 0.78); // electric violet
  vec3 c2 = vec3(1.00, 0.14, 0.42); // neon magenta
  vec3 c3 = vec3(1.00, 0.62, 0.04); // fiery amber
  vec3 c4 = vec3(0.86, 1.00, 0.78); // pale cyan-lime highlight

  if (t < 0.25) return mix(c0, c1, t / 0.25);
  if (t < 0.52) return mix(c1, c2, (t - 0.25) / 0.27);
  if (t < 0.78) return mix(c2, c3, (t - 0.52) / 0.26);
  return mix(c3, c4, (t - 0.78) / 0.22);
}

// Y2K Iridescent Liquid-Glass Prism Palette (cool indigo -> electric cobalt -> prism cyan -> orchid -> pearl)
vec3 holoPrismPalette(float t) {
  vec3 c0 = vec3(0.03, 0.04, 0.13); // obsidian indigo
  vec3 c1 = vec3(0.14, 0.34, 0.96); // electric cobalt
  vec3 c2 = vec3(0.24, 0.88, 1.00); // prism cyan
  vec3 c3 = vec3(0.76, 0.46, 1.00); // iridescent orchid
  vec3 c4 = vec3(0.96, 0.98, 1.00); // liquid pearl highlight

  if (t < 0.26) return mix(c0, c1, t / 0.26);
  if (t < 0.54) return mix(c1, c2, (t - 0.26) / 0.28);
  if (t < 0.80) return mix(c2, c3, (t - 0.54) / 0.26);
  return mix(c3, c4, (t - 0.80) / 0.20);
}

// Cyber Emerald / Acid Phosphor palette (deep obsidian jade -> rich emerald -> neon green -> phosphor white)
vec3 emeraldPalette(float t) {
  vec3 c0 = vec3(0.01, 0.035, 0.025); // deep obsidian jade
  vec3 c1 = vec3(0.02, 0.38,  0.22);  // rich emerald
  vec3 c2 = vec3(0.14, 0.92,  0.46);  // electric neon green
  vec3 c3 = vec3(0.62, 1.00,  0.66);  // acid mint glow
  vec3 c4 = vec3(0.92, 1.00,  0.94);  // phosphor white highlight

  if (t < 0.25) return mix(c0, c1, t / 0.25);
  if (t < 0.58) return mix(c1, c2, (t - 0.25) / 0.33);
  if (t < 0.84) return mix(c2, c3, (t - 0.58) / 0.26);
  return mix(c3, c4, (t - 0.84) / 0.16);
}

// Thin-film oil-slick interference rainbow for holographic highlights & portal edges
vec3 iridescentFilm(float phase) {
  return 0.55 + 0.45 * cos(6.28318 * (phase + vec3(0.0, 0.28, 0.62)));
}

vec3 renderColorMode(vec3 baseColor, vec2 videoUv, vec2 screenUv, vec2 vignetteCenter, int mode) {
  float luma = luma709(baseColor);
  vec2 texel = (1.35 * max(u_dpr, 1.0)) / max(u_resolution, vec2(1.0));

  // Mode 0: Cyber Emerald (Electric Green Night-Optic + Phosphor Contour Glow)
  if (mode == 0) {
    float lN = luma709(texture(u_video, clamp(videoUv + vec2(0.0, -texel.y), 0.0, 1.0)).rgb);
    float lS = luma709(texture(u_video, clamp(videoUv + vec2(0.0,  texel.y), 0.0, 1.0)).rgb);
    float lE = luma709(texture(u_video, clamp(videoUv + vec2( texel.x, 0.0), 0.0, 1.0)).rgb);
    float lW = luma709(texture(u_video, clamp(videoUv + vec2(-texel.x, 0.0), 0.0, 1.0)).rgb);

    float sharpened = clamp(luma * 1.38 - (lN + lS + lE + lW) * 0.095, 0.0, 1.0);
    float edgeMag = clamp(length(vec2(lE - lW, lS - lN)) * 4.2, 0.0, 1.0);

    float val = mix(sharpened, smoothstep(0.04, 0.94, sharpened), 0.45);
    val = applyContrast(val, u_contrast * 1.22);

    float grain = filmNoise(gl_FragCoord.xy, u_time) * (0.025 + u_grain * 0.095);
    val = clamp(val + grain, 0.0, 1.0);

    vec3 outCol = emeraldPalette(val);

    // Subtle phosphor edge-contour highlight
    outCol += vec3(0.32, 1.0, 0.54) * edgeMag * (0.26 + u_grain * 0.44);

    // Subtle optical scanline shimmer & radial lens vignette
    float scan = 0.94 + 0.06 * sin(gl_FragCoord.y * 1.15 - u_time * 3.4);
    vec2 delta = (screenUv - vignetteCenter) * vec2(u_resolution.x / max(u_resolution.y, 1.0), 1.0);
    float vignette = 1.0 - smoothstep(0.24, 0.78, length(delta)) * 0.22;

    return clamp(outCol * scan * vignette, 0.0, 1.0);
  }

  // Mode 1: Prism Noir (High-Contrast Silver-Halide Noir + Subtle Optical Split)
  if (mode == 1) {
    vec2 shift = vec2(texel.x * (1.2 + u_grain * 2.0), 0.0);
    float rSplit = luma709(texture(u_video, clamp(videoUv + shift, 0.0, 1.0)).rgb);
    float bSplit = luma709(texture(u_video, clamp(videoUv - shift, 0.0, 1.0)).rgb);

    float lN = luma709(texture(u_video, clamp(videoUv + vec2(0.0, -texel.y), 0.0, 1.0)).rgb);
    float lS = luma709(texture(u_video, clamp(videoUv + vec2(0.0,  texel.y), 0.0, 1.0)).rgb);
    float lE = luma709(texture(u_video, clamp(videoUv + vec2( texel.x, 0.0), 0.0, 1.0)).rgb);
    float lW = luma709(texture(u_video, clamp(videoUv + vec2(-texel.x, 0.0), 0.0, 1.0)).rgb);
    float sharpened = clamp(luma * 1.48 - (lN + lS + lE + lW) * 0.12, 0.0, 1.0);

    float noir = smoothstep(0.06, 0.90, sharpened);
    noir = applyContrast(noir, u_contrast * 1.42);
    noir = pow(clamp(noir, 0.0, 1.0), 1.08);

    vec2 delta = (screenUv - vignetteCenter) * vec2(u_resolution.x / max(u_resolution.y, 1.0), 1.0);
    float vignette = 1.0 - smoothstep(0.18, 0.68, length(delta)) * 0.34;
    float grain = filmNoise(gl_FragCoord.xy, u_time) * u_grain * 0.065;

    float baseVal = clamp(noir * vignette + grain, 0.0, 1.0);
    float chromaEdge = (rSplit - bSplit) * (0.45 + u_grain * 0.65);
    vec3 col = vec3(
      clamp(baseVal + chromaEdge * 0.35, 0.0, 1.0),
      clamp(baseVal, 0.0, 1.0),
      clamp(baseVal - chromaEdge * 0.45 + baseVal * 0.03, 0.0, 1.0)
    );
    return col;
  }

  // Mode 2: Holo Prism (Cool Iridescent Liquid-Glass Chromatic Dispersion)
  if (mode == 2) {
    vec2 radial = screenUv - vignetteCenter;
    float angle = atan(radial.y, radial.x);
    vec2 prismDir = vec2(cos(angle + u_time * 0.4), sin(angle + u_time * 0.4));
    vec2 disp = prismDir * texel * (2.6 + u_grain * 5.2);

    float cR = luma709(texture(u_video, clamp(videoUv + disp, 0.0, 1.0)).rgb);
    float cG = luma;
    float cB = luma709(texture(u_video, clamp(videoUv - disp, 0.0, 1.0)).rgb);

    float edgeSpark = abs(cR - cB) * 2.4;
    float t = applyContrast(cG, u_contrast * 1.18);

    // Subtle holographic foil gradient sweep across the box
    float holoWave = 0.075 * sin(screenUv.x * 7.0 - screenUv.y * 5.5 + u_time * 1.3);
    float mappedT = clamp(t + holoWave, 0.0, 1.0);
    vec3 prismCol = holoPrismPalette(mappedT);

    // Chromatic glass caustics & edge dispersion highlights
    vec3 chromaSplit = vec3(cR * 0.45, cG * 0.72, cB * 1.05);
    vec3 sheen = iridescentFilm(mappedT * 0.9 + screenUv.y * 0.7 + u_time * 0.22);

    vec3 outCol = mix(prismCol, prismCol * 0.78 + chromaSplit * 0.42, 0.28);
    outCol += sheen * edgeSpark * (0.42 + u_grain * 0.55);
    // Subtle pearlescent scan shimmer
    float scan = 0.96 + 0.04 * sin(gl_FragCoord.y * 0.85 - u_time * 3.0);
    return clamp(outCol * scan, 0.0, 1.0);
  }

  // Mode 3: Cyber Bayer 4x4 (Obsidian Cobalt & Chrome Ice Halftone Dither)
  if (mode == 3) {
    float val = applyContrast(luma, u_contrast * 1.16);
    float microNoise = filmNoise(gl_FragCoord.xy, u_time) * u_grain * 0.055;
    val = clamp(val + microNoise, 0.0, 1.0);

    float pixelStep = max(1.0, floor(u_dpr + 0.5));
    ivec2 ditherCoord = ivec2(floor(gl_FragCoord.xy / pixelStep));
    float threshold = bayer4x4(ditherCoord);

    float bw = step(threshold, val);
    vec3 darkPix = vec3(0.03, 0.04, 0.11);
    vec3 litPix = mix(vec3(0.58, 0.82, 1.0), vec3(0.95, 0.98, 1.0), smoothstep(0.35, 0.88, val));
    return mix(darkPix, litPix, bw);
  }

  // Mode 4: Inverted B&W (High-Contrast Negative / X-Ray Monochrome)
  if (mode == 4) {
    float neg = 1.0 - luma;
    neg = smoothstep(0.04, 0.96, neg);
    neg = applyContrast(neg, u_contrast * 1.28);
    float grain = filmNoise(gl_FragCoord.xy, u_time) * u_grain * 0.06;
    float val = clamp(neg + grain, 0.0, 1.0);
    return vec3(val * 0.97, val * 0.99, val);
  }

  // Mode 5: TD Thermal (TouchDesigner false-color lookup)
  float t = applyContrast(luma, u_contrast * 1.24);
  float grain = filmNoise(gl_FragCoord.xy, u_time) * (0.04 + u_grain * 0.14);
  t = clamp(t + grain, 0.0, 1.0);
  // Subtle posterization band texture for authentic TouchDesigner TOP aesthetic
  float banded = mix(t, floor(t * 14.0) / 14.0, 0.22);
  return thermalPalette(banded);
}

mat2 rot2d(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

float sdBox(vec2 p, float h) {
  vec2 d = abs(p) - vec2(h);
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

// Evaluates one Doctor Strange Eldritch portal ring, returning interior mask, heat offset, and fiery glow
void evalStrangeRing(
  vec2 pPx,
  vec2 centerNorm,
  float rPx,
  float alpha,
  float spin,
  float energy,
  out float outInteriorMask,
  out vec2 outHeatOffset,
  out vec3 outFireLight
) {
  outInteriorMask = 0.0;
  outHeatOffset = vec2(0.0);
  outFireLight = vec3(0.0);

  if (alpha <= 0.002 || rPx <= 1.0) return;

  vec2 centerPx = centerNorm * u_resolution;
  vec2 rel = pPx - centerPx;
  float dist = length(rel);
  float r = max(rPx, 1.0);

  if (dist > r * 2.2 + 48.0 * u_dpr) return;

  float angle = atan(rel.y, rel.x);
  float spunAngle = angle - spin;
  vec2 dirSpun = vec2(cos(spunAngle), sin(spunAngle));

  float radialOffset = (dist - r) / max(r, 40.0);
  float swirlAngle = angle - spin * 1.35 - radialOffset * 2.6;
  vec2 dirSwirl = vec2(cos(swirlAngle), sin(swirlAngle));

  float fireNoiseA = fbm(dirSpun * 3.6 + vec2(u_time * 1.4, -u_time * 0.9));
  float fireNoiseB = fbm(dirSwirl * 6.5 + vec2(-u_time * 2.2, radialOffset * 4.5));

  float edgeWobble = (fireNoiseA - 0.5) * (6.5 + energy * 5.5) * u_dpr;
  float rLive = r + edgeWobble;
  float signedDist = dist - rLive;
  float absDist = abs(signedDist);

  float heatBand = exp(-absDist / (18.0 * u_dpr)) * alpha * (0.65 + energy * 0.45);
  outHeatOffset = vec2(fireNoiseB - 0.5, fireNoiseA - 0.5) * 0.011 * heatBand;
  outInteriorMask = smoothstep(1.5 * u_dpr, -1.5 * u_dpr, signedDist) * alpha;

  float thickness = (3.2 + energy * 2.0) * u_dpr;
  float energyBoost = (0.75 + u_fxIntensity * 0.65) * (1.0 + energy * 0.4);

  float coreBand = exp(-(absDist * absDist) / max(thickness * thickness * 1.4, 1.0));
  coreBand *= (0.75 + 0.55 * fireNoiseB);

  float outerBias = signedDist > 0.0 ? 1.0 : 1.75;
  float flameBand = exp(-absDist * outerBias / ((10.5 + energy * 8.5) * u_dpr));
  float flameStrands = smoothstep(0.28, 0.85, fireNoiseB) * flameBand;

  float wideGlow = exp(-absDist / ((28.0 + energy * 15.0) * u_dpr)) * 0.42;

  // Sacred geometry mandala (rotating outer runes + inner octagram)
  float mandala = 0.0;
  float pxLine = max(1.25 * u_dpr, 1.0);

  float runeRing = smoothstep(pxLine * 1.35, 0.0, abs(dist - r * 1.085));
  float runeAngle = angle + spin * 0.65;
  float runeSegments = smoothstep(0.05, 0.25, sin(runeAngle * 24.0)) *
                       smoothstep(-0.3, 0.2, cos(runeAngle * 8.0 + 0.6));
  mandala += runeRing * (0.28 + 0.72 * runeSegments) * 0.85;
  mandala += smoothstep(pxLine * 1.1, 0.0, abs(dist - r * 1.145)) * 0.42;

  if (r > 22.0 * u_dpr) {
    vec2 pRot1 = rot2d(-spin * 0.48) * rel;
    vec2 pRot2 = rot2d(-spin * 0.48 + 0.78539816) * rel;
    float sqHalf = r * 0.7071;
    float octagram = smoothstep(pxLine * 1.35, 0.0, min(abs(sdBox(pRot1, sqHalf)), abs(sdBox(pRot2, sqHalf))));
    float rimFade = smoothstep(r * 0.52, r * 0.86, dist) * smoothstep(r * 1.05, r * 0.97, dist);
    mandala += octagram * rimFade * 0.82;
  }

  float sparkDots = pow(max(0.0, sin(spunAngle * 34.0 + fireNoiseA * 9.0)), 14.0) *
                    exp(-absDist / (5.5 * u_dpr)) * u_fxIntensity;

  vec3 emberCol = vec3(0.88, 0.16, 0.01);
  vec3 goldOrange = vec3(1.0, 0.50, 0.05);
  vec3 hotCore = vec3(1.0, 0.96, 0.76);

  vec3 eldritchLight =
    emberCol * wideGlow * 0.95 +
    goldOrange * (flameStrands * 1.25 + mandala * 0.95) +
    hotCore * (coreBand * 1.15 + sparkDots * 1.5 + mandala * 0.25);

  outFireLight = eldritchLight * energyBoost * alpha;
}

// Dual-Hand Doctor Strange Eldritch Portals (works seamlessly for 1 or 2 hands!)
vec3 renderDualStrangePortals(vec2 pPx, vec2 baseVideoUv) {
  float m0, m1;
  vec2 h0, h1;
  vec3 f0, f1;

  evalStrangeRing(
    pPx,
    u_orbCenter[0],
    u_orbRadiusPx[0],
    u_orbAlpha[0],
    u_orbSpin[0],
    u_orbEnergy[0],
    m0,
    h0,
    f0
  );
  evalStrangeRing(
    pPx,
    u_orbCenter[1],
    u_orbRadiusPx[1],
    u_orbAlpha[1],
    u_orbSpin[1],
    u_orbEnergy[1],
    m1,
    h1,
    f1
  );

  vec2 warpedUv = clamp(baseVideoUv + h0 + h1, 0.0, 1.0);
  vec3 baseColor = texture(u_video, warpedUv).rgb;

  float combinedMask = clamp(max(m0, m1), 0.0, 1.0);
  vec2 vigCenter = m1 > m0 ? u_orbCenter[1] : u_orbCenter[0];

  vec3 composite = baseColor;
  if (combinedMask > 0.001) {
    vec3 filtered = renderColorMode(baseColor, warpedUv, v_screenUv, vigCenter, u_bwMode);
    composite = mix(baseColor, filtered, combinedMask);
  }

  vec3 finalCol = composite + f0 + f1;
  finalCol = finalCol / (1.0 + max(finalCol - 1.0, 0.0) * 0.55);
  return clamp(finalCol, 0.0, 1.0);
}

// 2-Hand Gap-Scaled: Naruto 3D Swirling Chakra Rasengan
vec3 renderRasengan(vec2 pPx, vec2 baseVideoUv) {
  vec2 centerPx = u_orbCenter[0] * u_resolution;
  vec2 rel = pPx - centerPx;
  float dist = length(rel);
  float r = max(u_orbRadiusPx[0], 1.0);
  float alpha = u_orbAlpha[0];
  float spin = u_orbSpin[0];
  float energy = u_orbEnergy[0];
  float rNorm = dist / r;
  float angle = atan(rel.y, rel.x);

  if (rNorm > 2.35) {
    return texture(u_video, clamp(baseVideoUv, 0.0, 1.0)).rgb;
  }

  float sphereMask = smoothstep(1.03, 0.94, rNorm);
  float intensity = (0.75 + u_fxIntensity * 0.65) * (0.9 + energy * 0.35);

  vec2 nXY = rel / r;
  float nZ = sqrt(max(0.0, 1.0 - min(dot(nXY, nXY), 1.0)));
  vec2 refractOffset = -nXY * (1.0 - nZ) * 0.036 * sphereMask * alpha;

  float outerDist = max(0.0, dist - r);
  float windRipple = sin(angle * 6.0 - spin * 2.2 - rNorm * 9.0);
  vec2 outerWarp = vec2(-rel.y, rel.x) / max(dist, 1.0) * windRipple *
                   exp(-outerDist / (24.0 * u_dpr)) * 0.008 * alpha;

  vec3 bgColor = texture(u_video, clamp(baseVideoUv + refractOffset + outerWarp, 0.0, 1.0)).rgb;

  vec3 N = vec3(nXY, nZ);

  vec3 pA = N;
  pA.yz = rot2d(0.55) * pA.yz;
  pA.xz = rot2d(spin * 1.9) * pA.xz;
  float lonA = atan(pA.z, pA.x);
  float swirlA = fbm(vec2(lonA * 2.2 + pA.y * 4.5, pA.y * 5.0 - u_time * 3.8));
  float bandA = pow(smoothstep(0.32, 0.92, sin(lonA * 3.0 + pA.y * 8.0 + swirlA * 5.5) * 0.5 + 0.5), 2.2);

  vec3 pB = N;
  pB.xy = rot2d(-0.82) * pB.xy;
  pB.yz = rot2d(-spin * 1.55) * pB.yz;
  float lonB = atan(pB.z, pB.y);
  float swirlB = fbm(vec2(lonB * 2.4 - pB.x * 4.0, pB.x * 5.2 + u_time * 4.4));
  float bandB = pow(smoothstep(0.30, 0.94, sin(lonB * 4.0 - pB.x * 7.5 + swirlB * 5.0) * 0.5 + 0.5), 2.4);

  vec3 pC = N;
  pC.xz = rot2d(spin * 2.8) * pC.xz;
  pC.xy = rot2d(1.1) * pC.xy;
  float swirlC = fbm(vec2(pC.x * 5.5 + u_time * 5.0, pC.y * 5.5 - u_time * 4.2));

  float coreGlow = exp(-rNorm * rNorm * 4.2);
  float innerHot = exp(-rNorm * rNorm * 11.5);

  float fresnel = pow(clamp(1.0 - nZ, 0.0, 1.0), 2.1) * sphereMask;
  float shellEdge = exp(-abs(dist - r) / (3.8 * u_dpr));

  float outerAngle = angle - spin * 1.5 - rNorm * 3.4;
  float outerNoise = fbm(vec2(cos(outerAngle) * 3.2, sin(outerAngle) * 3.2) + vec2(u_time * 2.2, -rNorm * 2.5));
  float outerAura = exp(-outerDist / ((28.0 + energy * 18.0) * u_dpr));
  float windWisps = smoothstep(0.36, 0.88, outerNoise) * exp(-outerDist / ((16.0 + energy * 12.0) * u_dpr));

  vec3 deepCobalt = vec3(0.02, 0.30, 1.0);
  vec3 electricCyan = vec3(0.14, 0.86, 1.0);
  vec3 pureWhiteCyan = vec3(0.92, 0.99, 1.0);

  vec3 sphereChakra =
    deepCobalt * (0.48 + swirlC * 0.55) +
    electricCyan * (bandA * 1.05 + bandB * 0.95 + fresnel * 1.25) +
    pureWhiteCyan * (coreGlow * 0.95 + innerHot * 1.15 + bandA * bandB * 0.85);

  vec3 outerChakra =
    deepCobalt * outerAura * 0.72 +
    electricCyan * (windWisps * 1.15 + shellEdge * 0.9) +
    pureWhiteCyan * (shellEdge * 0.65);

  vec3 tintedBg = mix(bgColor, bgColor * vec3(0.55, 0.82, 1.0), sphereMask * 0.55 * alpha);
  vec3 totalChakra = (sphereChakra * sphereMask + outerChakra) * intensity * alpha;

  vec3 finalCol = tintedBg + totalChakra;
  finalCol = finalCol / (1.0 + max(finalCol - 1.0, 0.0) * 0.58);
  return clamp(finalCol, 0.0, 1.0);
}

void main() {
  vec2 videoUv = screenToVideoUv(v_screenUv);

  // Effect 1: Dual Doctor Strange Eldritch Rings
  if (u_shaderEffect == 1) {
    if (u_orbAlpha[0] <= 0.002 && u_orbAlpha[1] <= 0.002) {
      outColor = vec4(texture(u_video, clamp(videoUv, 0.0, 1.0)).rgb, 1.0);
      return;
    }
    vec2 pPx = v_screenUv * u_resolution;
    outColor = vec4(renderDualStrangePortals(pPx, videoUv), 1.0);
    return;
  }

  // Effect 2: Naruto Rasengan
  if (u_shaderEffect == 2) {
    if (u_orbAlpha[0] <= 0.002 || u_orbRadiusPx[0] <= 1.0) {
      outColor = vec4(texture(u_video, clamp(videoUv, 0.0, 1.0)).rgb, 1.0);
      return;
    }
    vec2 pPx = v_screenUv * u_resolution;
    outColor = vec4(renderRasengan(pPx, videoUv), 1.0);
    return;
  }

  // Effect 0: Advanced 4-Point Crossing Box (+ optional 2nd Middle & 3rd Ring Stack Rectangles)
  vec3 color = texture(u_video, clamp(videoUv, 0.0, 1.0)).rgb;

  bool hasBottom = (u_shaderEffect == 0 && u_polyCount >= 3 && u_portalAlpha > 0.001);
  bool hasTop = (u_shaderEffect == 0 && u_topPolyCount >= 3 && u_topPortalAlpha > 0.001);
  bool hasRing = (u_shaderEffect == 0 && u_ringPolyCount >= 3 && u_ringPortalAlpha > 0.001);

  if (!hasBottom && !hasTop && !hasRing) {
    outColor = vec4(color, 1.0);
    return;
  }

  vec2 pPx = v_screenUv * u_resolution;
  vec3 finalColor = color;
  float bottomEdge = 0.0;
  float topEdge = 0.0;
  float ringEdge = 0.0;

  if (hasBottom) {
    float sd = polygonSignedDistance(pPx);
    float polyMask = 1.0 - smoothstep(-0.5, 0.5, sd);
    float mask = polyMask * u_portalAlpha;
    bottomEdge = (1.0 - smoothstep(0.0, 1.35 * u_dpr, abs(sd))) * u_portalAlpha * 0.28;

    if (mask > 0.0005) {
      vec3 filtered = renderColorMode(color, videoUv, v_screenUv, polygonCentroid(), u_bwMode);
      finalColor = mix(finalColor, filtered, mask);
    }
  }

  if (hasTop) {
    float sdTop = topPolygonSignedDistance(pPx);
    float topPolyMask = 1.0 - smoothstep(-0.5, 0.5, sdTop);
    float topMask = topPolyMask * u_topPortalAlpha;
    topEdge = (1.0 - smoothstep(0.0, 1.45 * u_dpr, abs(sdTop))) * u_topPortalAlpha * 0.42;

    if (topMask > 0.0005) {
      vec3 filteredTop = renderColorMode(color, videoUv, v_screenUv, topPolygonCentroid(), u_topBwMode);
      finalColor = mix(finalColor, filteredTop, topMask);
    }
  }

  if (hasRing) {
    float sdRing = ringPolygonSignedDistance(pPx);
    float ringPolyMask = 1.0 - smoothstep(-0.5, 0.5, sdRing);
    float ringMask = ringPolyMask * u_ringPortalAlpha;
    ringEdge = (1.0 - smoothstep(0.0, 1.45 * u_dpr, abs(sdRing))) * u_ringPortalAlpha * 0.45;

    if (ringMask > 0.0005) {
      vec3 filteredRing = renderColorMode(color, videoUv, v_screenUv, ringPolygonCentroid(), u_ringBwMode);
      finalColor = mix(finalColor, filteredRing, ringMask);
    }
  }

  // Crisp frosted-glass optical hairlines for stacked portal tiers
  vec3 primaryRim = vec3(0.96, 0.97, 1.0);
  vec3 tier2Rim = vec3(1.0, 0.89, 0.68);
  vec3 tier3Rim = vec3(0.58, 0.87, 1.0);
  finalColor +=
    primaryRim * bottomEdge * 0.95 +
    tier2Rim * topEdge * 0.82 +
    tier3Rim * ringEdge * 0.85;
  outColor = vec4(clamp(finalColor, 0.0, 1.0), 1.0);
}
`;

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Unable to allocate WebGL2 shader object.');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(`WebGL2 shader compile failed: ${info}`);
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vertexSrc: string,
  fragmentSrc: string,
): WebGLProgram {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertexSrc);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    throw new Error('Unable to allocate WebGL2 program.');
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);

  gl.deleteShader(vert);
  gl.deleteShader(frag);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) ?? 'Unknown link error';
    gl.deleteProgram(program);
    throw new Error(`WebGL2 program link failed: ${info}`);
  }
  return program;
}

export class WebGLPortalRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private videoTexture: WebGLTexture;
  private hasUploadedFrame = false;

  private readonly uVideo: WebGLUniformLocation | null;
  private readonly uTime: WebGLUniformLocation | null;
  private readonly uResolution: WebGLUniformLocation | null;
  private readonly uCoverScale: WebGLUniformLocation | null;
  private readonly uShaderEffect: WebGLUniformLocation | null;
  private readonly uPoly: WebGLUniformLocation | null;
  private readonly uPolyCount: WebGLUniformLocation | null;
  private readonly uPortalAlpha: WebGLUniformLocation | null;
  private readonly uTopPoly: WebGLUniformLocation | null;
  private readonly uTopPolyCount: WebGLUniformLocation | null;
  private readonly uTopPortalAlpha: WebGLUniformLocation | null;
  private readonly uTopBwMode: WebGLUniformLocation | null;
  private readonly uRingPoly: WebGLUniformLocation | null;
  private readonly uRingPolyCount: WebGLUniformLocation | null;
  private readonly uRingPortalAlpha: WebGLUniformLocation | null;
  private readonly uRingBwMode: WebGLUniformLocation | null;
  private readonly uOrbCenter: WebGLUniformLocation | null;
  private readonly uOrbRadiusPx: WebGLUniformLocation | null;
  private readonly uOrbAlpha: WebGLUniformLocation | null;
  private readonly uOrbSpin: WebGLUniformLocation | null;
  private readonly uOrbEnergy: WebGLUniformLocation | null;
  private readonly uFxIntensity: WebGLUniformLocation | null;
  private readonly uBwMode: WebGLUniformLocation | null;
  private readonly uContrast: WebGLUniformLocation | null;
  private readonly uGrain: WebGLUniformLocation | null;
  private readonly uDpr: WebGLUniformLocation | null;

  private readonly polyBuffer = new Float32Array(8);
  private readonly topPolyBuffer = new Float32Array(8);
  private readonly ringPolyBuffer = new Float32Array(8);
  private readonly orbCenterBuf = new Float32Array(4);
  private readonly orbRadiusBuf = new Float32Array(2);
  private readonly orbAlphaBuf = new Float32Array(2);
  private readonly orbSpinBuf = new Float32Array(2);
  private readonly orbEnergyBuf = new Float32Array(2);

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      throw new Error('WebGL2 is not supported or is disabled in this browser.');
    }

    this.gl = gl;
    this.program = createProgram(gl, VERTEX_SHADER_SOURCE, FRAGMENT_SHADER_SOURCE);

    const vao = gl.createVertexArray();
    if (!vao) {
      throw new Error('Failed to create WebGL2 Vertex Array Object.');
    }
    this.vao = vao;

    const texture = gl.createTexture();
    if (!texture) {
      throw new Error('Failed to create WebGL2 video texture.');
    }
    this.videoTexture = texture;

    gl.bindTexture(gl.TEXTURE_2D, this.videoTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([14, 14, 16, 255]),
    );

    this.uVideo = gl.getUniformLocation(this.program, 'u_video');
    this.uTime = gl.getUniformLocation(this.program, 'u_time');
    this.uResolution = gl.getUniformLocation(this.program, 'u_resolution');
    this.uCoverScale = gl.getUniformLocation(this.program, 'u_coverScale');
    this.uShaderEffect = gl.getUniformLocation(this.program, 'u_shaderEffect');
    this.uPoly =
      gl.getUniformLocation(this.program, 'u_poly') ??
      gl.getUniformLocation(this.program, 'u_poly[0]');
    this.uPolyCount = gl.getUniformLocation(this.program, 'u_polyCount');
    this.uPortalAlpha = gl.getUniformLocation(this.program, 'u_portalAlpha');
    this.uTopPoly =
      gl.getUniformLocation(this.program, 'u_topPoly') ??
      gl.getUniformLocation(this.program, 'u_topPoly[0]');
    this.uTopPolyCount = gl.getUniformLocation(this.program, 'u_topPolyCount');
    this.uTopPortalAlpha = gl.getUniformLocation(this.program, 'u_topPortalAlpha');
    this.uTopBwMode = gl.getUniformLocation(this.program, 'u_topBwMode');
    this.uRingPoly =
      gl.getUniformLocation(this.program, 'u_ringPoly') ??
      gl.getUniformLocation(this.program, 'u_ringPoly[0]');
    this.uRingPolyCount = gl.getUniformLocation(this.program, 'u_ringPolyCount');
    this.uRingPortalAlpha = gl.getUniformLocation(this.program, 'u_ringPortalAlpha');
    this.uRingBwMode = gl.getUniformLocation(this.program, 'u_ringBwMode');
    this.uOrbCenter =
      gl.getUniformLocation(this.program, 'u_orbCenter') ??
      gl.getUniformLocation(this.program, 'u_orbCenter[0]');
    this.uOrbRadiusPx =
      gl.getUniformLocation(this.program, 'u_orbRadiusPx') ??
      gl.getUniformLocation(this.program, 'u_orbRadiusPx[0]');
    this.uOrbAlpha =
      gl.getUniformLocation(this.program, 'u_orbAlpha') ??
      gl.getUniformLocation(this.program, 'u_orbAlpha[0]');
    this.uOrbSpin =
      gl.getUniformLocation(this.program, 'u_orbSpin') ??
      gl.getUniformLocation(this.program, 'u_orbSpin[0]');
    this.uOrbEnergy =
      gl.getUniformLocation(this.program, 'u_orbEnergy') ??
      gl.getUniformLocation(this.program, 'u_orbEnergy[0]');
    this.uFxIntensity = gl.getUniformLocation(this.program, 'u_fxIntensity');
    this.uBwMode = gl.getUniformLocation(this.program, 'u_bwMode');
    this.uContrast = gl.getUniformLocation(this.program, 'u_contrast');
    this.uGrain = gl.getUniformLocation(this.program, 'u_grain');
    this.uDpr = gl.getUniformLocation(this.program, 'u_dpr');
  }

  public uploadVideoFrame(video: HTMLVideoElement): void {
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return;
    }
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    this.hasUploadedFrame = true;
  }

  public render(uniforms: ShaderUniforms, dpr: number): void {
    const gl = this.gl;
    if (uniforms.width <= 0 || uniforms.height <= 0) return;

    gl.viewport(0, 0, uniforms.width, uniforms.height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTexture);

    gl.uniform1i(this.uVideo, 0);
    gl.uniform1f(this.uTime, uniforms.time);
    gl.uniform2f(this.uResolution, uniforms.width, uniforms.height);
    gl.uniform2f(this.uCoverScale, uniforms.coverScale.scaleX, uniforms.coverScale.scaleY);
    gl.uniform1i(this.uShaderEffect, this.hasUploadedFrame ? uniforms.shaderEffect : -1);

    this.polyBuffer.fill(0);
    const count = Math.min(uniforms.poly.length, uniforms.polyCount, 4);
    for (let i = 0; i < count; i++) {
      this.polyBuffer[i * 2] = uniforms.poly[i].x;
      this.polyBuffer[i * 2 + 1] = uniforms.poly[i].y;
    }

    gl.uniform2fv(this.uPoly, this.polyBuffer);
    gl.uniform1i(this.uPolyCount, this.hasUploadedFrame ? count : 0);
    gl.uniform1f(this.uPortalAlpha, uniforms.portalAlpha);

    this.topPolyBuffer.fill(0);
    const topCount = Math.min(uniforms.topPoly.length, uniforms.topPolyCount, 4);
    for (let i = 0; i < topCount; i++) {
      this.topPolyBuffer[i * 2] = uniforms.topPoly[i].x;
      this.topPolyBuffer[i * 2 + 1] = uniforms.topPoly[i].y;
    }
    gl.uniform2fv(this.uTopPoly, this.topPolyBuffer);
    gl.uniform1i(this.uTopPolyCount, this.hasUploadedFrame ? topCount : 0);
    gl.uniform1f(this.uTopPortalAlpha, uniforms.topPortalAlpha);
    gl.uniform1i(this.uTopBwMode, uniforms.topBwMode);

    this.ringPolyBuffer.fill(0);
    const ringCount = Math.min(uniforms.ringPoly.length, uniforms.ringPolyCount, 4);
    for (let i = 0; i < ringCount; i++) {
      this.ringPolyBuffer[i * 2] = uniforms.ringPoly[i].x;
      this.ringPolyBuffer[i * 2 + 1] = uniforms.ringPoly[i].y;
    }
    gl.uniform2fv(this.uRingPoly, this.ringPolyBuffer);
    gl.uniform1i(this.uRingPolyCount, this.hasUploadedFrame ? ringCount : 0);
    gl.uniform1f(this.uRingPortalAlpha, uniforms.ringPortalAlpha);
    gl.uniform1i(this.uRingBwMode, uniforms.ringBwMode);

    for (let i = 0; i < 2; i++) {
      const orb = uniforms.orbs[i];
      this.orbCenterBuf[i * 2] = orb.center.x;
      this.orbCenterBuf[i * 2 + 1] = orb.center.y;
      this.orbRadiusBuf[i] = this.hasUploadedFrame ? orb.radiusPx : 0;
      this.orbAlphaBuf[i] = this.hasUploadedFrame ? orb.alpha : 0;
      this.orbSpinBuf[i] = orb.spin;
      this.orbEnergyBuf[i] = orb.energy;
    }

    gl.uniform2fv(this.uOrbCenter, this.orbCenterBuf);
    gl.uniform1fv(this.uOrbRadiusPx, this.orbRadiusBuf);
    gl.uniform1fv(this.uOrbAlpha, this.orbAlphaBuf);
    gl.uniform1fv(this.uOrbSpin, this.orbSpinBuf);
    gl.uniform1fv(this.uOrbEnergy, this.orbEnergyBuf);

    gl.uniform1f(this.uFxIntensity, uniforms.fxIntensity);
    gl.uniform1i(this.uBwMode, uniforms.bwMode);
    gl.uniform1f(this.uContrast, uniforms.contrast);
    gl.uniform1f(this.uGrain, uniforms.grain);
    gl.uniform1f(this.uDpr, dpr);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  public dispose(): void {
    const gl = this.gl;
    gl.deleteTexture(this.videoTexture);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }
}
