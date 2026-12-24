"""One state's child SPM poverty rate, how noisy the file makes it, and which
records it rests on.

    python noise_state.py SLICE.h5 ST YEAR OUT.json

The rate comes from the dashboard's own baseline code (audit_state.py's
endpoint path), so it equals what the dashboard would show for that year.

- se_household: linearized standard error of the weighted rate, each sample
  household an independent draw with its final weight held fixed.
- se_source: the same with every household copied from one source household
  (household_source_id within household_spine) as one cluster. Copies share
  their income and family, so this is the fairer of the two.
- moe90 = 1.645 x se_source, the confidence level Census uses for its
  published state margins. It leaves out imputation and calibration error.
- poor_child_kish: effective number of households behind the poor children,
  (sum W)^2 / sum W^2 with W = a household's weighted poor children.
- by_spine: the same for each household_spine value.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))


def _kish(w: np.ndarray) -> float:
    total = float(w.sum())
    return 0.0 if total == 0 else total**2 / float((w**2).sum())


def _se(resid: np.ndarray, denom: float) -> float | None:
    n = len(resid)
    if n < 2 or denom == 0:
        return None
    return float(np.sqrt(n / (n - 1) * (resid**2).sum()) / denom)


def child_poverty_noise(households: pd.DataFrame) -> dict:
    """households: one row each, with kids and poor (weighted children and
    weighted poor children), source and spine."""
    kids, poor = float(households["kids"].sum()), float(households["poor"].sum())
    if kids == 0:
        return {"children": 0.0}
    rate = poor / kids
    resid = households["poor"] - rate * households["kids"]
    by_source = resid.groupby([households["spine"], households["source"]]).sum()
    with_poor = households[households["poor"] > 0]
    source_poor = with_poor.groupby(["spine", "source"])["poor"].sum()
    se_source = _se(by_source.to_numpy(), kids)
    top = np.sort(source_poor.to_numpy())[::-1]
    return {
        "rate": 100 * rate,
        "children": kids,
        "poor_children": poor,
        "households_with_children": int((households["kids"] > 0).sum()),
        "households_with_poor_children": int(len(with_poor)),
        "sources_with_poor_children": int(len(source_poor)),
        "poor_child_kish": _kish(with_poor["poor"].to_numpy()),
        "poor_child_source_kish": _kish(source_poor.to_numpy()),
        "top5_source_share": float(top[:5].sum() / poor) if poor else None,
        "se_household": None if (s := _se(resid.to_numpy(), kids)) is None else 100 * s,
        "se_source": None if se_source is None else 100 * se_source,
        "moe90": None if se_source is None else 164.5 * se_source,
    }


def household_frame(person_hh, age, person_weight, in_poverty, table: pd.DataFrame) -> pd.DataFrame:
    child = np.asarray(age) < 18
    w = np.asarray(person_weight, dtype=float)
    poor = np.asarray(in_poverty).astype(bool)
    people = pd.DataFrame({
        "household_id": np.asarray(person_hh).astype("int64"),
        "kids": np.where(child, w, 0.0),
        "poor": np.where(child & poor, w, 0.0),
    })
    out = people.groupby("household_id")[["kids", "poor"]].sum()
    info = table.set_index(table["household_id"].astype("int64"))
    out["spine"] = info["household_spine"].astype(str).reindex(out.index)
    out["source"] = info["household_source_id"].astype(str).reindex(out.index)
    if out[["spine", "source"]].isna().any().any():
        raise ValueError("a household has no spine or source id")
    return out.reset_index()


def main(argv: list) -> int:
    import audit_state as audit

    slice_path, state, year, out = argv[0], argv[1].upper(), int(argv[2]), argv[3]
    t0 = time.perf_counter()
    ns, _ = audit._endpoint_ns()
    import policyengine_us

    captured = []
    original = policyengine_us.Microsimulation

    def recording(*args, **kwargs):
        captured.append(original(*args, **kwargs))
        return captured[-1]

    policyengine_us.Microsimulation = recording
    try:
        bl = ns["_compute_baseline"](state, year, ns["_load_slice"](slice_path))
    finally:
        policyengine_us.Microsimulation = original
    if len(captured) != 1:
        raise RuntimeError(f"expected one simulation, saw {len(captured)}")
    person_hh = np.asarray(captured[0].calculate("person_household_id", period=year))
    if len(person_hh) != len(bl["age"]):
        raise RuntimeError("person arrays differ in length")
    ns["person_weight"] = bl["person_weight"]
    endpoint = audit._poverty_block(bl, ns["_rate"])
    with pd.HDFStore(slice_path, "r") as store:
        table = store["household"][["household_id", "household_spine", "household_source_id"]]
    frame = household_frame(person_hh, bl["age"], bl["person_weight"], bl["in_poverty"], table)
    result = {
        "state": state, "year": year, "slice": slice_path,
        "slice_sha256": audit._sha256(slice_path), "versions": audit._versions(),
        **endpoint,
        "child": child_poverty_noise(frame),
        "by_spine": {str(k): child_poverty_noise(g) for k, g in frame.groupby("spine")},
        "seconds": round(time.perf_counter() - t0, 1), "peak_rss_gib": audit._peak_rss_gib(),
    }
    gap = abs(result["child"]["rate"] - endpoint["poverty"]["child_baseline_rate"])
    if gap > 1e-3:
        raise RuntimeError(f"rate differs from the endpoint's by {gap}")
    result["status"] = "ok"
    audit._write(out, result)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
