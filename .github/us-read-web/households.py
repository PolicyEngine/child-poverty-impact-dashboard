"""Test-only. Run the household income chart's code in every state; no data file is used."""
import json, os, sys, traceback
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common
e = common.endpoint(); out = {}
for st in e.STATES if hasattr(e, "STATES") else "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split():
    for shape, incomes in (("point", [20000]), ("chart", [0, 20000, 40000, 60000, 80000])):
        p = {"reform": None, "dependent_exemption_reform": None, "year": 2026, "state": st, "married": False, "head_age": 30, "spouse_age": None, "dependent_ages": [2, 7], "income_range": incomes}
        try:
            r = e.compute_household_sweep(p); out[f"{st} {shape}"] = [r["baseline_data_points"][i] for i in range(len(incomes))]; ok = "ok"
        except Exception as exc:
            out[f"{st} {shape}"] = f"{type(exc).__name__}: {exc}"; ok = "FAILED " + out[f"{st} {shape}"]
        print(st, shape, ok, flush=True)
    a, b = out[f"{st} point"], out[f"{st} chart"]
    if isinstance(a, list) and isinstance(b, list):
        d = {k: (a[0][k], b[1][k]) for k in a[0] if isinstance(a[0][k], float) and abs(a[0][k] - b[1][k]) > 0.5}
        if d: print(st, "POINT AND CHART DIFFER at $20,000:", d, flush=True); out[f"{st} differ"] = d
json.dump(out, open("out_households.json", "w"), indent=1)
bad = [k for k, v in out.items() if isinstance(v, str)] + [k for k in out if k.endswith("differ")]
print("BAD:", bad or "none")
