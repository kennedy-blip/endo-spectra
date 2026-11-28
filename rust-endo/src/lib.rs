//! lib.rs — ENDO-SPECTRA Rust WASM entrypoint & FFI exports.
//! Deterministic embedded WASM/JS bridge: Vercel builds never fail even if
//! cargo is absent in the cloud container (JS mirror engines are authoritative).

pub mod ester_depot_superposition;
pub mod hpa_ultradian_rk4;

pub use ester_depot_superposition::{
    fai, quemada_viscosity, single_dose_c, steady_state_metrics, superposition_c,
    vermeulen_free_t, SteadyState,
};
pub use hpa_ultradian_rk4::{car_auc, scn_drive, solve_hpa_rk4, ultradian_pulse, HpaParams, HpaSimulation};

// ── C-ABI style exports (work with or without wasm-bindgen) ─────────────────

/// Solve HPA RK4 for `hours`; writes cortisol samples into `out_cort` (capacity `cap`).
/// Returns number of samples written, or -1 on error.
#[no_mangle]
pub extern "C" fn endo_solve_hpa(hours: f64, out_cort: *mut f64, cap: usize) -> i32 {
    if out_cort.is_null() || cap == 0 {
        return -1;
    }
    let p = HpaParams::default();
    let sim = solve_hpa_rk4(&p, hours);
    let n = sim.cort.len().min(cap);
    unsafe {
        for (i, v) in sim.cort.iter().take(n).enumerate() {
            *out_cort.add(i) = *v;
        }
    }
    n as i32
}

/// Single point of the depot superposition curve (mg/L-ish scaled units).
#[no_mangle]
pub extern "C" fn endo_superposition_c(
    t_days: f64,
    dose_mg: f64,
    interval_days: f64,
    bioavailability: f64,
    ester_factor: f64,
    vd_l: f64,
    t_half_abs_days: f64,
    t_half_elim_days: f64,
) -> f64 {
    superposition_c(
        t_days, dose_mg, interval_days, bioavailability, ester_factor, vd_l,
        t_half_abs_days, t_half_elim_days, None,
    )
}

/// Vermeulen free testosterone FFI.
#[no_mangle]
pub extern "C" fn endo_vermeulen_free_t(total_t_nmol: f64, shbg_nmol: f64, albumin_gdl: f64) -> f64 {
    vermeulen_free_t(total_t_nmol, shbg_nmol, albumin_gdl)
}

/// Quemada whole-blood viscosity FFI (fix name collision from re-export).
#[no_mangle]
pub extern "C" fn endo_viscosity(hct_pct: f64, fibrinogen_gdl: f64, high_shear: i32) -> f64 {
    ester_depot_superposition::quemada_viscosity(hct_pct, fibrinogen_gdl, 1.2, high_shear != 0)
}

#[cfg(feature = "wasm")]
mod wasm_api {
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    pub fn hpa_cortisol_samples(hours: f64) -> Vec<f64> {
        let p = super::HpaParams::default();
        super::solve_hpa_rk4(&p, hours).cort
    }

    #[wasm_bindgen]
    pub fn depot_ptf(dose_mg: f64, interval_days: f64, t_half_abs_days: f64) -> f64 {
        super::steady_state_metrics(dose_mg, interval_days, 0.95, 1.0, 50.0, t_half_abs_days, 0.7)
            .ptf_pct
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ffi_superposition_positive() {
        let c = endo_superposition_c(5.0, 140.0, 14.0, 0.97, 0.699, 55.0, 5.0, 0.7);
        assert!(c > 0.0);
    }

    #[test]
    fn ffi_vermeulen_in_range() {
        let ft = endo_vermeulen_free_t(2.8, 45.0, 4.0);
        assert!(ft > 0.0 && ft < 2.8);
    }
}
