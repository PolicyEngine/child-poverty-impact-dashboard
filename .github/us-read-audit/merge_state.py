"""Test-only (branches us-read-*, never merged): merge one state's step
outputs into the state's single JSON. Standard library only.

    python merge_state.py ST RESULTS_DIR MEASURE_DIR OUT.json

Reads RESULTS_DIR/*.json (one per audit step), MEASURE_DIR/*.time<n>.txt
(/usr/bin/time -v), MEASURE_DIR/*.mem<n>.txt (the 20 s memory trace),
MEASURE_DIR/pip-freeze-*.txt and MEASURE_DIR/machine.txt, and the step
outcomes in $STEPS_JSON (the workflow's toJSON(steps)).
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

#: Result file stem -> question it answers.
EXPECTED = {
    "slices": "slice integrity (sha256 against the slicer's report)",
    "a_oct_2147": "A: October 2026 baseline under 2.147.3 (endpoint code)",
    "a_dec_2147": "A/B: December 2026 baseline under 2.147.3 (endpoint code)",
    "b_dec_2180": "B: December 2026 baseline under 2.180.7",
    "c_sweep_2024": "C: adoption sweep, December 2024, 2.147.3",
    "d_sweep_2026": "D: adoption sweep, December 2026, 2.147.3 (the concentration check's reference)",
    "d_concentration": "D: concentration_state, December, 2.147.3",
    "e_verify": "E: verify_slice, December",
}
OPTIONAL = {
    "b_dec_2180_core34919": "B check: 2.180.7 with policyengine-core 3.49.19",
    "plain_dec_2147": "B method check: plain Microsimulation, December, 2.147.3",
}


def _time_file(path: Path) -> dict:
    out = {}
    for line in path.read_text(errors="replace").splitlines():
        line = line.strip()
        if line.startswith("Maximum resident set size"):
            kb = int(line.split(":")[-1].strip())
            out["max_rss_kb"] = kb
            out["max_rss_gib"] = round(kb / 1048576, 3)
        elif line.startswith("Elapsed (wall clock)"):
            out["wall"] = line.split(": ", 1)[-1].strip()
        elif line.startswith("Exit status"):
            out["exit_status"] = int(line.split(":")[-1].strip())
        elif line.startswith("Command terminated by signal"):
            out["signal"] = line
    return out


def _mem_file(path: Path) -> dict:
    swaps, used = [], []
    for line in path.read_text(errors="replace").splitlines():
        m = re.search(r"swap_used_mb=(\d+)", line)
        if m:
            swaps.append(int(m.group(1)))
        m = re.search(r"used_mb=(\d+)", line)
        if m:
            used.append(int(m.group(1)))
    return {
        "samples": len(swaps),
        "peak_swap_used_mb": max(swaps) if swaps else None,
        "peak_ram_used_mb": max(used) if used else None,
    }


def main() -> int:
    state, results_dir, measure_dir, out = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4])
    doc: dict = {
        "state": state,
        "run": {
            "repository": os.environ.get("GITHUB_REPOSITORY"),
            "run_id": os.environ.get("GITHUB_RUN_ID"),
            "run_attempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
            "sha": os.environ.get("GITHUB_SHA"),
            "ref": os.environ.get("GITHUB_REF_NAME"),
            "job": os.environ.get("GITHUB_JOB"),
        },
        "questions": {**EXPECTED, **OPTIONAL},
        "results": {},
        "missing": [],
        "result_errors": {},
    }
    for stem in (*EXPECTED, *OPTIONAL):
        p = results_dir / f"{stem}.json"
        if p.exists():
            try:
                doc["results"][stem] = json.loads(p.read_text())
            except Exception as exc:
                doc["result_errors"][stem] = f"{type(exc).__name__}: {exc}"
        elif stem in EXPECTED:
            doc["missing"].append(stem)
    measure: dict = {}
    for p in sorted(measure_dir.glob("*.time*.txt")):
        label, _, n = p.name.rpartition(".time")
        n = n.split(".")[0]
        entry = _time_file(p)
        mem = measure_dir / f"{label}.mem{n}.txt"
        if mem.exists():
            entry.update(_mem_file(mem))
        measure.setdefault(label, {})[f"attempt{n}"] = entry
    doc["measure"] = measure
    doc["pip_freeze"] = {
        p.stem.replace("pip-freeze-", ""): p.read_text().splitlines()
        for p in sorted(measure_dir.glob("pip-freeze-*.txt"))
    }
    machine = measure_dir / "machine.txt"
    doc["machine"] = machine.read_text(errors="replace").splitlines() if machine.exists() else None
    try:
        steps = json.loads(os.environ.get("STEPS_JSON") or "{}")
        doc["steps"] = {k: {"outcome": v.get("outcome"), "conclusion": v.get("conclusion")} for k, v in steps.items()}
    except Exception as exc:
        doc["steps"] = {"error": str(exc)}
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, indent=1, default=str))
    print(f"{state}: results {sorted(doc['results'])}; missing {doc['missing']}; errors {doc['result_errors']}")
    for label, attempts in measure.items():
        for a, e in attempts.items():
            print(f"  {label} {a}: rss {e.get('max_rss_gib')} GiB, wall {e.get('wall')}, "
                  f"exit {e.get('exit_status')}, peak swap {e.get('peak_swap_used_mb')} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
