#version 300 es
/**
 * lh_tirads_densitometer_lens.glsl
 * WebGL2 — Quantitative lateral-flow LH strip densitometer lens (Kubelka-Munk /
 * Beer-Lambert reflectance: T/C = ln(I0/IT) / ln(I0/IC)) + nodule contour
 * edge-enhancement pass for ACR TI-RADS sonographic preview.
 */
precision highp float;

uniform sampler2D u_stripTex;      // strip video/photo
uniform vec2  u_resolution;
uniform float u_time;
uniform vec4  u_testLineRect;      // x,y,w,h normalized (test band ROI)
uniform vec4  u_controlLineRect;   // control band ROI
uniform float u_exposure;          // manual exposure lock value
uniform float u_awbR;              // white-balance gains (AWB lock)
uniform float u_awbG;
uniform float u_awbB;
uniform float u_torchBoost;        // calibrated D65 torch
uniform float u_overlayMode;       // 0 raw, 1 ROI overlay, 2 ratio heatmap
uniform float u_contourMode;       // TI-RADS edge contour boost

out vec4 fragColor;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 wb(vec3 c) {
  return c * vec3(u_awbR, u_awbG, u_awbB);
}

/* Sample band-mean intensity over a ROI rect */
vec3 bandMean(sampler2D tex, vec4 rect, vec2 res) {
  vec3 acc = vec3(0.0);
  float n = 0.0;
  const int STEPS = 6;
  for (int i = 0; i < STEPS; i++) {
    for (int j = 0; j < STEPS; j++) {
      vec2 uv = rect.xy + rect.zw * ((float(i) + 0.5) / float(STEPS), (float(j) + 0.5) / float(STEPS));
      acc += wb(texture(tex, uv).rgb);
      n += 1.0;
    }
  }
  return acc / max(n, 1.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  vec3 raw = texture(u_stripTex, uv).rgb;
  vec3 col = wb(raw) * u_exposure * (1.0 + u_torchBoost * 0.35);

  // ── Densitometry pass ───────────────────────────────────────
  vec3 i0s = bandMean(u_stripTex, vec4(0.02, 0.02, 0.96, 0.96), u_resolution); // membrane background
  vec3 its = bandMean(u_stripTex, u_testLineRect, u_resolution);
  vec3 ics = bandMean(u_stripTex, u_controlLineRect, u_resolution);

  float I0 = max(luma(i0s), 1e-4);
  float IT = max(luma(its), 1e-4);
  float IC = max(luma(ics), 1e-4);

  float lnT = log(I0 / IT);
  float lnC = log(I0 / IC);
  float tc = lnC > 1e-5 ? lnT / lnC : 0.0;
  tc = clamp(tc, 0.0, 4.0);

  if (u_overlayMode > 1.5) {
    // Ratio heatmap: false-color T/C over membrane
    float v = clamp(tc / 2.0, 0.0, 1.0);
    vec3 heat = mix(vec3(0.05, 0.15, 0.45), vec3(0.95, 0.85, 0.2), smoothstep(0.0, 0.55, v));
    heat = mix(heat, vec3(0.95, 0.2, 0.15), smoothstep(0.55, 1.0, v));
    float bands = 0.0;
    // visualize band positions
    vec2 tc0 = (uv - u_testLineRect.xy) / max(u_testLineRect.zw, vec2(1e-5));
    vec2 cc0 = (uv - u_controlLineRect.xy) / max(u_controlLineRect.zw, vec2(1e-5));
    if (all(greaterThan(tc0, vec2(0.0))) && all(lessThan(tc0, vec2(1.0)))) bands = 0.5;
    if (all(greaterThan(cc0, vec2(0.0))) && all(lessThan(cc0, vec2(1.0)))) bands = 0.8;
    fragColor = vec4(mix(heat, vec3(1.0), bands * 0.35), 1.0);
    return;
  }

  if (u_overlayMode > 0.5) {
    // ROI overlay: green control, amber test, with live T/C badge glow
    vec2 t0 = (uv - u_testLineRect.xy) / max(u_testLineRect.zw, vec2(1e-5));
    vec2 c0 = (uv - u_controlLineRect.xy) / max(u_controlLineRect.zw, vec2(1e-5));
    float inT = step(0.0, t0.x) * step(t0.x, 1.0) * step(0.0, t0.y) * step(t0.y, 1.0);
    float inC = step(0.0, c0.x) * step(c0.x, 1.0) * step(0.0, c0.y) * step(c0.y, 1.0);
    float edgeT = inT * (1.0 - step(0.92, max(abs(t0.x - 0.5), abs(t0.y - 0.5)) * 2.0));
    float edgeC = inC * (1.0 - step(0.92, max(abs(c0.x - 0.5), abs(c0.y - 0.5)) * 2.0));
    col = mix(col, vec3(0.98, 0.75, 0.15), inT * 0.18 + (1.0 - edgeT) * inT * 0.85);
    col = mix(col, vec3(0.2, 0.95, 0.55), inC * 0.14 + (1.0 - edgeC) * inC * 0.8);
    // pulsing scan line
    float scan = smoothstep(0.02, 0.0, abs(uv.y - fract(u_time * 0.35)));
    col += vec3(0.3, 0.7, 1.0) * scan * 0.25;
    fragColor = vec4(col, 1.0);
    return;
  }

  // ── TI-RADS nodule contour edge-enhancement (Sobel on luma) ─
  if (u_contourMode > 0.5) {
    vec2 px = 1.0 / u_resolution;
    float l00 = luma(texture(u_stripTex, uv + px * vec2(-1.0, -1.0)).rgb);
    float l10 = luma(texture(u_stripTex, uv + px * vec2( 0.0, -1.0)).rgb);
    float l20 = luma(texture(u_stripTex, uv + px * vec2( 1.0, -1.0)).rgb);
    float l01 = luma(texture(u_stripTex, uv + px * vec2(-1.0,  0.0)).rgb);
    float l21 = luma(texture(u_stripTex, uv + px * vec2( 1.0,  0.0)).rgb);
    float l02 = luma(texture(u_stripTex, uv + px * vec2(-1.0,  1.0)).rgb);
    float l12 = luma(texture(u_stripTex, uv + px * vec2( 0.0,  1.0)).rgb);
    float l22 = luma(texture(u_stripTex, uv + px * vec2( 1.0,  1.0)).rgb);
    float gx = -l00 - 2.0 * l01 - l02 + l20 + 2.0 * l21 + l22;
    float gy = -l00 - 2.0 * l10 - l20 + l02 + 2.0 * l12 + l22;
    float edge = length(vec2(gx, gy));
    col = mix(col, vec3(0.35, 0.95, 0.85), smoothstep(0.18, 0.55, edge) * 0.75);
    fragColor = vec4(col, 1.0);
    return;
  }

  fragColor = vec4(col, 1.0);
}
