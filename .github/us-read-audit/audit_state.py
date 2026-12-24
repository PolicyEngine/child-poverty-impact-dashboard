"""Test-only (branches us-read-*, never merged): one state's audit steps for
the child poverty dashboard's switch to the December ACS-local file.

Each subcommand runs in its own process (one engine environment each) and
writes one JSON file:

    endpoint SLICE ST YEAR OUT [--fallback-plain]
        The live backend's baseline (scripts/modal_cpid_endpoint.py:
        _load_slice, _compute_baseline, compute_economy's _rate), run unchanged
        through .github/us-read-test/slice_baseline.py's ast loader. The
        simulation _compute_baseline builds is kept (policyengine_us.
        Microsimulation is wrapped to record the instance, nothing else), and
        marketplace_net_premium and aca_ptc are then read from it: household
        totals map_to="household" times household weight, as the endpoint
        sums its totals, and the tax-unit MicroSeries sum as a check. With
        --fallback-plain, an endpoint failure falls back to `plain`.
    plain SLICE ST YEAR OUT
        The same fields from a plain Microsimulation (dataset from the
        endpoint's _load_slice), for the method check.
    sweep ST YEAR TAG OUT
        analysis/state_audit/state_audit_sweep_modal.py audit_state, its body
        unchanged, on /slices/TAG/ST.h5.
    concentration ST TAG OUT
        analysis/state_audit/census_age_reweight_modal.py concentration_state,
        its body unchanged, with the module's own Census groups for ST.
    verify ST TAG OUT
        scripts/build_populace_state_slices.py verify_slice, its body
        unchanged, with the module's SLICE_TAG set to TAG.

The three repo modules import modal at the top and wrap their functions in
@app.function; stub/modal.py stands in for it (no Modal package, no calls).
"""

from __future__ import annotations

import hashlib
import importlib
import json
import math
import platform
import resource
import sys
import time
import traceback
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
STUB = HERE / "stub"
PACKAGES = (
    "policyengine-us",
    "policyengine-core",
    "spm-calculator",
    "microdf-python",
    "numpy",
    "pandas",
    "tables",
)
#: The five tax-unit inputs in the December file that policyengine-us 2.147.3
#: does not define (engine-check/RESULT.md), plus the two ACA variables the
#: audit reads.
ACA_NAMES = (
    "aca_take_up_draw",
    "aca_take_up_reference_coshare",
    "aca_take_up_reference_net_premium_share",
    "aca_take_up_reference_probability",
    "takes_up_unsubsidized_aca_marketplace",
    "takes_up_aca_if_eligible",
    "marketplace_net_premium",
)
EXTRA_TOTALS = ("marketplace_net_premium", "aca_ptc")


def _versions() -> dict:
    out = {"python": platform.python_version()}
    for p in PACKAGES:
        try:
            out[p] = version(p)
        except PackageNotFoundError:
            out[p] = None
    return out


def _peak_rss_gib() -> float:
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024**2, 3)


def _sha256(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(8 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _finite(v):
    if v is None:
        return None
    v = float(v)
    return v if math.isfinite(v) else None


def _write(out: str, result: dict) -> None:
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    Path(out).write_text(json.dumps(result, indent=1, default=str))
    print(json.dumps(result, indent=1, default=str)[:4000])


def _endpoint_ns() -> dict:
    sys.path.insert(0, str(REPO / ".github" / "us-read-test"))
    import slice_baseline  # noqa: E402  (test branch helper)

    return slice_baseline.endpoint_namespace(), slice_baseline.ENDPOINT


def _poverty_block(bl: dict, rate) -> dict:
    """compute_economy's baseline poverty fields, and the sums behind them."""
    import numpy as np

    age = bl["age"]
    pw = bl["person_weight"]
    pov = bl["in_poverty"].astype(bool)
    deep = bl["in_deep_poverty"].astype(bool)
    all_m = np.ones_like(age, dtype=bool)
    child = age < 18
    young = age < 4
    return {
        "poverty": {
            "overall_baseline_rate": rate(pov, all_m),
            "child_baseline_rate": rate(pov, child),
            "young_child_baseline_rate": rate(pov, young),
            "deep_child_baseline_rate": rate(deep, child),
        },
        "counts": {
            "households": int(bl["hh_id"].size),
            "persons": int(age.size),
            "weighted_households": float(bl["hh_weight"].sum()),
            "weighted_persons": float(pw.sum()),
            "weighted_children": float(pw[child].sum()),
            "weighted_poor_children": float((pw * (pov & child)).sum()),
            "weighted_deep_poor_children": float((pw * (deep & child)).sum()),
            "weighted_young_children": float(pw[young].sum()),
            "weighted_poor_young_children": float((pw * (pov & young)).sum()),
            "weighted_poor_persons": float((pw * pov).sum()),
            "weighted_net_income": float((bl["hh_net_income"] * bl["hh_weight"]).sum()),
        },
    }


def _extras(sim, year: int, hh_weight) -> dict:
    """ACA fields from the same simulation: household totals the endpoint's
    way (map_to household x household weight) and MicroSeries sums."""
    import numpy as np

    variables = sim.tax_benefit_system.variables
    out = {"defined": {n: (n in variables) for n in ACA_NAMES}, "totals": {}, "microseries": {}}
    for name in EXTRA_TOTALS:
        try:
            arr = np.asarray(sim.calculate(name, period=year, map_to="household"))
            out["totals"][name] = float((arr * hh_weight).sum())
        except Exception as exc:
            out["totals"][name] = None
            out.setdefault("errors", {})[name] = f"{type(exc).__name__}: {str(exc)[:200]}"
        try:
            ms = sim.calculate(name, period=year)
            out["microseries"][f"{name}_sum"] = float(ms.sum())
            out["microseries"][f"{name}_units_positive"] = float((ms > 0).sum())
        except Exception as exc:
            out.setdefault("errors", {})[f"{name}_microseries"] = f"{type(exc).__name__}: {str(exc)[:200]}"
    try:
        ms = sim.calculate("takes_up_aca_if_eligible", period=year)
        out["microseries"]["takes_up_aca_if_eligible_units"] = float(ms.sum())
    except Exception as exc:
        out.setdefault("errors", {})["takes_up_aca_if_eligible"] = f"{type(exc).__name__}: {str(exc)[:200]}"
    if "takes_up_unsubsidized_aca_marketplace" in variables:
        try:
            ms = sim.calculate("takes_up_unsubsidized_aca_marketplace", period=year)
            out["microseries"]["takes_up_unsubsidized_aca_marketplace_units"] = float(ms.sum())
        except Exception as exc:
            out.setdefault("errors", {})["takes_up_unsubsidized"] = f"{type(exc).__name__}: {str(exc)[:200]}"
    return out


def _plain_baseline(ns: dict, slice_path: str, state: str, year: int) -> tuple:
    """The endpoint's fields from a plain Microsimulation (the dataset comes
    from the endpoint's _load_slice, which only fills blank parent ids)."""
    import numpy as np
    from policyengine_us import Microsimulation

    factory = ns["_load_slice"](slice_path)
    sim = Microsimulation(dataset=factory())
    hh_weight = np.asarray(sim.calculate("household_weight", period=year))
    bl = {
        "hh_weight": hh_weight,
        "hh_id": np.asarray(sim.calculate("household_id", period=year)),
        "hh_net_income": np.asarray(sim.calculate("household_net_income", period=year)),
        "age": np.asarray(sim.calculate("age", period=year)),
        "person_weight": np.asarray(sim.calculate("person_weight", period=year)),
        "in_poverty": np.asarray(sim.calculate("in_poverty", period=year, map_to="person")).astype(bool),
        "in_deep_poverty": np.asarray(
            sim.calculate("in_deep_poverty", period=year, map_to="person")
        ).astype(bool),
    }
    totals = {}
    for name in ns["_baseline_total_names"](state):
        try:
            arr = np.asarray(sim.calculate(name, period=year, map_to="household"))
            totals[name] = float((arr * hh_weight).sum())
        except Exception:
            totals[name] = None
    return bl, totals, sim


def cmd_endpoint(slice_path: str, state: str, year: int, out: str, fallback_plain: bool, force_plain: bool = False) -> int:
    import numpy as np

    t0 = time.perf_counter()
    state = state.upper()
    ns, endpoint_path = _endpoint_ns()
    result = {
        "kind": "plain" if force_plain else "endpoint",
        "state": state,
        "year": year,
        "slice": slice_path,
        "slice_sha256": _sha256(slice_path),
        "slice_bytes": Path(slice_path).stat().st_size,
        "versions": _versions(),
        "endpoint_source_sha256": hashlib.sha256(Path(endpoint_path).read_bytes()).hexdigest(),
    }
    sim = None
    try:
        if force_plain:
            raise RuntimeError("plain method requested")
        import policyengine_us

        captured = []
        original = policyengine_us.Microsimulation

        def recording_microsimulation(*args, **kwargs):
            s = original(*args, **kwargs)
            captured.append(s)
            return s

        policyengine_us.Microsimulation = recording_microsimulation
        try:
            factory = ns["_load_slice"](slice_path)
            t_load = time.perf_counter()
            bl = ns["_compute_baseline"](state, year, factory)
            t_sim = time.perf_counter()
        finally:
            policyengine_us.Microsimulation = original
        if len(captured) != 1:
            raise RuntimeError(f"expected one simulation, saw {len(captured)}")
        sim = captured[0]
        totals = {
            str(n): (None if np.isnan(v) else float(v))
            for n, v in zip(bl["total_names"], bl["total_values"])
        }
        result["method"] = "endpoint"
        result["seconds"] = {"load_slice": round(t_load - t0, 1), "compute_baseline": round(t_sim - t_load, 1)}
    except Exception as exc:
        if not (fallback_plain or force_plain):
            raise
        if not force_plain:
            result["endpoint_error"] = f"{type(exc).__name__}: {str(exc)[:600]}"
            result["endpoint_traceback"] = traceback.format_exc()[-3000:]
        t_load = time.perf_counter()
        bl, totals, sim = _plain_baseline(ns, slice_path, state, year)
        result["method"] = "plain"
        result["seconds"] = {"plain": round(time.perf_counter() - t_load, 1)}
    ns["person_weight"] = bl["person_weight"]
    result.update(_poverty_block(bl, ns["_rate"]))
    result["totals"] = totals
    t_x = time.perf_counter()
    result["aca"] = _extras(sim, year, bl["hh_weight"])
    result["seconds"]["extras"] = round(time.perf_counter() - t_x, 1)
    result["seconds"]["total"] = round(time.perf_counter() - t0, 1)
    result["peak_rss_gib"] = _peak_rss_gib()
    result["status"] = "ok"
    _write(out, result)
    return 0


def _stub_import(module_dir: Path, name: str):
    sys.path.insert(0, str(module_dir))
    sys.path.insert(0, str(STUB))
    import modal  # the stub

    if not getattr(modal, "STUB", False):
        raise SystemExit(f"modal resolved to {modal.__file__}, not the stub")
    return importlib.import_module(name), modal.__file__


def cmd_sweep(state: str, year: int, tag: str, out: str) -> int:
    mod, stub_file = _stub_import(REPO / "analysis" / "state_audit", "state_audit_sweep_modal")
    t0 = time.perf_counter()
    r = mod.audit_state(state.upper(), int(year), tag)
    r["_meta"] = {
        "function": "state_audit_sweep_modal.audit_state",
        "modal_module": stub_file,
        "versions": _versions(),
        "slice_sha256": _sha256(f"/slices/{tag}/{state.upper()}.h5"),
        "seconds": round(time.perf_counter() - t0, 1),
        "peak_rss_gib": _peak_rss_gib(),
    }
    _write(out, r)
    return 0 if r.get("status") == "ok" else 1


def cmd_concentration(state: str, tag: str, out: str) -> int:
    mod, stub_file = _stub_import(REPO / "analysis" / "state_audit", "census_age_reweight_modal")
    census = mod._census_groups()[state.upper()]
    t0 = time.perf_counter()
    r = mod.concentration_state(state.upper(), tag, census)
    r["_meta"] = {
        "function": "census_age_reweight_modal.concentration_state",
        "modal_module": stub_file,
        "versions": _versions(),
        "census_groups": census,
        "slice_sha256": _sha256(f"/slices/{tag}/{state.upper()}.h5"),
        "seconds": round(time.perf_counter() - t0, 1),
        "peak_rss_gib": _peak_rss_gib(),
    }
    _write(out, r)
    return 0 if r.get("status") == "ok" else 1


def cmd_verify(state: str, tag: str, out: str) -> int:
    mod, stub_file = _stub_import(REPO / "scripts", "build_populace_state_slices")
    mod.SLICE_TAG = tag
    t0 = time.perf_counter()
    result = {"state": state.upper(), "slice_tag": tag}
    try:
        r = mod.verify_slice(state.upper())
        result["verify_slice"] = r
        checks = {
            "population_positive": (_finite(r.get("population")) or 0) > 0,
            "child_poverty_in_range": 0 <= (_finite(r.get("child_poverty_pct")) or -1) <= 100,
            "overall_poverty_in_range": 0 <= (_finite(r.get("overall_poverty_pct")) or -1) <= 100,
        }
        result["checks"] = checks
        result["pass"] = all(checks.values())
        result["status"] = "ok"
    except Exception as exc:
        result["pass"] = False
        result["status"] = "error"
        result["error"] = f"{type(exc).__name__}: {str(exc)[:600]}"
        result["traceback"] = traceback.format_exc()[-3000:]
    result["_meta"] = {
        "function": "build_populace_state_slices.verify_slice",
        "modal_module": stub_file,
        "versions": _versions(),
        "slice_sha256": _sha256(f"/slices/{tag}/{state.upper()}.h5"),
        "seconds": round(time.perf_counter() - t0, 1),
        "peak_rss_gib": _peak_rss_gib(),
    }
    _write(out, result)
    return 0 if result["pass"] else 1


def main(argv: list) -> int:
    if not argv:
        raise SystemExit(__doc__)
    cmd, args = argv[0], argv[1:]
    if cmd == "endpoint":
        flag = "--fallback-plain" in args
        args = [a for a in args if a != "--fallback-plain"]
        return cmd_endpoint(args[0], args[1], int(args[2]), args[3], flag)
    if cmd == "plain":
        return cmd_endpoint(args[0], args[1], int(args[2]), args[3], False, force_plain=True)
    if cmd == "sweep":
        return cmd_sweep(args[0], int(args[1]), args[2], args[3])
    if cmd == "concentration":
        return cmd_concentration(args[0], args[1], args[2])
    if cmd == "verify":
        return cmd_verify(args[0], args[1], args[2])
    raise SystemExit(f"unknown command {cmd}")


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
