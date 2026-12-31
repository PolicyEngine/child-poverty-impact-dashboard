"""Measure poverty.top_household_share by state on the dashboard's data (#130).

Reform: $2,000 for each child under 4 in 2026, the allowance issue #130 uses.
Each state's report comes from compute_economy in scripts/modal_cpid_endpoint.py,
run here instead of on Modal. This script only cuts the state slices, as
scripts/build_populace_state_slices.py does, but in row ranges so the national
file fits on a small machine. It downloads the release the backend pins, so the
release each result names is the one it was measured on.

    python analysis/top_household_share/measure.py --out NEW_DIR WY IN IL
"""

import argparse
import importlib.util
import json
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
import pandas as pd
from huggingface_hub import hf_hub_download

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


# The endpoint imports a module of its own from the same folder.
sys.path.insert(0, str(ROOT / "scripts"))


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
        # Left on, pandas 3's string inference can type one row range of an
        # object column as text and turn its None into NaN, which is truthy.
        with pd.option_context("future.infer_string", False):
            frame = store.select(entity, start=start, stop=min(start + rows_at_once, n))
        for col in frame.columns[frame.dtypes == object]:
            values[col] = values.get(col, set()) | set(frame[col].dropna().unique()[:3])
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
    """The dashboard's report for one state, and what lies behind its share."""
    seen = {}

    def source_ids(hh_table, person_hh_id):
        seen["household"] = person_hh_id
        seen["households"] = len(hh_table)
        seen["copies"] = int(
            hh_table.duplicated(["household_spine", "household_source_id"]).sum()
        )
        return source_ids.original(hh_table, person_hh_id)

    def top_share(net, age, weight, household, before, after):
        lifts = endpoint._household_net_lifts(age, weight, household, before, after)
        seen["lifting"] = int((lifts > 0).sum())
        seen["apart"] = top_share.original(
            net, age, weight, seen["household"], before, after
        )
        return top_share.original(net, age, weight, household, before, after)

    source_ids.original = endpoint._source_household_ids
    top_share.original = endpoint._top_household_share
    patched = {
        "_source_household_ids": source_ids,
        "_top_household_share": top_share,
        "_state_slice_path": lambda _: path,
        # No Modal volume, result store or progress feed outside Modal.
        "_baseline_for": lambda s, y, d, log=print: endpoint._compute_baseline(s, y, d),
        "_result_store_put": lambda *_: None,
        "_progress_put": lambda *_: None,
    }
    originals = {name: getattr(endpoint, name) for name in patched}
    try:
        vars(endpoint).update(patched)
        report = endpoint.compute_economy.local(
            {
                "reform": REFORM,
                "year": YEAR,
                "state": state,
                "region": "us",
                "dependent_exemption_reform": None,
            }
        )
    finally:
        vars(endpoint).update(originals)
    poverty = report["poverty"]
    # The report skips the share when no children are lifted on net, and goes
    # on without it if the lookup fails. A measurement can't use either.
    if poverty["top_household_share"] is None:
        raise RuntimeError(f"{state}: the report has no top_household_share")
    row = {
        "state": state,
        "children_lifted": poverty["children_lifted"],
        "children_entering": poverty["children_entering"],
        "top_household_share": poverty["top_household_share"],
        "top_share_counting_copies_apart": seen["apart"],
        "sampled_households_lifting": seen["lifting"],
        "households": seen["households"],
        "copies": seen["copies"],
    }
    return row, report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True, type=Path, help="a folder to create")
    parser.add_argument("states", nargs="+")
    args = parser.parse_args()
    args.out.mkdir(parents=True)  # an existing folder may hold another run
    endpoint = load_script("modal_cpid_endpoint")
    path = hf_hub_download(
        endpoint.MICROCOSM_REPO,
        endpoint.MICROCOSM_FILE,
        repo_type="dataset",
        revision=endpoint.MICROCOSM_HF_REVISION,
    )
    fips = load_script("build_populace_state_slices").STATE_FIPS
    with tempfile.TemporaryDirectory() as slices:
        run(endpoint, cut_slices(path, args.states, fips, Path(slices)), args.out)


def run(endpoint, paths, out):
    from importlib.metadata import version

    for state, path in paths.items():
        t = time.perf_counter()
        row, report = measure(endpoint, state, path)
        row |= {
            "year": YEAR,
            "policyengine_us": version("policyengine-us"),
            "dataset_release": endpoint.MICROCOSM_RELEASE,
            "run_date_utc": time.strftime("%Y-%m-%d", time.gmtime()),
        }
        (out / f"{state}.json").write_text(json.dumps(row, indent=1) + "\n")
        (out / f"{state}-report.json").write_text(json.dumps(report) + "\n")
        Path(path).unlink()
        print(json.dumps(row), f"{time.perf_counter() - t:.0f}s", flush=True)


if __name__ == "__main__":
    main()
