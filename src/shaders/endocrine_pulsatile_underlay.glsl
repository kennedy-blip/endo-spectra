#version 300 es
/**
 * endocrine_pulsatile_underlay.glsl
 * WebGL2 — Living hypothalamic-pituitary pulsatile neuro-secretory wavefield +
 * hexagonal follicular colloid Voronoi lattice. Shifts palette by
 * u_thyroidMetabolicIndex / u_cortisolLevel: euthyroid cyan-violet ↔
 * hyper-metabolic solar coral-gold ↔ hypothyroid frost-indigo.
 */
precision highp float;

uniform vec2  u_resolution;
uniform float u_time;
uniform float u_ultradianPhase;      // 0..1 — HPA ultradian pulse phase
uniform float u_thyroidMetabolicIndex; // 0 hypothyroid .. 0.5 euthyroid .. 1 hyper
uniform float u_cortisolLevel;        // 0..1.5
uniform vec2  u_pointer;              // normalized 0..1
uniform float u_gyroTilt;             // radians device tilt
uniform float u_ecoMode;              // 1 = low-GPU matte fallback

out vec4 fragColor;

/* ── Hash / Noise ─────────────────────────────────────────────── */
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(17.3, 9.1);
    a *= 0.5;
  }
  return v;
}

/* ── Hexagonal follicular colloid Voronoi lattice ─────────────── */
vec2 hexCenter(vec2 p) {
  vec2 s = vec2(1.0, 1.7320508);
  vec2 a = mod(p, s) - s * 0.5;
  vec2 b = mod(p - s * 0.5, s) - s * 0.5;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  return p - gv;
}

float hexVoronoiEdge(vec2 p, float t) {
  vec2 c = hexCenter(p);
  vec2 diff = p - c;
  float d = length(diff);
  // gentle per-cell breathing
  float cell = hash21(c);
  float breathe = 0.5 + 0.5 * sin(t * 0.6 + cell * 6.2831);
  float colloid = smoothstep(0.42 + 0.06 * breathe, 0.30, d);
  float rim = smoothstep(0.05, 0.0, abs(d - 0.38));
  return colloid * 0.55 + rim * 0.8;
}

/* ── Pulsatile neuro-secretory wavefield ──────────────────────── */
float secretoryWave(vec2 uv, float t, float phase) {
  float w = 0.0;
  // 75–110 min ultradian pulses rendered as traveling waves (~compressed time)
  float pulse = 0.5 + 0.5 * sin((t * 0.9 + phase * 6.2831));
  pulse = pow(pulse, 2.2);
  // Hypothalamic release fibers — radial arcs from pituitary focal point
  vec2 pit = vec2(0.5, 0.62);
  float r = length(uv - pit);
  w += 0.45 * sin(r * 22.0 - t * 1.7) * exp(-r * 1.8) * (0.4 + pulse);
  // Portal-crest bands
  w += 0.3 * sin(uv.y * 14.0 + t * 0.8 + fbm(uv * 3.0 + t * 0.05) * 3.0);
  // Capillary mesh shimmer
  w += 0.25 * fbm(uv * 6.0 + vec2(t * 0.12, -t * 0.07));
  return w;
}

/* ── Palette: euthyroid cyan-violet ↔ coral-gold ↔ frost-indigo ─ */
vec3 palette(float m, float cortisol) {
  vec3 hypo   = vec3(0.24, 0.28, 0.62);  // frost indigo
  vec3 euthy  = vec3(0.16, 0.55, 0.72);  // bioluminescent cyan-violet mix
  vec3 hyper  = vec3(0.98, 0.52, 0.28);  // solar coral-gold
  vec3 base = mix(hypo, euthy, smoothstep(0.0, 0.5, m));
  base = mix(base, hyper, smoothstep(0.5, 1.0, m));
  // cortisol warms the field
  vec3 stress = vec3(0.85, 0.35, 0.42);
  return mix(base, stress, clamp(cortisol * 0.35, 0.0, 0.5));
}

void main() {
  vec2 frag = gl_FragCoord.xy / u_resolution;
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  vec2 uv = frag;
  uv.x *= aspect;

  float t = u_time;
  float m = clamp(u_thyroidMetabolicIndex, 0.0, 1.0);
  float cort = clamp(u_cortisolLevel, 0.0, 1.5);

  // Eco mode: single static gradient + one noise octave
  if (u_ecoMode > 0.5) {
    vec3 col = palette(m, cort) * (0.22 + 0.18 * frag.y);
    col += palette(m, cort) * 0.12 * noise(uv * 3.0);
    fragColor = vec4(col, 1.0);
    return;
  }

  vec3 accent = palette(m, cort);
  vec3 deep = vec3(0.027, 0.047, 0.094); // #070c18

  // Pointer-reactive refraction
  vec2 ptr = u_pointer;
  vec2 duv = uv - vec2(ptr.x * aspect, 1.0 - ptr.y);
  float ptrGlow = exp(-length(duv) * 3.2) * 0.5;

  // Gyro tilt parallax
  float tilt = u_gyroTilt;
  vec2 par = vec2(cos(tilt), sin(tilt)) * 0.03;

  float wave = secretoryWave(uv + par, t, u_ultradianPhase);
  float hex = hexVoronoiEdge((uv + par * 1.6) * 7.5, t);

  // Follicular colloid: stronger lattice near euthyroid/hyper (active colloid turnover)
  float colloidAmt = 0.35 + 0.45 * m;
  float lattice = hex * colloidAmt;

  // Vertical neurosecretory gradient (median eminence → pituitary)
  float grad = smoothstep(0.0, 1.0, frag.y);

  vec3 col = deep;
  col += accent * 0.30 * (0.5 + 0.5 * wave);
  col += accent * lattice * 0.38;
  col += vec3(0.55, 0.45, 0.95) * 0.16 * pow(max(0.0, wave), 2.0); // violet secretory glints
  col += accent * ptrGlow;
  col += vec3(1.0) * 0.04 * pow(1.0 - grad, 3.0); // top specular catch
  col *= 0.75 + 0.35 * grad;

  // Film-safe dither to prevent banding
  float dither = (hash21(gl_FragCoord.xy + t) - 0.5) * 0.012;
  col += dither;

  fragColor = vec4(col, 1.0);
}
