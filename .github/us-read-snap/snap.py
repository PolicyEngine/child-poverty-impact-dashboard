"""Test-only (never merged): child poverty on one state slice, with and without SNAP's 2025 limit on the
automatic heating and cooling allowance.   python snap.py FILE ST SLICE.h5 OUT.json [with2024]"""
import gc, json, sys
import numpy as np, pandas as pd
from policyengine_core.reforms import Reform
from policyengine_us import Microsimulation
from slice_baseline import endpoint_namespace
f, st, src, out = sys.argv[1:5]; P = "gov.usda.snap.income.deductions.utility.heat_and_eat_requires_elderly_disabled"
with pd.HDFStore(src, "r") as s: cols = {k.strip("/"): [c for c in s[k].columns if any(w in c.lower() for w in ("heat", "cool", "utilit", "electric", "gas_exp", "phone"))] for k in s.keys() if hasattr(s[k], "columns")}
load = endpoint_namespace()["_load_slice"](src); R = {"file": f, "state": st, "utility_columns": cols, "rows": []}
for year in (2026, 2024) if "with2024" in sys.argv else (2026,):
    for limit in (True, False):
        ref = None if limit else Reform.from_dict({P: {f"{year}-01-01.{year}-12-31": False}}, country_id="us")
        sim = Microsimulation(dataset=load()) if ref is None else Microsimulation(dataset=load(), reform=ref)
        a = np.asarray(sim.calculate("age", period=year)); w = np.asarray(sim.calculate("person_weight", period=year)).astype(float)
        pov = np.asarray(sim.calculate("in_poverty", period=year, map_to="person")).astype(bool); k = a < 18
        snap = np.asarray(sim.calculate("snap", period=year, map_to="household")); hw = np.asarray(sim.calculate("household_weight", period=year)).astype(float)
        R["rows"].append({"year": year, "limit": limit, "children": float(w[k].sum()), "poor_children": float((w * pov)[k].sum()), "people": float(w.sum()), "poor_people": float((w * pov).sum()), "child_rate": float((w * pov)[k].sum() / w[k].sum() * 100), "snap": float((snap * hw).sum()), "snap_homes": float(hw[snap > 0].sum())})
        print(st, f, year, "limit" if limit else "no limit", "done", flush=True); del sim; gc.collect()
json.dump(R, open(out, "w"), indent=1)
