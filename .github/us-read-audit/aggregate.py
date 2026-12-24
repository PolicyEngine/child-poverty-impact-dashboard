"""Test-only (branches us-read-*, never merged): assemble the per-state audit
outputs into the files the dashboard's own tools read. Standard library only.

    python aggregate.py JSON_DIR OUTPUT_DIR LABEL

From JSON_DIR/<ST>.json (merge_state.py) it writes, in OUTPUT_DIR
(analysis/state_audit/output):
- state_audit_<LABEL>_2024_raw.json: the sweep's audit_state rows at 2024
  (what sweep_jobs.py collect writes), for census_age_fit.py;
- state_audit_<LABEL>_2026_raw.json: the same at 2026, the reference
  weight_concentration_summary.py --audit-label checks against;
- weight_concentration_<LABEL>.json: concentration_state rows (what
  collect-concentration writes), for weight_concentration_summary.py.
Rows keep the tools' state order. A state with no row is left out, so the
tools refuse rather than fill it.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

STATES = [
    "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL",
    "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME",
    "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH",
    "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
    "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]


def _strip(row: dict) -> dict:
    return {k: v for k, v in row.items() if k != "_meta"}


def main() -> int:
    json_dir, out_dir, label = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
    docs = {}
    for st in STATES:
        p = json_dir / f"{st}.json"
        if p.exists():
            docs[st] = json.loads(p.read_text())
    files = {
        f"state_audit_{label}_2024_raw.json": "c_sweep_2024",
        f"state_audit_{label}_2026_raw.json": "d_sweep_2026",
        f"weight_concentration_{label}.json": "d_concentration",
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    for name, key in files.items():
        rows = [_strip(docs[st]["results"][key]) for st in STATES if st in docs and key in docs[st]["results"]]
        absent = [st for st in STATES if not (st in docs and key in docs[st]["results"])]
        not_ok = [r["state"] for r in rows if r.get("status") != "ok"]
        (out_dir / name).write_text(json.dumps(rows, indent=1))
        print(f"{name}: {len(rows)} rows; absent {absent}; status not ok {not_ok}")
    print(f"per-state JSON files: {len(docs)} of 51; absent {[s for s in STATES if s not in docs]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
