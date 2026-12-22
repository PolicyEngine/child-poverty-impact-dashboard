"""Measure poverty.top_household_share by state on the dashboard's data (#130).

Reform: $2,000 for each child under 4 in 2026, the allowance issue #130 uses.
Every calculation comes from scripts/modal_cpid_endpoint.py: this script only
cuts the state slices, as scripts/build_populace_state_slices.py does, but in
row ranges so the national file fits on a small machine.

    python analysis/top_household_share/measure.py --file FILE --out DIR WY IN IL
"""

import argparse
import importlib.util
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
GROUPS = ("tax_unit", "spm_unit", "family", "marital_unit")
YEAR = 2026
BI = "gov.contrib.ubi_center.basic_income.amount.person.by_age"
REFORM = {
    f"{BI}[1].threshold": 1,
    f"{BI}[2].threshold": 4,
    f"{BI}[3].threshold": 6,
    f"{BI}[4].threshold": 18,
    f"{BI}[0].amount": 2000,
    f"{BI}[1].amount": 2000,
    f"{BI}[2].amount": 0,
    f"{BI}[3].amount": 0,
}


def load_script(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _text(value):
    return value.decode("utf-8") if isinstance(value, bytes) else str(value)


def read_rows(store, entity, keep, rows_at_once):
    """Rows of a fixed-format table where keep(frame) is true, in file order.

    Object columns are normalized as the slice builder does, and whether a
    column is boolean is decided on the whole table, not on the rows kept."""
    n = store.get_storer(entity).group.axis1.shape[0]
    parts, values = [], {}
    for start in range(0, n, rows_at_once):
        frame = store.select(entity, start=start, stop=min(start + rows_at_once, n))
        for col in frame.columns[frame.dtypes == object]:
            if len(values.setdefault(col, set())) <= 2:
                values[col] |= set(frame[col].dropna().unique()[:3])
        parts.append(frame[keep(frame)].copy())
        del frame
    out = pd.concat(parts)
    for col, seen in values.items():
        out[col] = out[col].astype(bool) if seen <= {True, False} else out[col].map(_text)
    return out.reset_index(drop=True)


def cut_slices(path, states, fips, out_dir, rows_at_once=900_000):
    from policyengine_us.data import USSingleYearDataset

    codes = {fips[s] for s in states}
    with pd.HDFStore(path, "r") as store:
        hh = read_rows(store, "household", lambda f: f["state_fips"].isin(codes), rows_at_once)
        ids = set(hh["household_id"])
        person = read_rows(
            store, "person", lambda f: f["person_household_id"].isin(ids), rows_at_once
        )
        groups = {}
        for g in GROUPS:
            wanted = set(person[f"person_{g}_id"])
            groups[g] = read_rows(
                store, g, lambda f, g=g, w=wanted: f[f"{g}_id"].isin(w), rows_at_once
            )
    paths = {}
    for s in states:
        h = hh[hh["state_fips"] == fips[s]]
        p = person[person["person_household_id"].isin(set(h["household_id"]))]
        frames = {"household": h, "person": p}
        for g in GROUPS:
            frames[g] = groups[g][groups[g][f"{g}_id"].isin(set(p[f"person_{g}_id"]))]
        paths[s] = str(out_dir / f"{s}.h5")
        USSingleYearDataset(
            time_period=2024, **{k: v.reset_index(drop=True) for k, v in frames.items()}
        ).save(paths[s])
        print(f"{s}: {len(h):,} households, {len(p):,} people", flush=True)
    return paths


def measure(endpoint, state, path):
    from policyengine_core.reforms import Reform
    from policyengine_us import Microsimulation

    dataset = endpoint._load_slice(path)
    base = endpoint._compute_baseline(state, YEAR, dataset)
    reform = Reform.from_dict(endpoint._build_core_reform_dict(REFORM, YEAR))
    sim = Microsimulation(dataset=dataset(), reform=reform)
    if not np.array_equal(np.asarray(sim.calculate("household_id", period=YEAR)), base["hh_id"]):
        raise ValueError(f"{state}: baseline and reform order households differently")
    after = np.asarray(sim.calculate("in_poverty", period=YEAR, map_to="person")).astype(bool)
    before, child, weight = base["in_poverty"], base["age"] < 18, base["person_weight"]

    # One key per source household. Source ids are only unique within a
    # source survey, so the key includes it.
    table = dataset().household
    key = table["household_spine"].astype(str) + ":" + table["household_source_id"].astype(str)
    code = pd.Series(pd.factorize(key)[0], index=table["household_id"].astype(np.int64))
    source = code.loc[base["person_hh_id"]].to_numpy()

    def share(ids):
        return endpoint._top_household_share(base["age"], weight, ids, before, after)

    lifts = endpoint._household_net_lifts(
        base["age"], weight, base["person_hh_id"], before, after
    )
    return {
        "state": state,
        "households": len(base["hh_id"]),
        "source_households": int(code.nunique()),
        "child_poverty_baseline_pct": float(weight[child & before].sum() / weight[child].sum() * 100),
        # The two counts below are the endpoint's children_lifted and
        # children_entering, computed the same way.
        "children_lifted": float(((before & ~after) * weight * child).sum()),
        "children_entering": float(((~before & after) * weight * child).sum()),
        "households_lifting": int((lifts > 0).sum()),
        "top_household_share": share(base["person_hh_id"]),
        "top_source_household_share": share(source),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--file", required=True)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("states", nargs="+")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    from importlib.metadata import version

    endpoint = load_script("modal_cpid_endpoint")
    fips = load_script("build_populace_state_slices").STATE_FIPS
    paths = cut_slices(args.file, args.states, fips, args.out)
    for state in args.states:
        t = time.perf_counter()
        row = measure(endpoint, state, paths[state])
        row |= {
            "year": YEAR,
            "policyengine_us": version("policyengine-us"),
            "dataset_release": endpoint.MICROCOSM_RELEASE,
            "run_date_utc": time.strftime("%Y-%m-%d", time.gmtime()),
        }
        (args.out / f"{state}.json").write_text(json.dumps(row, indent=1) + "\n")
        Path(paths[state]).unlink()
        print(json.dumps(row), f"{time.perf_counter() - t:.0f}s", flush=True)


if __name__ == "__main__":
    main()
