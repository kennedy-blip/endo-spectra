// Package go_endo implements the ENDO-SPECTRA Go 1.22 serverless solvers:
// Dietrich SPINA-GT / SPINA-GD / TSHI thyroid homeostasis parameters and the
// Vermeulen mass-action free-testosterone quadratic.
package go_endo

import (
	"math"
)

// SPINA constants (Dietrich et al., Eur Thyroid J 2016).
const (
	AlphaT   = 0.1
	BetaT    = 1.1e-6
	DT       = 2.75
	K41      = 2.0e10
	K42      = 2.0e8
	TBGNmol  = 300.0
	TBPAUmol = 4.5
	Alpha31  = 0.026
	Beta31   = 8.0e-6
	KM1      = 500.0
	K30      = 2.0e9
)

// FT4NGdLToPmolL converts Free T4 ng/dL → pmol/L.
const FT4NGdLToPmolL = 12.87

// FT3PGmLToPmolL converts Free T3 pg/mL → pmol/L.
const FT3PGmLToPmolL = 1.536

// ThyroidPanel holds raw inputs (TSH mIU/L, FT4 ng/dL, FT3 pg/mL).
type ThyroidPanel struct {
	TSH   float64 `json:"tsh"`
	FT4   float64 `json:"ft4"`
	FT3   float64 `json:"ft3"`
	RT3   float64 `json:"rt3"`
	TBG   float64 `json:"tbg"`
	TBPA  float64 `json:"tbpa"`
	TPOAb float64 `json:"tpoAb"`
	TgAb  float64 `json:"tgAb"`
}

// ThyroidResult carries SPINA-GT/GD, TSHI and derived indices.
type ThyroidResult struct {
	SPINAGT    float64 `json:"spinaGT"`    // pmol/s
	SPINAGD    float64 `json:"spinaGD"`    // nmol/s
	TSHI       float64 `json:"tshi"`
	TTSI       float64 `json:"ttsi"`
	FT4Pmol    float64 `json:"ft4Pmol"`
	FT3Pmol    float64 `json:"ft3Pmol"`
	Phenotype  string  `json:"phenotype"`
	GTStatus   string  `json:"gtStatus"`
	GDStatus   string  `json:"gdStatus"`
}

// SpinaGT computes thyrotropic secretory capacity ĜT (pmol/s).
func SpinaGT(tsh, ft4Pmol, tbg, tbpa float64) float64 {
	if tsh <= 0 {
		tsh = 1e-6
	}
	if tbg == 0 {
		tbg = TBGNmol
	}
	if tbpa == 0 {
		tbpa = TBPAUmol
	}
	binding := 1.0 + K41*(tbg*1e-9) + K42*(tbpa*1e-6)
	return BetaT * (DT + tsh) * binding * ft4Pmol / (AlphaT * tsh)
}

// SpinaGD computes peripheral deiodinase sum activity ĜD (nmol/s).
func SpinaGD(ft4Pmol, ft3Pmol, tbg float64) float64 {
	if ft4Pmol <= 0 {
		ft4Pmol = 1e-6
	}
	if tbg == 0 {
		tbg = TBGNmol
	}
	binding := 1.0 + K30*(tbg*1e-9)
	return Beta31 * (KM1 + ft4Pmol) * binding * ft3Pmol / (Alpha31 * ft4Pmol)
}

// TSHI computes Jostel's TSH Index: ln(TSH) + 0.1345·FT4pmol.
func TSHI(tsh, ft4Pmol float64) float64 {
	if tsh <= 0 {
		tsh = 1e-6
	}
	return math.Log(tsh) + 0.1345*ft4Pmol
}

// TTSI computes the TSH resistance index with lab-midpoint reference scaling.
func TTSI(tsh, ft4Pmol float64) float64 {
	if ft4Pmol <= 0 {
		return 0
	}
	const ft4Ref, tshRef = 18.8, 2.5
	return 100 * (tsh / ft4Pmol) * (ft4Ref / tshRef)
}

func classify(v, lo, hi float64) string {
	switch {
	case v < lo:
		return "LOW"
	case v > hi:
		return "HIGH"
	default:
		return "NORMAL"
	}
}

// SolveThyroidPanel runs the full SPINA battery on a panel.
func SolveThyroidPanel(p ThyroidPanel) ThyroidResult {
	tbg := p.TBG
	if tbg == 0 {
		tbg = TBGNmol
	}
	tbpa := p.TBPA
	if tbpa == 0 {
		tbpa = TBPAUmol
	}
	ft4Pmol := p.FT4 * FT4NGdLToPmolL
	ft3Pmol := p.FT3 * FT3PGmLToPmolL

	gt := SpinaGT(p.TSH, ft4Pmol, tbg, tbpa)
	gd := SpinaGD(ft4Pmol, ft3Pmol, tbg)
	tshi := TSHI(p.TSH, ft4Pmol)
	ttsi := TTSI(p.TSH, ft4Pmol)

	res := ThyroidResult{
		SPINAGT:   gt,
		SPINAGD:   gd,
		TSHI:      tshi,
		TTSI:      ttsi,
		FT4Pmol:   ft4Pmol,
		FT3Pmol:   ft3Pmol,
		GTStatus:  classify(gt, 1.41, 8.67),
		GDStatus:  classify(gd, 20, 40),
		Phenotype: "Euthyroid Homeostasis",
	}

	switch {
	case p.TSH < 0.1 && (ft4Pmol > 22 || ft3Pmol > 6.5):
		res.Phenotype = "Graves' / Thyrotoxicosis"
	case p.TSH > 4.5 && ft4Pmol < 12 && (p.TPOAb > 35 || p.TgAb > 40):
		res.Phenotype = "Hashimoto's Primary Hypothyroidism"
	case p.TSH > 4.5 && ft4Pmol >= 12:
		res.Phenotype = "Subclinical Hypothyroidism"
	case p.TSH <= 0.4 && ft4Pmol < 12 && p.TPOAb < 35:
		res.Phenotype = "Central / Pituitary Hypothyroidism"
	case gd < 20 && p.RT3 > 25:
		res.Phenotype = "Euthyroid Sick / Impaired DIO Conversion"
	case gt < 1.41:
		res.Phenotype = "Low Secretory Capacity (SPINA-GT)"
	}
	return res
}

// ── Vermeulen mass-action free testosterone ────────────────────────────────

// VermeulenFreeT solves the quadratic for free testosterone (nmol/L) from
// total T (nmol/L), SHBG (nmol/L) and albumin (g/dL). K_SHBG=1e9, K_Alb=3.6e4.
func VermeulenFreeT(totalTNmol, shbgNmole, albuminGdl float64) float64 {
	const (
		kS     = 1.0e9
		kA     = 3.6e4
		mwAlb  = 66430.0
	)
	cT := totalTNmol * 1e-9
	cS := shbgNmole * 1e-9
	cA := albuminGdl * 10.0 / mwAlb
	// Mass-action: kS(1+kA·A)x² + [(1+kA·A)+kS·S−kS·T]x − T = 0
	kapA := 1.0 + kA*cA
	a := kS * kapA
	b := kapA + kS*cS - kS*cT
	c := -cT
	disc := math.Max(0, b*b-4*a*c)
	// Stable positive root: x = 2T / (b + √disc)
	x := (2 * cT) / (b + math.Sqrt(disc))
	return x * 1e9
}

// FAI = Total T / SHBG × 100.
func FAI(totalTNmol, shbgNmole float64) float64 {
	if shbgNmole <= 0 {
		return 0
	}
	return totalTNmol / shbgNmole * 100
}

// HOMAIR = insulin(µIU/mL) × glucose(mg/dL) / 405.
func HOMAIR(insulin, glucoseMgdl float64) float64 {
	return insulin * glucoseMgdl / 405
}

// QUICKI = 1 / (log10(insulin) + log10(glucose)).
func QUICKI(insulin, glucoseMgdl float64) float64 {
	if insulin <= 0 || glucoseMgdl <= 0 {
		return 0
	}
	return 1 / (math.Log10(insulin) + math.Log10(glucoseMgdl))
}
