"""Test-only (never merged): the ACS homes with children in one December slice, with the
Census Bureau's own household weight beside the file's, and their tax units with children.
    python start.py ST SLICE.h5 OUT.pkl.xz"""
import sys,numpy as np,pandas as pd
st,src,out=sys.argv[1:]
with pd.HDFStore(src,"r") as s: p,h=s["person"],s["household"]
h=h[h.household_spine.astype(str)!="asec_puf"].set_index("household_id"); p=p[p.person_household_id.isin(h.index)]; k=p.age<18
hh=p.groupby("person_household_id"); O=pd.DataFrame({"src":h.household_source_id,"wgtp":h.WGTP.astype("float32"),"w":h.household_weight.astype("float32"),"n":hh.size(),"kids":k.groupby(p.person_household_id).sum()})
O["wages"]=hh.employment_income_before_lsr.sum().astype("float32"); t=p.assign(k=k).groupby(["person_household_id","person_tax_unit_id"]).k.sum(); O["returns_with_kids"]=(t>0).groupby(level=0).sum(); O["st"]=st
for c in("n","kids","returns_with_kids"): O[c]=O[c].fillna(0).astype("int16")
print(st,len(O),"homes",int(O.wgtp.isna().sum()),"without a Census weight"); O[O.kids>0].reset_index(drop=True).to_pickle(out)
