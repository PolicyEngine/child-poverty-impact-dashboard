"""Test-only (never merged): one row per home with children: its source number, whether it has
a couple (a marital unit of two or more people), and its children under 4.
    python homes.py FILE ST SLICE.h5 OUT.pkl.xz"""
import sys,pandas as pd
f,st,src,out=sys.argv[1:]
with pd.HDFStore(src,"r") as s: p,h=s["person"],s["household"].set_index("household_id")
g=p.person_household_id; kids=(p.age<18).groupby(g).sum(); kids=kids[kids>0]; p=p[g.isin(kids.index)]; g=p.person_household_id
two=p.person_marital_unit_id.map(p.groupby("person_marital_unit_id").size())>=2
O=pd.DataFrame({"src":h.household_source_id.reindex(kids.index),"survey":h.household_spine.astype(str).eq("asec_puf").reindex(kids.index),"couple":two.groupby(g).any(),"kids4":(p.age<4).groupby(g).sum().astype("int8"),"hkids":kids.astype("int8")})
n=len(O); O=O.drop_duplicates(); assert not O.duplicated(["src","survey"]).any(),"copies of a home differ"; O.reset_index(drop=True).to_pickle(out); print(st,f,"done")
