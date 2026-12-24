"""Test-only (branches us-read-*, never merged): restate stored amounts by record
year and rerun the model on one state slice.

    python amounts.py totals FILE SLICE.h5 OUT.json
    python amounts.py run    FILE SLICE.h5 OTHER.h5 TOTALS_DIR OUT.pkl.xz

FILE is october or december. OTHER is the December slice of the same state.
Versions: 0 as stored; a amounts restated; e expenses from the record's own
answers; ae both; aet both, and tax-file amounts restated too. h = each restated
column scaled by one national number so that its weighted total is unchanged.
"""
import sys,os,gc,glob,json,warnings; warnings.filterwarnings("ignore")
import numpy as np,pandas as pd
from policyengine_us.system import system
from policyengine_us.data.economic_assumptions import MICRODATA_UPRATING_OVERRIDES,_resolve_uprating_parameter
mode,FILE,src=sys.argv[1:4]; CC="spm_unit_pre_subsidy_childcare_expenses"
SS=["social_security_retirement","social_security_disability","social_security_survivors","social_security_dependents"]
# amounts that come from the survey record, in its own year's dollars
SURVEY=["employment_income_before_lsr","self_employment_income_before_lsr","self_employment_income_last_year","taxable_interest_income","tax_exempt_interest_income","qualified_dividend_income","non_qualified_dividend_income","long_term_capital_gains_before_response","short_term_capital_gains","taxable_private_pension_income","tax_exempt_private_pension_income","taxable_public_pension_income","tax_exempt_public_pension_income","taxable_ira_distributions","tax_exempt_ira_distributions","taxable_401k_distributions","taxable_403b_distributions","taxable_sep_distributions","alimony_income","miscellaneous_income","rental_income","farm_operations_income","unemployment_compensation","veterans_benefits","workers_compensation","disability_benefits","child_support_received","child_support_expense","educational_assistance","health_insurance_premiums_without_medicare_part_b","other_health_insurance_premiums","health_insurance_premiums","other_medical_expenses","over_the_counter_health_expenses","pre_subsidy_care_expenses","traditional_401k_contributions_desired","roth_401k_contributions_desired","traditional_ira_contributions_desired","roth_ira_contributions_desired","self_employed_pension_contributions_desired"]+SS+[CC,"spm_unit_energy_subsidy"]
# October's tax-file copies: columns that follow the survey record
OCT_COPY=["employment_income_before_lsr","self_employment_income_before_lsr","taxable_interest_income","long_term_capital_gains_before_response","short_term_capital_gains","unemployment_compensation","veterans_benefits","other_medical_expenses","over_the_counter_health_expenses","tax_exempt_private_pension_income","tax_exempt_ira_distributions","educational_assistance","pre_subsidy_care_expenses",CC,"spm_unit_energy_subsidy"]
# tax-file columns (donor file in 2021 dollars, PolicyEngine/microcosm#1248)
TAX=["employment_income_before_lsr","self_employment_income_before_lsr","sstb_self_employment_income_before_lsr","taxable_interest_income","tax_exempt_interest_income","qualified_dividend_income","non_qualified_dividend_income","long_term_capital_gains_before_response","short_term_capital_gains","long_term_capital_gains_on_collectibles","non_sch_d_capital_gains","schedule_d_capital_gain_distributions","taxable_private_pension_income","taxable_public_pension_income","taxable_ira_distributions","alimony_income","alimony_expense","miscellaneous_income","rental_income","farm_income","farm_rent_income","farm_operations_income","partnership_income","s_corp_income","passive_partnership_s_corp_income","partnership_self_employment_net_earnings","estate_income","salt_refund_income","charitable_cash_donations","charitable_non_cash_donations","home_mortgage_interest","investment_interest_expense","student_loan_interest","educator_expense","unreimbursed_business_employee_expenses","qualified_reit_and_ptp_income","qualified_bdc_income"]
def read(f):
    with pd.HDFStore(f,"r") as s: return {k.strip("/"):s[k] for k in s.keys()}
def kids_only(T):
    p,h=T["person"],T["household"]; hh=set(p.loc[p.age<18,"person_household_id"]); T["household"]=h[h.household_id.isin(hh)].reset_index(drop=True); T["person"]=p[p.person_household_id.isin(hh)].reset_index(drop=True)
    for e in ("tax_unit","spm_unit","family","marital_unit"): T[e]=T[e][T[e][f"{e}_id"].isin(set(T["person"][f"person_{e}_id"]))].reset_index(drop=True)
    return T
def factor(c,y):
    path=MICRODATA_UPRATING_OVERRIDES.get(c) or getattr(system.variables.get(c),"uprating",None) or "gov.bls.cpi.cpi_u"
    q=_resolve_uprating_parameter(system.parameters,path); return float(q("2024-01-01"))/float(q(f"{y}-01-01"))
class Slice:
    def __init__(s,T):
        s.T=T; p,h=T["person"],T["household"].set_index("household_id"); s.p=p; s.h=h
        s.survey=p.person_household_id.map(h.household_spine).astype(str).eq("asec_puf").to_numpy(); s.copy=s.survey&p.person_support_channel.eq("puf_tax_detail").to_numpy()
        s.yr=p.source_year.where(s.survey,2024).fillna(2024).astype(int).to_numpy(); s.w=p.person_household_id.map(h.household_weight).to_numpy(float)
        s.cols=[("spm_unit" if c in T["spm_unit"] else "person",c) for c in dict.fromkeys(SURVEY+TAX) if c in p or c in T["spm_unit"]]
        first=pd.Series(np.arange(len(p)),index=p.person_spm_unit_id.to_numpy()); s.pos=first[~first.index.duplicated()].reindex(T["spm_unit"].spm_unit_id).to_numpy(int)
        o=s.survey&~s.copy; key=pd.MultiIndex.from_arrays([s.yr,p.PERIDNUM.astype("string").fillna("").to_numpy()]); f=pd.Series(np.flatnonzero(o),index=key[o]); s.twin=f[~f.index.duplicated()].reindex(key).to_numpy(float)
        s.F={}
    def f(s,c,y): return s.F.setdefault((c,y),factor(c,y))
    def own(s,c):  # person rows whose amount is in the record's own year's dollars
        if c not in SURVEY: return np.zeros(len(s.p),bool)
        base=s.survey&~s.copy
        if FILE=="october": return base|(s.copy&(c in OCT_COPY))
        x=s.p[c].fillna(0).to_numpy(float) if c in s.p else None
        if x is None: return s.survey
        t=np.where(np.isnan(s.twin),np.nan,x[np.nan_to_num(s.twin).astype(int)]); return base|(s.copy&np.isclose(x,t,rtol=.02,atol=5))
    def amounts(s,tax):  # (entity,column) -> stored, restated
        for e,c in s.cols:
            i=np.arange(len(s.p)) if e=="person" else s.pos; x=s.T[e][c].fillna(0).to_numpy(float); own=s.own(c)[i]; y=x.copy()
            for v in np.unique(s.yr[i][own]) if own.any() else []: m=own&(s.yr[i]==v); y[m]=x[m]*s.f(c,int(v))
            if tax and c in TAX and e=="person": m=s.copy[i]&~own; y[m]=x[m]*s.f(c,2021)
            yield e,c,i,x,y
if mode=="totals":
    S=Slice(read(src)); out={}
    for tax in(0,1):
        for e,c,i,x,y in S.amounts(tax): out[f"{tax}|{c}"]=[float((S.w[i]*x).sum()),float((S.w[i]*y).sum())]
    json.dump(out,open(sys.argv[4],"w")); print("totals done",len(out)); sys.exit()
from policyengine_us import Microsimulation
from policyengine_us.data import USSingleYearDataset
other,tdir,out=sys.argv[4:7]
tot={}
for q in glob.glob(f"{tdir}/**/{FILE}_*.json",recursive=True):
    for k,(a,b) in json.load(open(q)).items(): t=tot.setdefault(k,[0,0]); t[0]+=a; t[1]+=b
n=len(glob.glob(f"{tdir}/**/{FILE}_*.json",recursive=True)); assert n==int(os.environ.get("N","51")),n
S=Slice(kids_only(read(src))); p,h=S.p,S.h; T=S.T
for c in ("parent_1_id","parent_2_id"):
    if c in p: p[c]=p[c].fillna(0).astype("int64")
# weeks worked: the survey's own answer; for ACS rows the file's own, else December's for the same person
weeks=p.WKSWORK.where(S.survey).clip(0,52) if "WKSWORK" in p else pd.Series(np.nan,index=p.index)
acs=~S.survey
if "weeks_worked" in p: weeks=weeks.where(~acs,p.weeks_worked)
else:
    d=read(other); dp=d["person"]; dh=d["household"].set_index("household_id"); m=dp.person_household_id.map(dh.household_spine).astype(str).ne("asec_puf").to_numpy(); dp=dp[m]
    k=lambda q,hh: pd.MultiIndex.from_arrays([q.person_household_id.map(hh.household_source_id).to_numpy(),q.SPORDER.to_numpy(),q.age.round().to_numpy()])
    z=pd.Series(dp.weeks_worked.to_numpy(float),index=k(dp,dh)); z=z[~z.index.duplicated()]; got=pd.Series(z.reindex(k(p,h)).to_numpy(),index=p.index); weeks=weeks.where(~acs,got); print("ACS adults with weeks found %.4f"%got[acs&(p.age>=18)].notna().mean()); del d,dp,dh
earn=(p.employment_income_before_lsr.fillna(0)+p.self_employment_income_before_lsr.fillna(0))>0
weeks=weeks.where(weeks.notna(),np.where(earn,52,0)).to_numpy(float)
def version(v):
    X={k:T[k].copy() for k in("person","household","tax_unit","spm_unit","family","marital_unit")}
    a,e,t,held=("a" in v),("e" in v),("t" in v),v.endswith("h")
    if e:
        X["person"]["weeks_worked"]=weeks.astype("float32"); i=S.pos; s=S.survey[i]; cc=p.SPM_CHILDCAREXPNS.fillna(0).to_numpy(float)[i]*np.array([S.f(CC,int(y)) for y in S.yr[i]])
        X["spm_unit"][CC]=np.where(s,cc,T["spm_unit"][CC].fillna(0).to_numpy(float))
    if a:
        for ent,c,i,x,y in S.amounts(t):
            if e and c==CC: continue
            A,B=tot[f"{int(t)}|{c}"]; X[ent][c]=(y*(A/B if held and B and .2<A/B<5 else 1)).astype("float32")
    return X
V=["spm_unit_net_income","spm_unit_spm_threshold","spm_unit_market_income","spm_unit_benefits","spm_unit_taxes","spm_unit_spm_expenses","snap","spm_unit_capped_work_childcare_expenses","spm_unit_work_expenses",CC]
g=p.groupby("person_spm_unit_id"); O=pd.DataFrame({"kids":(p.age<18).groupby(p.person_spm_unit_id).sum(),"ch":g.person_support_channel.first().astype(str),"source_year":pd.Series(S.yr,index=p.index).groupby(p.person_spm_unit_id).first()}); hh=g.person_household_id.first()
O["w"]=hh.map(h.household_weight); O["src"]=hh.map(h.household_source_id); O["spine"]=hh.map(h.household_spine).astype(str)
for c in("SPM_CAPWKCCXPNS","SPM_WKXPNS","SPM_CHILDCAREXPNS","SPM_WEIGHT"):
    if c in p: O[c]=g[c].first().astype("float32")
for v in("0","a","ah","e","ae","aeh","aet","aeth"):
    sim=Microsimulation(dataset=USSingleYearDataset(time_period=2024,**version(v)))
    for y in(2024,2026):
        want=V if v in("0","ae") else V[:2]; d=pd.DataFrame({q:np.asarray(sim.calculate(q,period=y)) for q in want},index=np.asarray(sim.calculate("spm_unit_id",period=y)).astype("int64")).reindex(O.index); assert d.notna().all().all()
        O[f"{v}|{y}|poor"]=(d[V[0]]<d[V[1]]).to_numpy()
        for q in want: O[f"{v}|{y}|{q.replace('spm_unit_','')}"]=(d[q].round().astype("int32") if q!=V[1] or v=="0" else 0)
    del sim; gc.collect(); print("version",v,"done",len(O))
O=O.loc[:,[c for c in O if not(c.endswith("|spm_threshold") and not c.startswith("0|"))]]; O.to_pickle(out)
