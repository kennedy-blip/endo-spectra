// api/endo_biochem.go — Vercel Go 1.22 Serverless Function.
// Endocrinology biochemistry API: SPINA thyroid solves, Vermeulen free-T,
// ACR TI-RADS scoring, Payne calcium/PTH, DEXA classification, quote audits.
//
// Vercel's Go builder requires `package handler` when a go.mod is present in
// the function directory; it generates the lambda main that calls Handler.
// Dispatch: GET/POST /api/endo_biochem with ?op=spina|vermeulen|tirads|payne|dexa|quote.
package handler

import (
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/kennedy-blip/endo-spectra/go_endo"
)

type apiRequest struct {
	Op      string                     `json:"op"`
	Panel   go_endo.ThyroidPanel       `json:"panel"`
	Tirads  go_endo.TiradsFeatures     `json:"tirads"`
	Ca      float64                    `json:"calcium"`
	Alb     float64                    `json:"albumin"`
	PTH     float64                    `json:"pth"`
	VitD    float64                    `json:"vitaminD"`
	TFN     float64                    `json:"tScoreFn"`
	TLS     float64                    `json:"tScoreLs"`
	Age     float64                    `json:"age"`
	Female  bool                       `json:"female"`
	BMI     float64                    `json:"bmi"`
	PrevFx  bool                       `json:"prevFracture"`
	ParentHip bool                     `json:"parentHip"`
	Smoke   bool                       `json:"smoking"`
	Alcohol bool                       `json:"alcohol"`
	Steroid bool                       `json:"steroid"`
	TotalT  float64                    `json:"totalT"`
	SHBG    float64                    `json:"shbg"`
	AlbGdl  float64                    `json:"albuminGdl"`
	Insulin float64                    `json:"insulin"`
	Glucose float64                    `json:"glucose"`
	Lines   map[string]float64         `json:"lines"`
	Quoted  float64                    `json:"quoted"`
	ItemID  string                     `json:"itemId"`
	Qty     float64                    `json:"qty"`
}

type apiResponse struct {
	OK     bool        `json:"ok"`
	Op     string      `json:"op"`
	Result interface{} `json:"result"`
	Error  string      `json:"error,omitempty"`
}

func writeJSON(w http.ResponseWriter, status int, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// Handler is the Vercel Go entrypoint for /api/endo_biochem.
func Handler(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodOptions {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.WriteHeader(http.StatusNoContent)
		return
	}
	w.Header().Set("Access-Control-Allow-Origin", "*")

	op := r.URL.Query().Get("op")
	if r.Method == http.MethodGet && op == "" {
		writeJSON(w, http.StatusOK, apiResponse{OK: true, Op: "ping", Result: map[string]interface{}{
			"service":  "endo-biochem",
			"version":  "30.0.0-polyglot",
			"solvers":  []string{"spina_gt", "spina_gd", "tshi", "vermeulen", "tirads", "payne", "dexa", "quote"},
		}})
		return
	}

	var req apiRequest
	if r.Method == http.MethodPost {
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, apiResponse{OK: false, Op: op, Error: "invalid JSON body"})
			return
		}
		if op == "" {
			op = req.Op
		}
	} else {
		req.Op = op
		// GET query params
		if v := r.URL.Query().Get("tsh"); v != "" {
			req.Panel.TSH, _ = strconv.ParseFloat(v, 64)
			req.Panel.FT4, _ = strconv.ParseFloat(r.URL.Query().Get("ft4"), 64)
			req.Panel.FT3, _ = strconv.ParseFloat(r.URL.Query().Get("ft3"), 64)
		}
		if v := r.URL.Query().Get("sizeMm"); v != "" {
			req.Tirads.SizeMm, _ = strconv.ParseFloat(v, 64)
			req.Tirads.Composition = r.URL.Query().Get("composition")
			req.Tirads.Echogenicity = r.URL.Query().Get("echogenicity")
			req.Tirads.Shape = r.URL.Query().Get("shape")
			req.Tirads.Margin = r.URL.Query().Get("margin")
			req.Tirads.Foci = r.URL.Query().Get("foci")
		}
	}

	var result interface{}
	switch op {
	case "spina":
		result = go_endo.SolveThyroidPanel(req.Panel)
	case "vermeulen":
		ft := go_endo.VermeulenFreeT(req.TotalT, req.SHBG, req.AlbGdl)
		result = map[string]float64{
			"freeT": ft,
			"fai":   go_endo.FAI(req.TotalT, req.SHBG),
			"homaIr": go_endo.HOMAIR(req.Insulin, req.Glucose),
			"quicki": go_endo.QUICKI(req.Insulin, req.Glucose),
		}
	case "tirads":
		result = go_endo.ScoreTirads(req.Tirads)
	case "payne":
		quad, dx := go_endo.ParathyroidQuadrant(req.Ca, req.Alb, req.PTH, req.VitD)
		result = map[string]interface{}{
			"correctedCa": go_endo.PayneCa(req.Ca, req.Alb),
			"quadrant":    quad,
			"diagnosis":   dx,
		}
	case "dexa":
		cat, worst := go_endo.ClassifyDexa(req.TFN, req.TLS)
		mof, hip := go_endo.FractureRisk(req.Age, req.Female, req.TFN, req.PrevFx, req.ParentHip, req.Smoke, req.Alcohol, req.Steroid, req.BMI)
		result = map[string]interface{}{
			"category":   cat,
			"worstT":     worst,
			"mof10yPct":  mof,
			"hip10yPct":  hip,
		}
	case "quote":
		if req.ItemID != "" {
			qty := req.Qty
			if qty == 0 {
				qty = 1
			}
			result = go_endo.AuditQuoteLine(req.ItemID, req.Quoted, qty)
		} else if len(req.Lines) > 0 {
			tq, tf, audits := go_endo.AuditBill(req.Lines)
			result = map[string]interface{}{
				"totalQuoted":  tq,
				"totalFair":    tf,
				"savings":      tq - tf,
				"markupPct":    (tq - tf) / tf * 100,
				"lines":        audits,
			}
		} else {
			result = go_endo.QuoteCatalog
		}
	default:
		writeJSON(w, http.StatusOK, apiResponse{OK: true, Op: "ping", Result: map[string]string{
			"service": "endo-biochem", "version": "30.0.0-polyglot",
		}})
		return
	}

	writeJSON(w, http.StatusOK, apiResponse{OK: true, Op: op, Result: result})
}

// Local smoke test: `go test ./...` or `go vet ./...` from api/.
// On Vercel the platform-generated main__vc__go__.go invokes Handler.
