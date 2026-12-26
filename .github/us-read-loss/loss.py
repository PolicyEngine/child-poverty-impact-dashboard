"""Test-only (never merged): the two stored self-employment columns in October's and December's state slices, 2024.
    python loss.py ST october.h5 december.h5 OUT.json
Raw stored values, no engine, everybody (filers or not). a = main column, b = specified service (sstb) column."""
import json, sys
import numpy as np, pandas as pd
st, octo, dece, out = sys.argv[1:5]
A, S = "self_employment_income_before_lsr", "sstb_self_employment_income_before_lsr"
R = {"state": st, "rows": []}
for name, f in (("october", octo), ("december", dece)):
    with pd.HDFStore(f, "r") as s:
        p, h = s["person"], s["household"].set_index("household_id")
    cols = [c for c in p if "self_employment" in c or "sstb" in c or "business" in c or "qualified" in c]
    a, b = p[A].fillna(0).astype(float).to_numpy(), p[S].fillna(0).astype(float).to_numpy()
    hh = p.person_household_id; w = hh.map(h.household_weight.astype(float)).to_numpy()
    src = hh.map(h.household_spine.map(lambda v: v.decode() if isinstance(v, bytes) else str(v)) + "/" + h.household_support_clone_index.astype(str)).to_numpy()
    kid = (p.age < 18).to_numpy()
    both = (a != 0) & (b != 0); same = both & (np.abs(a - b) <= 1 + 0.001 * np.abs(a)); tie = both & ~same
    near = {str(q): float(w[tie & (np.abs(b / np.where(a == 0, 1, a) - q) < 0.002)].sum()) for q in (0.5, 0.9, 1.1, 2.0)}
    dup_home = set(hh[same]); in_dup = hh.isin(dup_home).to_numpy()
    totals = {c: float((p[c].astype(float).fillna(0).to_numpy() * w).sum()) if pd.api.types.is_numeric_dtype(p[c]) or p[c].dtype == bool else str(p[c].dtype) for c in cols}
    for k in sorted(set(src)):
        m = src == k; f_ = lambda x: float(x.sum())
        R["rows"].append({"file": name, "src": k, "people": f_(w[m]), "kids": f_(w[m & kid]), "a_gain": f_((a * w)[m & (a > 0)]), "a_loss": f_((a * w)[m & (a < 0)]), "a_people": f_(w[m & (a != 0)]),
                          "b_gain": f_((b * w)[m & (b > 0)]), "b_loss": f_((b * w)[m & (b < 0)]), "b_people": f_(w[m & (b != 0)]), "both_people": f_(w[m & both]), "same_people": f_(w[m & same]),
                          "same_amount": f_((b * w)[m & same]), "both_records": int((m & both).sum()), "same_records": int((m & same).sum()), "kids_in_same_homes": f_(w[m & kid & in_dup])})
    R[name] = {"columns": totals, "ratio_near": near}
json.dump(R, open(out, "w"), indent=1)
print(st, "done", flush=True)
