"""Test-only (never merged): child poverty on October's state slice as stored, and with rents on renter homes.
    python rent.py ST october.h5 december.h5 OUT.json
Survey-half renters draw a rent from December's survey-half renters of the same state, home size and income rank.
ACS renters use their own reported contract rent. Owners and rent-free homes get zero. Weights stay as they are.
Four versions: stored; fixed (rents); costs (work and child care expenses from the record's own answers, as in amounts.py on
us-read-amounts-1224, version e); both."""
import gc, hashlib, json, sys
import numpy as np, pandas as pd
from policyengine_us import Microsimulation
from policyengine_us.data import USSingleYearDataset
from policyengine_us.system import system
from policyengine_us.data.economic_assumptions import MICRODATA_UPRATING_OVERRIDES, _resolve_uprating_parameter
st, octo, dece, out = sys.argv[1:5]; ENT = ("person", "household", "tax_unit", "spm_unit", "family", "marital_unit")
def read(f):
    with pd.HDFStore(f, "r") as s: return {k: s[k] for k in ENT}
def homes(T):
    p, h = T["person"], T["household"].set_index("household_id"); g = p.groupby("person_household_id")
    t = pd.DataFrame({"size": g.size(), "rent": g.pre_subsidy_rent.sum().astype(float), "kids": (p.age < 18).groupby(p.person_household_id).sum()}); inc = p[[c for c in ("employment_income_before_lsr", "self_employment_income_before_lsr", "social_security_retirement", "social_security_disability", "unemployment_compensation", "taxable_private_pension_income") if c in p]].fillna(0).sum(axis=1)
    t["cash"] = inc.groupby(p.person_household_id).sum(); t["w"] = h.household_weight.astype(float).reindex(t.index); t["survey"] = h.household_spine.astype(str).eq("asec_puf").reindex(t.index); t["tenure"] = h.tenure_type.map(lambda v: v.decode() if isinstance(v, bytes) else str(v)).reindex(t.index); t["src"] = h.household_source_id.astype(str).reindex(t.index)
    t["own"] = pd.to_numeric(h.acs_monthly_contract_rent, errors="coerce").reindex(t.index).astype(float) * 12 if "acs_monthly_contract_rent" in h else np.nan
    return t
def shares(t): return [{"survey": bool(s), "tenure": k, "homes": float(q.w.sum()), "with_rent": float(q.w[q.rent > 0].sum()), "rent": float((q.rent * q.w).sum()), "own_equal": float(q.w[(q.rent - q.own).abs() < 13].sum())} for (s, k), q in t.groupby(["survey", "tenure"])]
O = read(octo); D = read(dece); o, d = homes(O), homes(D); R = {"state": st, "october": shares(o), "december": shares(d), "rows": []}
new = pd.Series(0.0, index=o.index); renter = o.tenure.eq("RENTED"); don = d[d.tenure.eq("RENTED") & d.survey & (d.rent > 0)]
def draw(need, donors):
    donors = donors.sort_values("cash"); need = need.sort_values("cash"); u = np.array([int(hashlib.sha256(s.encode()).hexdigest()[:8], 16) / 2**32 for s in need.src])
    pos = (need.w.cumsum() - need.w * u) / need.w.sum(); c = donors.w.cumsum() / donors.w.sum(); return pd.Series(donors.rent.to_numpy()[np.minimum(np.searchsorted(c, pos), len(c) - 1)], index=need.index)
acs = renter & ~o.survey; new[acs] = o.own[acs].fillna(0); miss = o[(renter & o.survey) | (acs & ~(o.own > 0))]
for k, q in miss.groupby(miss["size"].clip(upper=4)):
    z = don[don["size"].clip(upper=4).eq(k)]; new[q.index] = draw(q, z if len(z) >= 20 else don)
o2 = o.assign(rent=new); R["fixed"] = shares(o2); print(st, "renter homes with a rent: %.3f stored, %.3f fixed" % (o.w[renter & (o.rent > 0)].sum() / o.w[renter].sum(), o2.w[renter & (o2.rent > 0)].sum() / o.w[renter].sum()), flush=True)
hh = set(o.index[o.kids > 0]); O["household"] = O["household"][O["household"].household_id.isin(hh)].reset_index(drop=True); O["person"] = O["person"][O["person"].person_household_id.isin(hh)].reset_index(drop=True)
for e in ENT[2:]: O[e] = O[e][O[e][f"{e}_id"].isin(set(O["person"][f"person_{e}_id"]))].reset_index(drop=True)
for c in ("parent_1_id", "parent_2_id"):
    if c in O["person"]: O["person"][c] = O["person"][c].fillna(0).astype("int64")
p, h = O["person"], O["household"].set_index("household_id"); CC = "spm_unit_pre_subsidy_childcare_expenses"
survey = p.person_household_id.map(h.household_spine).astype(str).eq("asec_puf").to_numpy(); yr = p.source_year.where(survey, 2024).fillna(2024).astype(int).to_numpy()
path = MICRODATA_UPRATING_OVERRIDES.get(CC) or getattr(system.variables.get(CC), "uprating", None) or "gov.bls.cpi.cpi_u"; rate_ = _resolve_uprating_parameter(system.parameters, path); factor = {int(v): float(rate_("2024-01-01")) / float(rate_(f"{int(v)}-01-01")) for v in np.unique(yr)}
weeks = p.WKSWORK.where(survey).clip(0, 52) if "WKSWORK" in p else pd.Series(np.nan, index=p.index); acs_p = ~survey
if "weeks_worked" in p: weeks = weeks.where(~acs_p, p.weeks_worked)
else:
    dp = D["person"]; dh = D["household"].set_index("household_id"); m = dp.person_household_id.map(dh.household_spine).astype(str).ne("asec_puf").to_numpy(); dp = dp[m]
    key = lambda q, hh_: pd.MultiIndex.from_arrays([q.person_household_id.map(hh_.household_source_id).to_numpy(), q.SPORDER.to_numpy(), q.age.round().to_numpy()])
    z = pd.Series(dp.weeks_worked.to_numpy(float), index=key(dp, dh)); z = z[~z.index.duplicated()]; got = pd.Series(z.reindex(key(p, h)).to_numpy(), index=p.index); weeks = weeks.where(~acs_p, got); R["weeks_found"] = float(got[acs_p & (p.age >= 18)].notna().mean()); print(st, "stored weeks found %.4f" % R["weeks_found"])
earn = (p.employment_income_before_lsr.fillna(0) + p.self_employment_income_before_lsr.fillna(0)) > 0; weeks = weeks.where(weeks.notna(), np.where(earn, 52, 0)).to_numpy(float)
first = pd.Series(np.arange(len(p)), index=p.person_spm_unit_id.to_numpy()); pos = first[~first.index.duplicated()].reindex(O["spm_unit"].spm_unit_id).to_numpy(int)
care = np.where(survey[pos], p.SPM_CHILDCAREXPNS.fillna(0).to_numpy(float)[pos] * np.array([factor[int(v)] for v in yr[pos]]), O["spm_unit"][CC].fillna(0).to_numpy(float))
head = p.is_household_head.fillna(False).astype(bool).to_numpy(); del D; gc.collect(); pov = {}
for v in ("stored", "fixed", "costs", "both"):
    X = {k: t.copy() for k, t in O.items()}
    if v in ("costs", "both"): X["person"]["weeks_worked"] = weeks.astype("float32"); X["spm_unit"][CC] = care
    if v in ("fixed", "both"): X["person"]["pre_subsidy_rent"] = np.where(head, new.reindex(X["person"].person_household_id).to_numpy(float), 0.0).astype("float32")
    sim = Microsimulation(dataset=USSingleYearDataset(time_period=2024, **X)); 
    for y in (2024, 2026):
        a = np.asarray(sim.calculate("age", period=y)); w = np.asarray(sim.calculate("person_weight", period=y)).astype(float); q = np.asarray(sim.calculate("in_poverty", period=y, map_to="person")).astype(bool); k = a < 18; hw = np.asarray(sim.calculate("household_weight", period=y)).astype(float); pov[v, y] = q
        g = lambda n: float((np.asarray(sim.calculate(n, period=y, map_to="household")) * hw).sum()); src = pd.Series(np.asarray(sim.calculate("household_id", period=y, map_to="person"))).map(o.src).to_numpy()
        r = {"version": v, "year": y, "children": float(w[k].sum()), "poor": float(w[k & q].sum()), "housing": g("spm_unit_capped_housing_subsidy"), "snap": g("snap")}
        if v != "stored":
            diff = (q.astype(int) - pov["stored", y].astype(int)) * w * k; by = pd.DataFrame({"d": diff, "k": w * k, "s": src}).groupby("s").sum(); rate = by.d.sum() / by.k.sum(); r["change_se"] = float(np.sqrt(((by.d - rate * by.k) ** 2).sum()) / by.k.sum() * 100)
        R["rows"].append(r); print(st, v, y, "done", flush=True)
    del sim, X; gc.collect()
json.dump(R, open(out, "w"), indent=1)
