/**
 * useSpringPhysics.js
 * Pure ES2024 — Second-order Hooke's law damped harmonic oscillator ODE solver
 *   ẍ = −k(x − x_target) − c·ẋ  / m
 * with configurable stiffness: 210, damping: 19, mass: 1.0 — driving tactile
 * hover elevation, tap compression and modal depth-push animations at 60 FPS.
 */

import { ref, computed, onBeforeUnmount, readonly } from 'vue';

/**
 * Integrate the damped spring ODE with semi-implicit Euler at fixed sub-steps.
 * @returns {{ x: number, v: number, done: boolean }}
 */
export function stepSpring(x, v, target, { stiffness = 210, damping = 19, mass = 1.0, dt = 1 / 60, precision = 0.0005 } = {}) {
  const k = stiffness;
  const c = damping;
  const m = mass;
  // Sub-step for stability at high stiffness
  const subSteps = Math.max(1, Math.ceil(dt / (0.008 / Math.sqrt(k / m))));
  const h = dt / subSteps;
  let xi = x;
  let vi = v;
  for (let i = 0; i < subSteps; i++) {
    const a = (-k * (xi - target) - c * vi) / m;
    vi += a * h;
    xi += vi * h;
  }
  const done = Math.abs(xi - target) < precision && Math.abs(vi) < precision;
  if (done) {
    xi = target;
    vi = 0;
  }
  return { x: xi, v: vi, done };
}

/**
 * Analytic under-damped solution (for reference / exact hover poses):
 *   x(t) = target + e^(−ζωt)·(A·cos(ωd·t) + B·sin(ωd·t))
 */
export function springAnalytic(t, x0, v0, target, { stiffness = 210, damping = 19, mass = 1.0 } = {}) {
  const omega0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const A = x0 - target;
  if (zeta < 1) {
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const B = (v0 + zeta * omega0 * A) / omegaD;
    return target + Math.exp(-zeta * omega0 * t) * (A * Math.cos(omegaD * t) + B * Math.sin(omegaD * t));
  }
  // critically / over damped
  return target + Math.exp(-omega0 * t) * (A + (v0 + omega0 * A) * t);
}

/**
 * Vue composable: reactive spring value driven by rAF.
 * @param {number} initial
 * @param {object} config — { stiffness, damping, mass }
 */
export function useSpring(initial = 0, config = {}) {
  const value = ref(initial);
  const target = ref(initial);
  const velocity = ref(0);
  const isSettled = ref(true);
  let rafId = 0;
  let lastTs = 0;
  let x = initial;
  let v = 0;

  function tick(ts) {
    if (!lastTs) lastTs = ts;
    let dt = (ts - lastTs) / 1000;
    lastTs = ts;
    dt = Math.min(dt, 0.05); // clamp tab-switch spikes
    const res = stepSpring(x, v, target.value, { ...config, dt });
    x = res.x;
    v = res.v;
    value.value = x;
    velocity.value = v;
    if (res.done) {
      isSettled.value = true;
      rafId = 0;
      lastTs = 0;
      return;
    }
    rafId = requestAnimationFrame(tick);
  }

  function set(t) {
    target.value = t;
    isSettled.value = false;
    if (!rafId) {
      lastTs = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  onBeforeUnmount(() => {
    if (rafId) cancelAnimationFrame(rafId);
  });

  return { value: readonly(value), target: readonly(target), velocity: readonly(velocity), isSettled: readonly(isSettled), set };
}

/**
 * Spring-driven CSS transform string for hover/tap card effects.
 * Returns e.g. "scale(1.015) translateZ(12px)".
 */
export function useCardSpring(config = {}) {
  const hover = useSpring(0, config); // 0 rest → 1 hovered
  const tap = useSpring(1, config);   // 1 rest → 0.96 pressed

  const transform = computed(() => {
    const h = hover.value;
    const t = tap.value;
    const scale = 1 + 0.015 * h - 0.04 * (1 - t);
    const lift = -6 * h;
    return `perspective(900px) translateY(${lift.toFixed(2)}px) scale(${scale.toFixed(4)})`;
  });

  return { hover, tap, transform };
}

export default { stepSpring, springAnalytic, useSpring, useCardSpring };
