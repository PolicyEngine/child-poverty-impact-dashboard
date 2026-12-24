"""Test-only (never merged): homes with children in one state slice, counted by type.
    python homes.py FILE ST SLICE.h5 OUT.csv
A couple is a marital unit of two or more people. Weights: the file's own, and WGTP where stored."""
import sys,numpy as np,pandas as pd
f,st,src,out=sys.argv[1:]
with pd.HDFStore(src,"r") as s: p,h,t=s["person"],s["household"].set_index("household_id"),s["tax_unit"]
k=p.age<18; g=p.person_household_id; kids=k.groupby(g).sum(); kids=kids[kids>0]; p=p[g.isin(kids.index)]; g=p.person_household_id; k=p.age<18
m=p.groupby("person_marital_unit_id").size(); two=p.person_marital_unit_id.map(m)>=2; adult=p.age>=18
O=pd.DataFrame({"kids":kids,"couple":two.groupby(g).any(),"adults":adult.groupby(g).sum()}); O["survey"]=h.household_spine.astype(str).eq("asec_puf").reindex(O.index); O["w"]=h.household_weight.reindex(O.index).astype(float); O["wgtp"]=h.WGTP.reindex(O.index).astype(float) if "WGTP" in h else np.nan
O["fam"]=O.kids.clip(upper=5); O["adults"]=O.adults.clip(upper=3)
for c in("w","wgtp"): O[c+"_kids"]=O[c]*O.kids
r=O.groupby(["survey","couple","fam","adults"]).agg(homes=("kids","size"),w=("w","sum"),w_kids=("w_kids","sum"),wgtp=("wgtp","sum"),wgtp_kids=("wgtp_kids","sum")).reset_index(); r.insert(0,"st",st); r.insert(0,"file",f); r.to_csv(out,index=False); print(st,f,"done")
