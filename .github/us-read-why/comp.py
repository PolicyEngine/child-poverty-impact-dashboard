"""Test-only (branches us-read-*, never merged): households with children in one
state slice, one row per SPM unit: the model's resources by part, beside the
Census Bureau's own SPM fields where the row is a survey row.

    python comp.py SLICE.h5 OUT.pkl.xz YEAR
"""
import sys,json,hashlib,warnings; warnings.filterwarnings("ignore")
from pathlib import Path
import numpy as np,pandas as pd
from policyengine_us import Microsimulation
from policyengine_us.data import USSingleYearDataset
src,out,year=sys.argv[1],sys.argv[2],int(sys.argv[3]) if len(sys.argv)>3 else 2024
with pd.HDFStore(src,"r") as s: T={k.strip("/"):s[k] for k in s.keys()}
p,h=T["person"],T["household"]; hh=set(p.loc[p.age<18,"person_household_id"])
T["household"]=h[h.household_id.isin(hh)].reset_index(drop=True); T["person"]=p[p.person_household_id.isin(hh)].reset_index(drop=True)
for e in ("tax_unit","spm_unit","family","marital_unit"):
    T[e]=T[e][T[e][f"{e}_id"].isin(set(T["person"][f"person_{e}_id"]))].reset_index(drop=True)
for c in ("parent_1_id","parent_2_id"):
    if c in T["person"]: T["person"][c]=T["person"][c].fillna(0).astype("int64")
sim=Microsimulation(dataset=USSingleYearDataset(time_period=2024,**{k:T[k] for k in("person","household","tax_unit","spm_unit","family","marital_unit")}))
UNIT=["spm_unit_market_income","spm_unit_benefits","spm_unit_taxes","spm_unit_spm_expenses","spm_unit_net_income","spm_unit_spm_threshold",
"spm_unit_payroll_tax","spm_unit_self_employment_tax","spm_unit_federal_tax","spm_unit_state_tax","spm_unit_local_tax",
"spm_unit_medical_out_of_pocket_expenses","spm_unit_capped_work_childcare_expenses","spm_unit_capped_housing_subsidy","snap","tanf","spm_unit_id"]
SUM=["employment_income","self_employment_income","partnership_s_corp_income","partnership_income","s_corp_income","rental_income","ssi_reported","farm_rent_income","tax_exempt_pension_income","taxable_private_pension_income","tax_exempt_private_pension_income","interest_income","dividend_income","capital_gains","long_term_capital_gains","short_term_capital_gains","pension_income","taxable_pension_income","retirement_distributions","taxable_retirement_distributions","farm_income","unemployment_compensation","alimony_income","child_support_received","miscellaneous_income","estate_income","social_security","ssi","wic","free_school_meals","reduced_price_school_meals","child_support_expense","marketplace_net_premium","medicare_part_b_premiums","other_medical_expenses","health_insurance_premiums","eitc","ctc","refundable_ctc","ny_ctc","ny_eitc","state_eitc","state_ctc","market_income","loss_limited_net_capital_gains","sep_distributions","taxable_sep_distributions","ira_distributions","roth_ira_distributions","401k_distributions","disability_benefits","veterans_benefits","workers_compensation","educational_assistance","financial_assistance","general_assistance","strike_benefits"]
df=pd.DataFrame()
for v in UNIT:
    try: df[v]=np.asarray(sim.calculate(v,period=year))
    except Exception as e: print("skip",v,str(e)[:80])
for v in SUM:
    try: df["x_"+v]=np.asarray(sim.calculate(v,period=year,map_to="spm_unit"))
    except Exception as e: print("skip",v,str(e)[:60])
df["in_poverty"]=np.asarray(sim.calculate("in_poverty",period=year,map_to="spm_unit")).astype(bool)
p=T["person"].copy(); h=T["household"].set_index("household_id")
p["w"]=p.person_household_id.map(h.household_weight).to_numpy(float)
c=[x for x in p.columns if x.startswith("SPM_") and pd.api.types.is_numeric_dtype(p[x])]
g=p.groupby("person_spm_unit_id"); info=g[c].first(); info["w"]=g.w.first(); info["kids"]=(p.age<18).groupby(p.person_spm_unit_id).sum(); info["n"]=g.size(); info["hh"]=g.person_household_id.first()
for x in ("WSAL_VAL","SEMP_VAL","FRSE_VAL","SS_VAL","SSI_VAL","PAW_VAL","UC_VAL"):
    if x in p: info["P_"+x]=g[x].sum()
for x in ("PH_SEQ","person_support_channel"):
    if x in p: info["K_"+x]=g[x].first()
if "PERIDNUM" in p:  # the survey's own person ids, to match a home across files
    ids=p.PERIDNUM.astype("string").fillna(""); info["K_people"]=ids.groupby(p.person_spm_unit_id).agg(lambda v: hashlib.sha1("|".join(sorted(v)).encode()).hexdigest()[:16])
info["K_young"]=(p.age<6).groupby(p.person_spm_unit_id).sum()
info["clone"]=info.hh.map(h.household_support_clone_index); info["src"]=info.hh.map(h.household_source_id); info["spine"]=info.hh.map(h.household_spine).astype(str)
if "source_year" in p: info["source_year"]=g.source_year.first()
u=df.set_index(df.spm_unit_id.astype("int64")).join(info,how="left"); assert len(u)==len(df) and u.w.notna().all()
f64=u.select_dtypes('float64').columns; u=u.astype({c:'float32' for c in f64 if c not in('w',)}); u.to_pickle(out); k=u.w*u.kids; print(out,len(u),"model child SPM %.2f"%(100*(k*u.in_poverty).sum()/k.sum()),"Census fields %.2f"%(100*(k*(u.SPM_RESOURCES<u.SPM_POVTHRESHOLD)).sum()/k.sum()) if "SPM_RESOURCES" in u else "")
