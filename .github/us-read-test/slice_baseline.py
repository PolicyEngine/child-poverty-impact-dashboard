"""Test-only (branches us-read-*, never merged): the dashboard's current-law
baseline for one state and year, computed on a slice file the way the live
backend computes it.

It runs the endpoint's own code from scripts/modal_cpid_endpoint.py, unchanged:
_load_slice (blank parent_1_id/parent_2_id filled with 0 in memory),
_compute_baseline (what warm_baseline and compute_economy's cache miss run)
with _baseline_total_names, and compute_economy's _rate for the poverty
fields. The endpoint module imports the modal package at the top, which is
not one of the backend's pins, so the functions' source is taken from the
file with ast and executed as written; no Modal object is created or called.

    python .github/us-read-test/slice_baseline.py SLICE.h5 IN 2026 out.json
"""

import ast
import hashlib
import json
import platform
import resource
import sys
import time
from importlib.metadata import version
from pathlib import Path

import numpy as np

ENDPOINT = Path(__file__).resolve().parents[2] / "scripts" / "modal_cpid_endpoint.py"
FUNCS = {"_load_slice", "_compute_baseline", "_baseline_total_names", "_state_extra_credits"}
CONSTS = {"BASELINE_TOTALS", "STATE_EXTRA_CREDITS"}


def endpoint_namespace() -> dict:
    tree = ast.parse(ENDPOINT.read_text(), filename=str(ENDPOINT))
    body, rate = [], None
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name in FUNCS:
            body.append(node)
        elif isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Name) and t.id in CONSTS for t in node.targets
        ):
            body.append(node)
        elif isinstance(node, ast.FunctionDef) and node.name == "compute_economy":
            for sub in ast.walk(node):
                if isinstance(sub, ast.FunctionDef) and sub.name == "_rate":
                    rate = sub
    found = {n.name for n in body if isinstance(n, ast.FunctionDef)}
    if found != FUNCS or rate is None:
        raise SystemExit(f"endpoint functions not found: {FUNCS - found}, _rate={rate}")
    # _rate reads person_weight from compute_economy's scope; here it is a
    # global of this namespace, set before the call.
    body.append(rate)
    ns: dict = {}
    exec(compile(ast.Module(body=body, type_ignores=[]), str(ENDPOINT), "exec"), ns)
    return ns


def peak_rss_gib() -> float:
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024**2


def main() -> int:
    slice_path, state, year, out = sys.argv[1], sys.argv[2].upper(), int(sys.argv[3]), sys.argv[4]
    t0 = time.perf_counter()
    digest = hashlib.sha256()
    with open(slice_path, "rb") as fh:
        for block in iter(lambda: fh.read(8 * 1024 * 1024), b""):
            digest.update(block)
    ns = endpoint_namespace()
    factory = ns["_load_slice"](slice_path)
    t_load = time.perf_counter()
    bl = ns["_compute_baseline"](state, year, factory)
    t_sim = time.perf_counter()

    # compute_economy's poverty block, baseline side.
    age_arr = bl["age"]
    ns["person_weight"] = bl["person_weight"]
    pov_bl_arr = bl["in_poverty"].astype(bool)
    deep_bl_arr = bl["in_deep_poverty"].astype(bool)
    all_mask = np.ones_like(age_arr, dtype=bool)
    child_mask = age_arr < 18
    young_child_mask = age_arr < 4
    _rate = ns["_rate"]
    pw = bl["person_weight"]
    result = {
        "state": state,
        "year": year,
        "slice": slice_path,
        "slice_sha256": digest.hexdigest(),
        "slice_bytes": Path(slice_path).stat().st_size,
        "poverty": {
            "overall_baseline_rate": _rate(pov_bl_arr, all_mask),
            "child_baseline_rate": _rate(pov_bl_arr, child_mask),
            "young_child_baseline_rate": _rate(pov_bl_arr, young_child_mask),
            "deep_child_baseline_rate": _rate(deep_bl_arr, child_mask),
        },
        "totals": {
            str(n): (None if np.isnan(v) else float(v))
            for n, v in zip(bl["total_names"], bl["total_values"])
        },
        "counts": {
            "households": int(bl["hh_id"].size),
            "persons": int(age_arr.size),
            "weighted_households": float(bl["hh_weight"].sum()),
            "weighted_persons": float(pw.sum()),
            "weighted_children": float(pw[child_mask].sum()),
            "weighted_young_children": float(pw[young_child_mask].sum()),
            "weighted_net_income": float((bl["hh_net_income"] * bl["hh_weight"]).sum()),
        },
        "seconds": {
            "load_slice": round(t_load - t0, 1),
            "compute_baseline": round(t_sim - t_load, 1),
            "total": round(time.perf_counter() - t0, 1),
        },
        "peak_rss_gib": round(peak_rss_gib(), 3),
        "versions": {
            "python": platform.python_version(),
            **{
                p: version(p)
                for p in ("policyengine-us", "policyengine-core", "spm-calculator", "numpy", "pandas", "tables")
            },
        },
        "endpoint_source_sha256": hashlib.sha256(ENDPOINT.read_bytes()).hexdigest(),
    }
    Path(out).write_text(json.dumps(result, indent=1))
    print(json.dumps(result, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
