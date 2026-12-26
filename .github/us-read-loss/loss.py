"""Test-only (never merged): business losses and gains in October's and December's state slices, as stored for 2024.
    python loss.py ST october.h5 december.h5 OUT.json
A unit is a tax unit whose stored self-employment income (both columns) adds up to below or above zero. No engine: all units, filers or not."""
import json, sys
import pandas as pd
st, octo, dece, out = sys.argv[1:5]
COLS = ["self_employment_income_before_lsr", "sstb_self_employment_income_before_lsr"]
R = {"state": st, "rows": []}
for name, f in (("october", octo), ("december", dece)):
    with pd.HDFStore(f, "r") as s:
        p, h = s["person"], s["household"].set_index("household_id")
    have = [c for c in COLS if c in p]
    assert COLS[0] in have, name
    x = p[have].fillna(0).astype(float).sum(axis=1)
    hh = p.person_household_id
    u = pd.DataFrame({"tu": p.person_tax_unit_id, "x": x, "w": hh.map(h.household_weight.astype(float)), "kids": (p.age < 18).astype(int),
                      "src": hh.map(h.household_spine.map(lambda v: v.decode() if isinstance(v, bytes) else str(v)))})
    g = u.groupby("tu").agg(x=("x", "sum"), w=("w", "first"), kids=("kids", "sum"), src=("src", "first"))
    assert g.w.notna().all()
    for src, q in g.groupby("src"):
        lo, hi = q[q.x < 0], q[q.x > 0]
        R["rows"].append({"file": name, "src": src, "columns": len(have), "loss_units": float(lo.w.sum()), "loss": float((lo.x * lo.w).sum()),
                          "loss_kids": float((lo.kids * lo.w).sum()), "loss_records": int(len(lo)), "gain_units": float(hi.w.sum()),
                          "gain": float((hi.x * hi.w).sum()), "units": float(q.w.sum()), "kids": float((q.kids * q.w).sum())})
json.dump(R, open(out, "w"), indent=1)
print(st, "done", flush=True)
