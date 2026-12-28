"""Test-only (never merged): two more ways to close December's TANF gap, on one state's slice, policyengine-us 2.147.3.
    python tanf2.py ST SLICE.h5 OFFICIAL_DOLLARS OFFICIAL_FAMILIES OUT.json
families: eligible families drawn by a hash of their id until the state has the official average number (fiscal 2024), paid what the model pays.
both: the same families, every amount scaled by one factor so that the state's dollars match too. SNAP and the rest follow. Weights stay.
Also counts the families of the first test's versions (stored, all, level). A family is an SPM unit with TANF above zero."""
import gc, hashlib, json, sys
import numpy as np, pandas as pd
from policyengine_us import Microsimulation
from policyengine_us.data import USSingleYearDataset
st, src, dollars, fam, out = sys.argv[1:6]; dollars, fam = float(dollars), float(fam); C = "takes_up_tanf_if_eligible"
ENT = ("person", "household", "tax_unit", "spm_unit", "family", "marital_unit")
with pd.HDFStore(src, "r") as s: O = {k: s[k] for k in ENT}
for c in ("parent_1_id", "parent_2_id"):
    if c in O["person"]: O["person"][c] = O["person"][c].fillna(0).astype("int64")
su = O["spm_unit"]; stored = su[C].fillna(True).astype(bool).to_numpy()
u = np.array([int(hashlib.sha256(f"{st}|{int(i)}".encode()).hexdigest()[:8], 16) / 2**32 for i in su.spm_unit_id])
def make(take):
    X = {k: t.copy() for k, t in O.items()}; X["spm_unit"][C] = take; return Microsimulation(dataset=USSingleYearDataset(time_period=2024, **X))
def amounts(sim, y): return np.asarray(sim.calculate("tanf", period=y)).astype(float)
R = {"state": st, "official_dollars": dollars, "official_families": fam, "rows": []}
sim = make(np.ones(len(su), bool)); full = amounts(sim, 2024); w = np.asarray(sim.calculate("spm_unit_weight", period=2024)).astype(float)
assert (np.asarray(sim.calculate("spm_unit_id", period=2024)) == su.spm_unit_id.to_numpy()).all(); del sim; gc.collect()
got = full > 0; share = min(1.0, dollars / (full * w).sum()) if got.any() else 1.0
for n, t in (("stored", stored), ("all", np.ones(len(su), bool)), ("level", u < share)):
    R[n] = {"families": float(w[got & t].sum()), "dollars": float((full * w)[t].sum()), "records": int((got & t).sum()), "largest_share": float((full * w)[t].max() / max((full * w)[t].sum(), 1))}
o = np.argsort(u); cum = np.cumsum((w * got)[o]); take = np.zeros(len(su), bool); take[o] = (cum - (w * got)[o] / 2) <= fam; print(st, "all done", flush=True)
def tell(sim, name):
    for y in (2024, 2026):
        g = lambda n, to: np.asarray(sim.calculate(n, period=y, map_to=to))
        a = np.asarray(sim.calculate("age", period=y)); k = (a < 18) * np.asarray(sim.calculate("person_weight", period=y)).astype(float); hw = np.asarray(sim.calculate("household_weight", period=y)).astype(float)
        poor, deep = g("in_poverty", "person").astype(bool), g("in_deep_poverty", "person").astype(bool)
        pid = np.asarray(sim.calculate("person_spm_unit_id", period=y)); ids, at = np.unique(pid, return_inverse=True); kids = np.bincount(at, a < 18)[at]
        order = pd.Index(np.asarray(sim.calculate("spm_unit_id", period=y))).get_indexer(pid); gap = np.asarray(sim.calculate("poverty_gap", period=y)).astype(float)[order]
        tn = amounts(sim, y); sw = np.asarray(sim.calculate("spm_unit_weight", period=y)).astype(float)
        R["rows"].append({"version": name, "year": y, "children": float(k.sum()), "poor": float((k * poor).sum()), "deep": float((k * deep).sum()), "lifted_1000": float((k * (poor & (gap <= 1000 * kids))).sum()),
                          "tanf": float((tn * sw).sum()), "families": float(sw[tn > 0].sum()), "snap": float((g("snap", "household").astype(float) * hw).sum())}); print(st, name, y, "done", flush=True)
sim = make(take); tell(sim, "families"); paid = {y: amounts(sim, y) for y in (2024, 2026)}; del sim; gc.collect()
f = dollars / (paid[2024] * w).sum() if (paid[2024] * w).sum() > 0 else 1.0; R["factor"] = f
sim = make(take)
for y in (2024, 2026): sim.set_input("tanf", y, (paid[y] * f).astype("float32"))
tell(sim, "both"); json.dump(R, open(out, "w"), indent=1)
