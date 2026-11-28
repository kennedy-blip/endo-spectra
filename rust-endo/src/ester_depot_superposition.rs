//! ester_depot_superposition.rs
//! Multi-ester HRT/TRT/GLP-1 flip-flop depot superposition pharmacokinetics,
//! steady-state peak/trough/PTF analytics, Quemada whole-blood viscosity
//! erythrocytosis shield, and Vermeulen mass-action free-testosterone solver.

/// Single-bolus one-compartment extravascular (flip-flop) curve.
/// C(t) = F·D·f·ka / (Vd·(ka−ke)) · (e^{−ke t} − e^{−ka t})
pub fn single_dose_c(
    t_days: f64,
    dose_mg: f64,
    bioavailability: f64,
    ester_factor: f64,
    vd_l: f64,
    t_half_abs_days: f64,
    t_half_elim_days: f64,
) -> f64 {
    if t_days < 0.0 {
        return 0.0;
    }
    let ke = std::f64::consts::LN_2 / t_half_elim_days;
    let ka = std::f64::consts::LN_2 / t_half_abs_days;
    let val = if (ka - ke).abs() < 1e-9 {
        // Equal-rate limit: C(t) = F·D·f/Vd · ka·t·e^(−ka·t)
        (bioavailability * dose_mg * ester_factor / vd_l) * ka * t_days * (-ka * t_days).exp()
    } else {
        let pref = bioavailability * dose_mg * ester_factor * ka / (vd_l * (ka - ke));
        pref * ((-ke * t_days).exp() - (-ka * t_days).exp())
    };
    val.max(0.0)
}

/// Multi-bolus superposition across interval τ (days), optional per-bolus titration doses.
pub fn superposition_c(
    t_days: f64,
    dose_mg: f64,
    interval_days: f64,
    bioavailability: f64,
    ester_factor: f64,
    vd_l: f64,
    t_half_abs_days: f64,
    t_half_elim_days: f64,
    doses: Option<&[f64]>,
) -> f64 {
    let m_max = (t_days / interval_days).floor() as i64;
    let mut sum = 0.0;
    for m in 0..=m_max.max(0) {
        let d = doses.and_then(|ds| ds.get(m as usize).copied()).unwrap_or(dose_mg);
        if d <= 0.0 {
            continue;
        }
        sum += single_dose_c(
            t_days - m as f64 * interval_days,
            d,
            bioavailability,
            ester_factor,
            vd_l,
            t_half_abs_days,
            t_half_elim_days,
        );
    }
    sum
}

/// Steady-state metrics over the last full dosing interval.
#[derive(Clone, Debug, Default)]
pub struct SteadyState {
    pub cmax_ss: f64,
    pub cmin_ss: f64,
    pub cavg_ss: f64,
    pub ptf_pct: f64,
    pub t90ss_days: f64,
    pub accumulation_ratio: f64,
}

pub fn steady_state_metrics(
    dose_mg: f64,
    interval_days: f64,
    bioavailability: f64,
    ester_factor: f64,
    vd_l: f64,
    t_half_abs_days: f64,
    t_half_elim_days: f64,
) -> SteadyState {
    let horizon = interval_days * 12.0;
    let step = 0.05;
    let mut cmax = f64::MIN;
    let mut cmin = f64::MAX;
    let mut area = 0.0;
    let mut prev_c = 0.0;
    let mut prev_t = 0.0;
    let mut t = horizon - interval_days;
    while t <= horizon + 1e-9 {
        let c = superposition_c(
            t, dose_mg, interval_days, bioavailability, ester_factor, vd_l,
            t_half_abs_days, t_half_elim_days, None,
        );
        if t > horizon - interval_days + 1e-9 {
            cmax = cmax.max(c);
            cmin = cmin.min(c);
            area += (prev_c + c) * 0.5 * (t - prev_t);
        }
        prev_c = c;
        prev_t = t;
        t += step;
    }
    let cavg = area / interval_days.max(1e-9);
    let ptf = if cavg > 0.0 { (cmax - cmin) / cavg * 100.0 } else { 0.0 };
    let t90 = 3.32 * t_half_abs_days;
    let accum = 1.0 / (1.0 - (-std::f64::consts::LN_2 * interval_days / t_half_abs_days).exp());
    SteadyState {
        cmax_ss: cmax,
        cmin_ss: cmin,
        cavg_ss: cavg,
        ptf_pct: ptf,
        t90ss_days: t90,
        accumulation_ratio: accum,
    }
}

/// Quemada relative viscosity → absolute whole-blood viscosity (cP).
pub fn quemada_viscosity(hct_pct: f64, fibrinogen_gdl: f64, plasma_vp_c: f64, high_shear: bool) -> f64 {
    let h = (hct_pct / 100.0).clamp(0.20, 0.75);
    let shear_adjust = if high_shear { 0.94 } else { 1.06 };
    let kq = (1.03 + 0.027 * hct_pct + 0.000283 * hct_pct * hct_pct) * shear_adjust;
    let fibrinogen_factor = 1.0 + (fibrinogen_gdl - 3.0) * 0.04;
    // Clamp denominator: Quemada single-term saturates as kQ·H/2 → 1.
    let denom = (1.0 - kq * h / 2.0).max(0.15);
    let eta_rel = denom.powi(-2);
    plasma_vp_c * eta_rel * fibrinogen_factor
}

/// Vermeulen mass-action free testosterone (nmol/L) from total T, SHBG, albumin.
/// Quadratic a·x² + b·x + c = 0 in free T (mol/L).
pub fn vermeulen_free_t(total_t_nmol: f64, shbg_nmol: f64, albumin_gdl: f64) -> f64 {
    const K_S: f64 = 1.0e9;
    const K_A: f64 = 3.6e4;
    const MW_ALB: f64 = 66430.0;
    let c_t = total_t_nmol * 1e-9;
    let c_s = shbg_nmol * 1e-9;
    let c_a = albumin_gdl * 10.0 / MW_ALB;
    // Mass-action: K_S(1+K_A·A)x² + [(1+K_A·A)+K_S·S−K_S·T]x − T = 0
    let kap_a = 1.0 + K_A * c_a;
    let a = K_S * kap_a;
    let b = kap_a + K_S * c_s - K_S * c_t;
    let c = -c_t;
    let disc = (b * b - 4.0 * a * c).max(0.0);
    // Stable positive root avoids cancellation: x = 2T / (b + √disc)
    let x = (2.0 * c_t) / (b + disc.sqrt());
    x * 1e9
}

/// Free Androgen Index = TT/SHBG × 100.
pub fn fai(total_t_nmol: f64, shbg_nmol: f64) -> f64 {
    if shbg_nmol <= 0.0 {
        return 0.0;
    }
    total_t_nmol / shbg_nmol * 100.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn superposition_accumulates() {
        let c1 = single_dose_c(5.0, 140.0, 0.97, 0.699, 55.0, 5.0, 0.7);
        let c2 = superposition_c(19.0, 140.0, 14.0, 0.97, 0.699, 55.0, 5.0, 0.7, None);
        assert!(c1 > 0.0);
        assert!(c2 > 0.0);
    }

    #[test]
    fn microdosing_reduces_ptf() {
        let weekly = 70.0;
        let q14 = steady_state_metrics(weekly * 2.0, 14.0, 0.97, 0.699, 55.0, 5.0, 0.7);
        let q35 = steady_state_metrics(weekly * 0.5, 3.5, 0.97, 0.699, 55.0, 5.0, 0.7);
        assert!(q35.ptf_pct < q14.ptf_pct, "Q3.5D PTF {} should be < Q14D PTF {}", q35.ptf_pct, q14.ptf_pct);
    }

    #[test]
    fn viscosity_rises_with_hct() {
        let v45 = quemada_viscosity(45.0, 3.0, 1.2, true);
        let v56 = quemada_viscosity(56.0, 3.0, 1.2, true);
        assert!(v56 > v45);
    }

    #[test]
    fn vermeulen_positive() {
        let ft = vermeulen_free_t(2.8, 45.0, 4.0);
        assert!(ft > 0.0 && ft < 2.8);
    }
}
