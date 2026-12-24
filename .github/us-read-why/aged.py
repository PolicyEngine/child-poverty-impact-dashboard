"""Test-only (branches us-read-*, never merged): rerun the model on one state
slice with pooled dollar amounts restated to 2024, taxes and benefits recomputed.

    python aged.py SLICE.h5 OUT.pkl.xz [YEARS] [ARMS]

Arms (survey rows only; ACS rows are left alone):
  base         amounts as stored
  survey       amounts in the survey year's dollars x the model's own growth to 2024
  survey_line  the same amounts x the growth of the poverty line instead
  full         survey, plus tax-file amounts on tax-file copies from 2021 to 2024
               (the donor file's dollars, PolicyEngine/microcosm#1248)
On a tax-file copy a value counts as survey-year dollars when it is within 2% of
the survey amount: the raw column on the same row where there is one, otherwise
the same person's survey record, otherwise the column's usual source.
"""
import sys,gc,warnings; warnings.filterwarnings("ignore")
import numpy as np,pandas as pd
from policyengine_us import Microsimulation
from policyengine_us.data import USSingleYearDataset
from policyengine_us.system import system
from policyengine_us.data.economic_assumptions import MICRODATA_UPRATING_OVERRIDES,_resolve_uprating_parameter
src,out=sys.argv[1:3]; years=[int(y) for y in (sys.argv[3] if len(sys.argv)>3 else "2024,2026").split(",")]; arms=(sys.argv[4] if len(sys.argv)>4 else "base,survey,survey_line,full").split(",")
LINE={2022:{1:34235,2:28909,3:34518},2023:{1:36915,2:30870,3:37482},2024:{1:39068,2:32586,3:39430},2025:{1:41323,2:34326,3:41701}}
with pd.HDFStore(src,"r") as s: T={k.strip("/"):s[k] for k in s.keys()}
p,h=T["person"],T["household"]; hh=set(p.loc[p.age<18,"person_household_id"])
T["household"]=h[h.household_id.isin(hh)].reset_index(drop=True); T["person"]=p[p.person_household_id.isin(hh)].reset_index(drop=True)
for e in ("tax_unit","spm_unit","family","marital_unit"):
    T[e]=T[e][T[e][f"{e}_id"].isin(set(T["person"][f"person_{e}_id"]))].reset_index(drop=True)
p,h=T["person"],T["household"].set_index("household_id")
for c in ("parent_1_id","parent_2_id"):
    if c in p: p[c]=p[c].fillna(0).astype("int64")
survey=p.person_household_id.map(h.household_spine).astype(str).eq("asec_puf").to_numpy(); copy=survey&p.person_support_channel.eq("puf_tax_detail").to_numpy()
yr=p.source_year.where(survey,2024).fillna(2024).astype(int).to_numpy(); ten=p.SPM_TENMORTSTATUS.where(survey).fillna(3).astype(int).clip(1,3).to_numpy()
fl=np.array([LINE[2024][t]/LINE[y][t] for y,t in zip(yr,ten)])
key=pd.MultiIndex.from_arrays([yr,p.PERIDNUM.astype("string").fillna("").to_numpy()]); orig=survey&~copy
first=pd.Series(np.flatnonzero(orig),index=key[orig]); first=first[~first.index.duplicated()]; twin=first.reindex(key).to_numpy(float)
print(src,"people",len(p),"survey",int(survey.sum()),"copies",int(copy.sum()),"copies with their survey record in the slice",int((copy&~np.isnan(twin)).sum()))
NOT=("_assets","balance","net_worth","unadjusted_basis"); cols=[]
for e in("person","tax_unit","spm_unit","household"):
    for c in T[e].columns:
        v=system.variables.get(c)
        if v is not None and getattr(v,"unit",None)=="currency-USD" and not any(x in c for x in NOT) and pd.api.types.is_float_dtype(T[e][c]) and (T[e][c].fillna(0)!=0).any(): cols.append((e,c))
def factor(c,ys=(2022,2023,2024,2025)):
    path=MICRODATA_UPRATING_OVERRIDES.get(c) or getattr(system.variables[c],"uprating",None); q=_resolve_uprating_parameter(system.parameters,path) if path else None
    if q is None: return None
    return {y:float(q("2024-01-01"))/float(q(f"{y}-01-01")) for y in ys}
F={c:factor(c) for _,c in cols}
first_row={e:p.drop_duplicates(f"person_{e}_id").set_index(f"person_{e}_id").index for e in("tax_unit","spm_unit","household")}
pos={e:pd.Series(np.flatnonzero(~p[f"person_{e}_id"].duplicated()),index=first_row[e]) for e in first_row}
RAW={"employment_income_before_lsr":["WSAL_VAL"],"self_employment_income_before_lsr":["SEMP_VAL"],"taxable_interest_income":["INT_VAL"],"unemployment_compensation":["UC_VAL"]}
SS=[c for c in p if c in("social_security_retirement","social_security_disability","social_security_survivors","social_security_dependents")]
CARRY={"other_medical_expenses","over_the_counter_health_expenses","pre_subsidy_rent","unemployment_compensation","veterans_benefits","workers_compensation","disability_benefits","educational_assistance","employer_sponsored_insurance_premiums","tax_exempt_private_pension_income","tax_exempt_public_pension_income"}
TAX={"employment_income_before_lsr","self_employment_income_before_lsr","sstb_self_employment_income_before_lsr","taxable_interest_income","tax_exempt_interest_income","qualified_dividend_income","non_qualified_dividend_income","long_term_capital_gains_before_response","short_term_capital_gains","long_term_capital_gains_on_collectibles","non_sch_d_capital_gains","schedule_d_capital_gain_distributions","taxable_private_pension_income","taxable_public_pension_income","taxable_ira_distributions","alimony_income","alimony_expense","miscellaneous_income","rental_income","farm_income","farm_rent_income","farm_operations_income","partnership_income","s_corp_income","passive_partnership_s_corp_income","partnership_self_employment_net_earnings","estate_income","salt_refund_income","charitable_cash_donations","charitable_non_cash_donations","home_mortgage_interest","investment_interest_expense","student_loan_interest","educator_expense","unreimbursed_business_employee_expenses","qualified_reit_and_ptp_income","qualified_bdc_income","unrecaptured_section_1250_gain","health_savings_account_ald"}
near=lambda x,t: np.isclose(x,t,rtol=.02,atol=5)
ss=p[SS].fillna(0).sum(axis=1).to_numpy(float); same={}
for e,c in cols:
    if e!="person": continue
    x=p[c].fillna(0).to_numpy(float); t=np.where(np.isnan(twin),np.nan,x[np.nan_to_num(twin).astype(int)])
    if c in SS and "SS_VAL" in p: ok=near(ss,p.SS_VAL.fillna(0).to_numpy(float))
    elif c in RAW and RAW[c][0] in p: ok=near(x,p[RAW[c]].fillna(0).sum(axis=1).to_numpy(float))
    else: ok=np.where(np.isnan(twin),c in CARRY,near(x,t))
    same[c]=ok.astype(bool); n=copy&(x!=0)
    if n.sum()>=30: print("copies in survey-year dollars",c,"%.2f"%same[c][n].mean(),"n",int(n.sum()))
F21={c:factor(c,(2021,)) for _,c in cols if c in TAX}; print("no growth factor, left alone:",[c for _,c in cols if F[c] is None])
def scaled(arm):
    X={k:T[k].copy() for k in("person","household","tax_unit","spm_unit","family","marital_unit")}
    if arm=="base": return X
    for e,c in cols:
        i=np.arange(len(p)) if e=="person" else pos[e].reindex(T[e][f"{e}_id"]).to_numpy(int)
        x=T[e][c].to_numpy(float); keep=survey[i]&(~copy[i]|(same[c][i] if e=="person" else e=="spm_unit"))
        if arm=="survey_line": X[e][c]=np.where(keep,x*fl[i],x); continue
        if F[c] is None: continue
        y=np.where(keep,x*np.array([F[c][v] for v in yr[i]]),x)
        if arm=="full" and c in TAX and F21[c]: y=np.where(copy[i]&~keep,x*F21[c][2021],y)
        X[e][c]=y
    return X
V=["spm_unit_net_income","spm_unit_spm_threshold","spm_unit_market_income","spm_unit_benefits","spm_unit_taxes","spm_unit_spm_expenses","snap","spm_unit_capped_work_childcare_expenses","spm_unit_medical_out_of_pocket_expenses","spm_unit_capped_housing_subsidy"]
g=p.groupby("person_spm_unit_id"); O=pd.DataFrame({"hh":g.person_household_id.first(),"kids":(p.age<18).groupby(p.person_spm_unit_id).sum(),"ch":g.person_support_channel.first(),"source_year":pd.Series(yr,index=p.index).groupby(p.person_spm_unit_id).first(),"line_growth":pd.Series(fl,index=p.index).groupby(p.person_spm_unit_id).first()})
O["w"]=O.hh.map(h.household_weight); O["src"]=O.hh.map(h.household_source_id); O["spine"]=O.hh.map(h.household_spine).astype(str); k=O.w*O.kids
for c in("SPM_CAPWKCCXPNS","SPM_RESOURCES","SPM_POVTHRESHOLD","SPM_MEDXPNS","SPM_SNAPSUB"):
    if c in p: O[c]=g[c].first()
for arm in arms:
    sim=Microsimulation(dataset=USSingleYearDataset(time_period=2024,**scaled(arm)))
    for y in years:
        d=pd.DataFrame({v:np.asarray(sim.calculate(v,period=y)) for v in V},index=np.asarray(sim.calculate("spm_unit_id",period=y)).astype("int64")).reindex(O.index); assert d.notna().all().all()
        for v in V: O[f"{arm}_{y}_{v.replace('spm_unit_','')}"]=d[v].astype("float32")
        if arm!="base": print(arm,y,"units",len(O),"net income moved",int((abs(O[f"{arm}_{y}_net_income"]-O[f"base_{y}_net_income"])>1).sum()))
    del sim; gc.collect()
O.to_pickle(out)
