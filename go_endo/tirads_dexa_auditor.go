// tirads_dexa_auditor.go — ACR TI-RADS classifier, Payne calcium/PTH quadrant,
// DEXA T/Z-score osteoporosis classifier and endocrine CPT quote auditor.
package go_endo

import "math"

// ── ACR TI-RADS ────────────────────────────────────────────────────────────

// TiradsFeatures holds the 5 scoring categories.
type TiradsFeatures struct {
	Composition  string `json:"composition"`  // cystic | mixed | solid
	Echogenicity string `json:"echogenicity"` // anechoic | hyper | hypo | veryhypo
	Shape        string `json:"shape"`        // wider | taller
	Margin       string `json:"margin"`       // smooth | lobulated | extension
	Foci         string `json:"foci"`         // none | macro | rim | punctate
	SizeMm       float64 `json:"sizeMm"`
}

func compositionPoints(id string) float64 {
	switch id {
	case "mixed":
		return 1
	case "solid":
		return 2
	default:
		return 0
	}
}

func echogenicityPoints(id string) float64 {
	switch id {
	case "hyper":
		return 1
	case "hypo":
		return 2
	case "veryhypo":
		return 3
	default:
		return 0
	}
}

func shapePoints(id string) float64 {
	if id == "taller" {
		return 3
	}
	return 0
}

func marginPoints(id string) float64 {
	switch id {
	case "lobulated":
		return 2
	case "extension":
		return 3
	default:
		return 0
	}
}

func fociPoints(id string) float64 {
	switch id {
	case "macro":
		return 1
	case "rim":
		return 2
	case "punctate":
		return 3
	default:
		return 0
	}
}

// TiradsResult classifies TR1–TR5 with FNA gatekeeping.
type TiradsResult struct {
	Points             float64 `json:"points"`
	Level              string  `json:"level"`
	Label              string  `json:"label"`
	FNARecommended     bool    `json:"fnaRecommended"`
	FollowupRecommended bool   `json:"followupRecommended"`
	Decision           string  `json:"decision"`
	ROMPct             float64 `json:"romPct"`
}

// ScoreTirads sums the ACR TI-RADS points and applies size thresholds.
func ScoreTirads(f TiradsFeatures) TiradsResult {
	pts := compositionPoints(f.Composition) +
		echogenicityPoints(f.Echogenicity) +
		shapePoints(f.Shape) +
		marginPoints(f.Margin) +
		fociPoints(f.Foci)

	res := TiradsResult{Points: pts}
	var fnaTh, fuTh float64
	switch {
	case pts == 0:
		res.Level, res.Label, res.ROMPct = "TR1", "Benign", 0.3
	case pts <= 2:
		res.Level, res.Label, res.ROMPct = "TR2", "Not Suspicious", 0.5
	case pts == 3:
		res.Level, res.Label, res.ROMPct = "TR3", "Mildly Suspicious", 4
		fnaTh, fuTh = 25, 15
	case pts <= 6:
		res.Level, res.Label, res.ROMPct = "TR4", "Moderately Suspicious", 9
		fnaTh, fuTh = 15, 10
	default:
		res.Level, res.Label, res.ROMPct = "TR5", "Highly Suspicious", 35
		fnaTh, fuTh = 10, 5
	}

	if fnaTh == 0 {
		res.Decision = "No FNA — benign/not suspicious appearance."
	} else if f.SizeMm >= fnaTh {
		res.FNARecommended = true
		res.Decision = "FNA RECOMMENDED at current size."
	} else if f.SizeMm >= fuTh {
		res.FollowupRecommended = true
		res.Decision = "Ultrasound follow-up — no biopsy yet."
	} else {
		res.Decision = "Below follow-up threshold — no action needed."
	}
	return res
}

// ── Payne corrected calcium + PTH quadrant ─────────────────────────────────

// PayneCa = Ca_measured + 0.8 × (4.0 − Albumin).
func PayneCa(calciumMgdl, albuminGdl float64) float64 {
	return calciumMgdl + 0.8*(4.0-albuminGdl)
}

// ParathyroidQuadrant maps (Ca_corr, PTH) onto the 4-quadrant diagnostic plot.
func ParathyroidQuadrant(calciumMgdl, albuminGdl, pthPgml, vitaminDNgml float64) (string, string) {
	ca := PayneCa(calciumMgdl, albuminGdl)
	hyper := ca >= 10.5
	pthHigh := pthPgml > 65
	switch {
	case hyper && pthHigh:
		return "Q1", "Primary Hyperparathyroidism"
	case hyper && !pthHigh:
		return "Q2", "PTH-Independent Hypercalcemia"
	case !hyper && pthHigh:
		if vitaminDNgml < 30 {
			return "Q3", "Secondary Hyperparathyroidism / 25(OH)D Deficiency"
		}
		return "Q3", "Secondary Hyperparathyroidism (CKD/other)"
	default:
		return "Q4", "Hypoparathyroidism"
	}
}

// ── DEXA classification ────────────────────────────────────────────────────

// ClassifyDexa returns category (Normal/Osteopenia/Osteoporosis) from worst T-score.
func ClassifyDexa(tFN, tLS float64) (string, float64) {
	worst := math.Min(tFN, tLS)
	switch {
	case worst >= -1.0:
		return "Normal", worst
	case worst > -2.5:
		return "Osteopenia", worst
	default:
		return "Osteoporosis", worst
	}
}

// FractureRisk returns simplified 10-year major osteoporotic & hip probabilities (%).
func FractureRisk(age float64, female bool, tFN float64, previousFracture, parentHip, smoking, alcohol, steroid bool, bmi float64) (float64, float64) {
	logit := -3.5
	logit += (age - 65) * 0.045
	if female {
		logit += 0.35
	}
	if tFN <= -1 {
		logit += (-1 - tFN) * 0.72
	}
	if previousFracture {
		logit += 0.85
	}
	if parentHip {
		logit += 0.4
	}
	if smoking {
		logit += 0.25
	}
	if alcohol {
		logit += 0.3
	}
	if steroid {
		logit += 0.6
	}
	if bmi < 20 {
		logit += 0.35
	} else if bmi > 25 {
		logit -= 0.1
	}
	mof := 100 / (1 + math.Exp(-logit))
	hip := 100 / (1 + math.Exp(-(logit - 1.65)))
	return mof, hip
}

// ── Endocrine quote auditor ────────────────────────────────────────────────

// QuoteItem is a billable endocrine line item reference.
type QuoteItem struct {
	ID             string  `json:"id"`
	Label          string  `json:"label"`
	CPT            string  `json:"cpt"`
	FairCash       float64 `json:"fairCash"`
	CashLow        float64 `json:"cashLow"`
	CashHigh       float64 `json:"cashHigh"`
	HospitalBilled float64 `json:"hospitalBilled"`
}

// QuoteCatalog — 6 high-cost endocrine items.
var QuoteCatalog = []QuoteItem{
	{ID: "fna_molecular", Label: "US-Guided Thyroid FNA + Afirma/ThyroSeq", CPT: "60100 + 81546", FairCash: 850, CashLow: 650, CashHigh: 1400, HospitalBilled: 4800},
	{ID: "thyroid_panel", Label: "Comprehensive Thyroid/Pituitary/Sex-Hormone Panel", CPT: "84443/83525/84403", FairCash: 95, CashLow: 60, CashHigh: 220, HospitalBilled: 780},
	{ID: "dexa_tbs", Label: "Axial DEXA + Trabecular Bone Score", CPT: "77080 + 77089", FairCash: 250, CashLow: 150, CashHigh: 400, HospitalBilled: 1450},
	{ID: "acth_stim", Label: "Cosyntropin 250 µg ACTH Stimulation Test", CPT: "82533 ×3", FairCash: 320, CashLow: 220, CashHigh: 550, HospitalBilled: 1850},
	{ID: "glp1", Label: "Monthly GLP-1/GIP Agonist Cash vs Coupon", CPT: "NDC", FairCash: 99, CashLow: 49, CashHigh: 499, HospitalBilled: 1349},
	{ID: "hrt_bundle", Label: "Bioidentical HRT/TRT Clinic Bundle vs Generic", CPT: "membership", FairCash: 60, CashLow: 30, CashHigh: 120, HospitalBilled: 450},
}

// QuoteAudit is the per-line verdict.
type QuoteAudit struct {
	ID               string  `json:"id"`
	Label            string  `json:"label"`
	Quoted           float64 `json:"quoted"`
	Fair             float64 `json:"fair"`
	MarkupVsFairPct  float64 `json:"markupVsFairPct"`
	Savings          float64 `json:"savings"`
	Severity         string  `json:"severity"` // ok | warn | critical
	Verdict          string  `json:"verdict"`
}

// AuditQuoteLine compares a quoted amount to fair cash and hospital reference.
func AuditQuoteLine(itemID string, quoted, qty float64) QuoteAudit {
	var item *QuoteItem
	for i := range QuoteCatalog {
		if QuoteCatalog[i].ID == itemID {
			item = &QuoteCatalog[i]
			break
		}
	}
	if item == nil {
		item = &QuoteCatalog[1]
	}
	fair := item.FairCash * qty
	q := quoted * qty
	a := QuoteAudit{ID: item.ID, Label: item.Label, Quoted: q, Fair: fair}
	if fair > 0 {
		a.MarkupVsFairPct = (q - fair) / fair * 100
	}
	a.Savings = math.Max(0, q-fair)
	switch {
	case q > item.CashHigh*qty:
		a.Severity = "critical"
		a.Verdict = "OVERCHARGED — above market cash range; negotiate or shop freestanding/CLIA lab"
	case q > fair*1.6:
		a.Severity = "warn"
		a.Verdict = "MARKED UP — 60%+ above fair cash price; request itemized superbill"
	default:
		a.Severity = "ok"
		a.Verdict = "FAIR — within cash-pay market range"
	}
	return a
}

// AuditBill audits a full itemized bill: map[itemID]quotedAmount with qty=1 each.
func AuditBill(lines map[string]float64) (float64, float64, []QuoteAudit) {
	var totalQuoted, totalFair float64
	audits := make([]QuoteAudit, 0, len(lines))
	for id, quoted := range lines {
		a := AuditQuoteLine(id, quoted, 1)
		totalQuoted += a.Quoted
		totalFair += a.Fair
		audits = append(audits, a)
	}
	return totalQuoted, totalFair, audits
}
