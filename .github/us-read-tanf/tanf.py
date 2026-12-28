"""Test-only (never merged): what TANF does to the dashboard's results, on one state's slice, policyengine-us 2.147.3.
    python tanf.py FILE ST SLICE.h5 OFFICIAL_DOLLARS OUT.json
Versions: stored (the file as it is); for December also all (every eligible family gets TANF) and level (eligible families
drawn, by a hash of their id, until the state pays about the official fiscal 2024 amount; all of them where that isn't enough).
Everything is simulated again, so SNAP and taxes follow. Weights stay. The $1,000 per child is added to family income, nothing else."""
import gc, hashlib, json, sys
import numpy as np, pandas as pd
from policyengine_us import Microsimulation
from policyengine_us.data import USSingleYearDataset
f, st, src, official, out = sys.argv[1:6]; official = float(official); C = "takes_up_tanf_if_eligible"
ENT = ("person", "household", "tax_unit", "spm_unit", "family", "marital_unit")
with pd.HDFStore(src, "r") as s: O = {k: s[k] for k in ENT}
for c in ("parent_1_id", "parent_2_id"):
    if c in O["person"]: O["person"][c] = O["person"][c].fillna(0).astype("int64")
su = O["spm_unit"]; had = C in su
stored = su[C].fillna(True).astype(bool).to_numpy() if had else np.ones(len(su), bool)
u = np.array([int(hashlib.sha256(f"{st}|{int(i)}".encode()).hexdigest()[:8], 16) / 2**32 for i in su.spm_unit_id])
R = {"file": f, "state": st, "official": official, "column_in_file": had, "rows": []}; payable = None
PROG = ("tanf", "snap", "ssi", "housing_assistance", "spm_unit_capped_housing_subsidy")
def run(name, take):
    X = {k: t.copy() for k, t in O.items()}; X["spm_unit"][C] = take
    sim = Microsimulation(dataset=USSingleYearDataset(time_period=2024, **X)); paid = {}
    for y in (2024, 2026):
        g = lambda n, to: np.asarray(sim.calculate(n, period=y, map_to=to))
        a = np.asarray(sim.calculate("age", period=y)); w = np.asarray(sim.calculate("person_weight", period=y)).astype(float); k = (a < 18) * w
        hw = np.asarray(sim.calculate("household_weight", period=y)).astype(float)
        poor, deep = g("in_poverty", "person").astype(bool), g("in_deep_poverty", "person").astype(bool)
        pid = np.asarray(sim.calculate("person_spm_unit_id", period=y)); ids, at = np.unique(pid, return_inverse=True); kids = np.bincount(at, a < 18)[at]
        order = pd.Index(np.asarray(sim.calculate("spm_unit_id", period=y))).get_indexer(pid)
        gap = np.asarray(sim.calculate("poverty_gap", period=y)).astype(float)[order]; tn = np.asarray(sim.calculate("tanf", period=y)).astype(float)[order]
        up = poor & (gap <= 1000 * kids); updeep = deep & (np.asarray(sim.calculate("deep_poverty_gap", period=y)).astype(float)[order] <= 1000 * kids)
        r = {"version": name, "year": y, "children": float(k.sum()), "poor": float((k * poor).sum()), "deep": float((k * deep).sum()), "lifted_1000": float((k * up).sum()), "lifted_deep_1000": float((k * updeep).sum()),
             "poor_without_tanf": float((k * (poor | (~poor & (tn > 0) & (np.asarray(sim.calculate("spm_unit_net_income", period=y)).astype(float)[order] - tn < np.asarray(sim.calculate("spm_unit_spm_threshold", period=y)).astype(float)[order])))).sum()),
             "tanf_children": float((k * (tn > 0)).sum()), "tanf_people_records": int((tn > 0).sum())}
        for p in PROG: r[p] = float((g(p, "household").astype(float) * hw).sum())
        R["rows"].append(r); paid[y] = r["tanf"]; print(st, f, name, y, "done", flush=True)
    del sim, X; gc.collect(); return paid[2024]
run("stored", stored)
if f == "december":
    payable = run("all", np.ones(len(su), bool)); share = min(1.0, official / payable) if payable else 1.0; R["share"] = share
    run("level", u < share)
json.dump(R, open(out, "w"), indent=1)
