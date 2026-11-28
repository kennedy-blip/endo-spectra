//! hpa_ultradian_rk4.rs
//! 4th-order Runge-Kutta coupled CRH–ACTH–Cortisol ultradian/circadian
//! differential-equation solver with Goodwin–Walker Hill negative feedback,
//! SCN photic drive and 75–110 min secretory pulses.

/// HPA axis parameters (mirrors ES2024 engine defaults).
#[derive(Clone, Copy, Debug)]
pub struct HpaParams {
    pub k_basal: f64,
    pub k2: f64,
    pub k3: f64,
    pub gamma1: f64,
    pub gamma2: f64,
    pub gamma3: f64,
    pub ki_gr: f64,
    pub ki_mr: f64,
    pub n_h: f64,
    pub m_h: f64,
    pub tau_adrenal_min: f64,
    pub ultradian_period_min: f64,
    pub ultradian_amp: f64,
    pub circadian_amp: f64,
    pub circadian_phase: f64,
    pub dt_min: f64,
}

impl Default for HpaParams {
    fn default() -> Self {
        Self {
            k_basal: 0.10,
            k2: 1.15,
            k3: 12.5, // ACTH → Cortisol (nmol/L); C_ss = k3·A/γ3 ≈ 278·A
            gamma1: 0.32,
            gamma2: 0.26,
            gamma3: 0.058,
            ki_gr: 390.0,
            ki_mr: 250.0,
            n_h: 1.5,
            m_h: 1.15,
            tau_adrenal_min: 8.0,
            ultradian_period_min: 95.0,
            ultradian_amp: 0.40,
            circadian_amp: 1.45,
            circadian_phase: 0.0,
            dt_min: 0.5,
        }
    }
}

/// SCN photic circadian drive L_SCN(t) — peak ~07:00 local.
pub fn scn_drive(time_hours: f64, p: &HpaParams) -> f64 {
    let phase = time_hours.rem_euclid(24.0);
    let angle = std::f64::consts::TAU * (phase - 7.0 + p.circadian_phase) / 24.0;
    p.circadian_amp * (0.5 + 0.5 * angle.cos())
}

/// Ultradian secretory pulse train (raised-cosine bursts).
pub fn ultradian_pulse(time_min: f64, p: &HpaParams) -> f64 {
    let period = p.ultradian_period_min;
    let ph = time_min.rem_euclid(period);
    let x = std::f64::consts::TAU * ph / period;
    p.ultradian_amp * x.sin().max(0.0).powi(3)
}

#[derive(Clone, Copy, Debug)]
struct State {
    crh: f64,
    acth: f64,
    cort: f64,
}

impl State {
    fn add_scaled(self, k: State, h: f64) -> State {
        State {
            crh: self.crh + k.crh * h,
            acth: self.acth + k.acth * h,
            cort: self.cort + k.cort * h,
        }
    }
}

/// Nonlinear derivative of the coupled HPA system.
fn deriv(t_min: f64, s: State, acth_delayed: f64, p: &HpaParams) -> State {
    let t_hours = (t_min / 60.0).rem_euclid(24.0);
    let l_scn = scn_drive(t_hours, p);
    let s_acute = ultradian_pulse(t_min, p);

    let gr_fb = 1.0 + (s.cort.max(1e-6) / p.ki_gr).powf(p.n_h);
    let mr_fb = 1.0 + (s.cort.max(1e-6) / p.ki_mr).powf(p.m_h);

    let dcrh = (p.k_basal + l_scn + s_acute) / gr_fb - p.gamma1 * s.crh;
    let dacth = (p.k2 * s.crh) / mr_fb - p.gamma2 * s.acth;
    let a_mix = s.acth * 0.35 + acth_delayed * 0.65;
    let dcort = p.k3 * a_mix - p.gamma3 * s.cort;
    State { crh: dcrh, acth: dacth, cort: dcort }
}

/// Outcome of a 24 h (or N-hour) RK4 simulation.
#[derive(Clone, Debug)]
pub struct HpaSimulation {
    pub t_hours: Vec<f64>,
    pub crh: Vec<f64>,
    pub acth: Vec<f64>,
    pub cort: Vec<f64>,
    pub peak_cort: f64,
    pub trough_cort: f64,
    pub mean_cort: f64,
    pub midnight_ratio: f64,
    pub has_midnight_nadir: bool,
    pub pulse_count: usize,
}

/// Solve the coupled system for `hours` with classic RK4 + delayed ACTH ring buffer.
pub fn solve_hpa_rk4(p: &HpaParams, hours: f64) -> HpaSimulation {
    let dt = p.dt_min;
    let total_min = hours * 60.0;
    let steps = (total_min / dt) as usize;
    let stride = (1.0 / dt).max(1.0) as usize;
    let delay_steps = ((p.tau_adrenal_min / dt).round() as usize).max(1);

    let mut history = vec![0.55f64; delay_steps + 1];
    let mut hist_idx = 0usize;

    let mut s = State { crh: 0.9, acth: 0.55, cort: 140.0 };
    let mut t_hours = Vec::with_capacity(steps / stride + 1);
    let mut crh_o = Vec::with_capacity(steps / stride + 1);
    let mut acth_o = Vec::with_capacity(steps / stride + 1);
    let mut cort_o = Vec::with_capacity(steps / stride + 1);

    t_hours.push(0.0);
    crh_o.push(s.crh);
    acth_o.push(s.acth);
    cort_o.push(s.cort);
    history[hist_idx] = s.acth;

    for step in 0..steps {
        let t_min = step as f64 * dt;
        let hist_pos = (hist_idx + (delay_steps + 1) - delay_steps) % (delay_steps + 1);
        let a_delayed = history[hist_pos];

        let k1 = deriv(t_min, s, a_delayed, p);
        let k2 = deriv(t_min + dt * 0.5, s.add_scaled(k1, dt * 0.5), a_delayed, p);
        let k3 = deriv(t_min + dt * 0.5, s.add_scaled(k2, dt * 0.5), a_delayed, p);
        let k4 = deriv(t_min + dt, s.add_scaled(k3, dt), a_delayed, p);

        let h6 = dt / 6.0;
        s.crh = (s.crh + h6 * (k1.crh + 2.0 * k2.crh + 2.0 * k3.crh + k4.crh)).max(0.01);
        s.acth = (s.acth + h6 * (k1.acth + 2.0 * k2.acth + 2.0 * k3.acth + k4.acth)).max(0.01);
        s.cort = (s.cort + h6 * (k1.cort + 2.0 * k2.cort + 2.0 * k3.cort + k4.cort)).max(1.0);

        hist_idx = (hist_idx + 1) % (delay_steps + 1);
        history[hist_idx] = s.acth;

        if (step + 1) % stride == 0 {
            t_hours.push((step + 1) as f64 * dt / 60.0);
            crh_o.push(s.crh);
            acth_o.push(s.acth);
            cort_o.push(s.cort);
        }
    }

    let peak = cort_o.iter().cloned().fold(f64::MIN, f64::max);
    let trough = cort_o.iter().cloned().fold(f64::MAX, f64::min);
    let mean = cort_o.iter().sum::<f64>() / cort_o.len().max(1) as f64;
    let midnight_idx = (0..t_hours.len())
        .min_by(|&a, &b| (t_hours[a] - 0.0).abs().partial_cmp(&(t_hours[b] - 0.0).abs()).unwrap())
        .unwrap_or(0);
    let midnight_ratio = cort_o[midnight_idx] / peak.max(1e-9);
    let has_nadir = midnight_ratio < 0.4;

    let mut pulse_count = 0usize;
    for i in 1..cort_o.len().saturating_sub(1) {
        if cort_o[i] > cort_o[i - 1] && cort_o[i] >= cort_o[i + 1] && cort_o[i] > mean {
            pulse_count += 1;
        }
    }

    HpaSimulation {
        t_hours,
        crh: crh_o,
        acth: acth_o,
        cort: cort_o,
        peak_cort: peak,
        trough_cort: trough,
        mean_cort: mean,
        midnight_ratio,
        has_midnight_nadir: has_nadir,
        pulse_count,
    }
}

/// Pruessner CAR trapezoidal AUC_G / AUC_I (nmol/L·min).
pub fn car_auc(points: &[(f64, f64)]) -> (f64, f64) {
    let mut pts = points.to_vec();
    pts.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
    if pts.len() < 2 {
        return (0.0, 0.0);
    }
    let mut auc_g = 0.0;
    let mut total_dt = 0.0;
    for w in pts.windows(2) {
        let dt = w[1].0 - w[0].0;
        auc_g += (w[0].1 + w[1].1) * 0.5 * dt;
        total_dt += dt;
    }
    let auc_i = auc_g - pts[0].1 * total_dt;
    (auc_g, auc_i)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rk4_produces_physiological_cortisol() {
        let p = HpaParams::default();
        let sim = solve_hpa_rk4(&p, 24.0);
        assert!(sim.peak_cort > 100.0 && sim.peak_cort < 700.0, "peak={}", sim.peak_cort);
        assert!(sim.trough_cort < sim.peak_cort);
        assert!(sim.cort.len() > 1000);
    }

    #[test]
    fn car_auc_matches_trapezoid() {
        let pts = [(0.0, 12.0), (30.0, 21.0), (45.0, 19.0), (60.0, 16.0)];
        let (g, i) = car_auc(&pts);
        // (12+21)/2·30 + (21+19)/2·15 + (19+16)/2·15 = 495+300+262.5 = 1057.5
        assert!((g - 1057.5).abs() < 1e-6);
        // AUCi = 1057.5 − 12·60 = 337.5
        assert!((i - 337.5).abs() < 1e-6);
    }
}
