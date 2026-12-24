"""Test-only (branches us-read-*, never merged): run the backend's own report
code on one state's slice, without Modal.

    python report_state.py warm   ST YEAR OUT.json
    python report_state.py report ST PAYLOAD.json OUT.json

It imports scripts/modal_cpid_endpoint.py whole, with a stand-in modal package
whose decorators return the function unchanged, and calls warm_baseline or
compute_economy as Modal would. Slices are read from the backend's own path
(/slices/<SLICE_TAG>/ST.h5) and baselines go to /baseline/<CPID_BUILD_REV>/.
"""

import ast
import json
import os
import resource
import sys
import time
from importlib.metadata import version
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(Path(__file__).resolve().parent / "stub"), str(REPO / "scripts")]


class LocalVolume:
    """/baseline is a plain folder here, so there is nothing to sync."""

    def reload(self):
        pass

    def commit(self):
        pass


def build_rev() -> str:
    for node in ast.walk(ast.parse((REPO / "scripts/modal_cpid_endpoint.py").read_text())):
        if isinstance(node, ast.Dict):
            for key, value in zip(node.keys, node.values):
                if isinstance(key, ast.Constant) and key.value == "CPID_BUILD_REV":
                    return ast.literal_eval(value)
    raise SystemExit("CPID_BUILD_REV not found")


def main(argv: list) -> int:
    os.environ["CPID_BUILD_REV"] = build_rev()
    import modal

    assert modal.STUB
    import modal_cpid_endpoint as endpoint

    endpoint.baseline_volume = LocalVolume()
    endpoint.results_cache = {}
    kind, state, arg, out = argv
    t0 = time.perf_counter()
    if kind == "warm":
        import numpy as np

        year = int(arg)
        info = endpoint.warm_baseline(state, year)
        with np.load(endpoint._baseline_path(state, year), allow_pickle=False) as z:
            child = z["age"] < 18
            w = z["person_weight"].astype(float)
            result = {
                "info": info,
                "children": float(w[child].sum()),
                "poor_children": float(w[child & z["in_poverty"]].sum()),
                "totals": dict(zip(z["total_names"].tolist(), z["total_values"].tolist())),
            }
    else:
        payload = json.loads(Path(arg).read_text())
        payload["state"] = state
        result = {"payload": payload, "result": endpoint.compute_economy(payload)}
    result.update(
        kind=kind, state=state, build_rev=os.environ["CPID_BUILD_REV"],
        slice_path=endpoint._state_slice_path(state),
        versions={p: version(p) for p in (
            "policyengine-us", "policyengine-core", "spm-calculator", "pandas", "numpy")},
        seconds=round(time.perf_counter() - t0, 1),
        peak_rss_gib=round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024**2, 3),
    )
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    Path(out).write_text(json.dumps(result, indent=1, default=float))
    print(f"{kind} {state} {arg}: {result['seconds']}s", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
