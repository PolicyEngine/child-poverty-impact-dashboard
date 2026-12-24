"""Test-only (branches us-read-*, never merged): collate one slicing job's
passes. Standard library only.

    python passes_report.py MEASURE_DIR PREFIX [MANIFEST.json]

Reads MEASURE_DIR/PREFIX-pass-<k>.json (scripts/slice_states_streaming.py
reports) and MEASURE_DIR/PREFIX-pass-<k>.time1.txt (/usr/bin/time -v), checks
that the passes wrote all 51 states exactly once and that every pass saw the
same national file, and writes MEASURE_DIR/PREFIX-passes.json. With a
manifest (the tracker's October slice manifest), it also compares each
state's households and bytes with it.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

STATES = (
    "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS "
    "MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY"
).split()


def _time(path: Path) -> dict:
    out = {}
    if not path.exists():
        return out
    for line in path.read_text(errors="replace").splitlines():
        line = line.strip()
        if line.startswith("Maximum resident set size"):
            out["max_rss_gib"] = round(int(line.split(":")[-1]) / 1048576, 3)
        elif line.startswith("Elapsed (wall clock)"):
            out["wall"] = line.split(": ", 1)[-1].strip()
        elif line.startswith("Exit status"):
            out["exit_status"] = int(line.split(":")[-1])
    return out


def main() -> int:
    measure, prefix = Path(sys.argv[1]), sys.argv[2]
    manifest = json.loads(Path(sys.argv[3]).read_text())["slices"] if len(sys.argv) > 3 else None
    passes, states, problems = [], {}, []
    national = set()
    for p in sorted(measure.glob(f"{prefix}-pass-*.json"), key=lambda q: int(re.findall(r"\d+", q.stem)[-1])):
        k = int(re.findall(r"\d+", p.stem)[-1])
        r = json.loads(p.read_text())
        t = _time(measure / f"{prefix}-pass-{k}.time1.txt")
        persons = sum(s["persons"] for s in r["states"].values())
        passes.append({
            "pass": k,
            "states": sorted(r["states"]),
            "persons": persons,
            "households": sum(s["households"] for s in r["states"].values()),
            "peak_rss_gib_time": t.get("max_rss_gib"),
            "peak_rss_gib_report": r.get("peak_rss_gib"),
            "seconds_report": r.get("seconds"),
            "wall_time": t.get("wall"),
            "exit_status": t.get("exit_status"),
        })
        national.add((r["coverage"]["households_national"], r["persons_national"]))
        if r["coverage"]["households_in_51_states"] != r["coverage"]["households_national"]:
            problems.append(f"pass {k}: coverage {r['coverage']['households_in_51_states']} of {r['coverage']['households_national']}")
        for st, s in r["states"].items():
            if st in states:
                problems.append(f"{st} written twice")
            states[st] = {**s, "pass": k}
    missing = [s for s in STATES if s not in states]
    if missing:
        problems.append(f"states not written: {missing}")
    if len(national) > 1:
        problems.append(f"passes saw different national files: {national}")
    report = {
        "prefix": prefix,
        "passes": passes,
        "states": states,
        "national": sorted(national),
        "problems": problems,
        "max_pass_persons": max((p["persons"] for p in passes), default=None),
        "max_pass_rss_gib": max((p["peak_rss_gib_time"] or 0 for p in passes), default=None),
    }
    if manifest is not None:
        cmp = {}
        for st in STATES:
            if st in states and st in manifest:
                m = manifest[st]
                cmp[st] = {
                    "households_equal": states[st]["households"] == m["households"],
                    "bytes_diff": states[st]["bytes"] - m["bytes"],
                    "sha256_equal": states[st]["sha256"] == m["sha256"],
                }
        report["manifest_compare"] = cmp
        report["manifest_households_equal_all"] = all(c["households_equal"] for c in cmp.values()) and len(cmp) == 51
    (measure / f"{prefix}-passes.json").write_text(json.dumps(report, indent=1))
    for p in passes:
        print(f"PASS {prefix} {p['pass']}: {len(p['states'])} states, {p['persons']:,} persons, "
              f"peak {p['peak_rss_gib_time']} GiB, wall {p['wall_time']}, exit {p['exit_status']}")
    print(f"{prefix}: {len(states)} states written; problems: {problems or 'none'}")
    if manifest is not None:
        print(f"{prefix}: households equal the manifest in all 51 states: {report['manifest_households_equal_all']}; "
              f"bytes differences: {sorted(set(c['bytes_diff'] for c in report['manifest_compare'].values()))}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
