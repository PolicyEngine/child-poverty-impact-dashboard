"""Combine measure.py's state files into results.csv and print the summary.

    python analysis/top_household_share/summarize.py DIR_WITH_STATE_JSON
"""

import csv
import json
import statistics
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
STAMP = ("year", "policyengine_us", "dataset_release", "run_date_utc")


def main(folder):
    rows = sorted(
        (json.loads(p.read_text()) for p in Path(folder).rglob("??.json")),
        key=lambda r: r["state"],
    )
    if len(rows) != 51 or len({r["state"] for r in rows}) != 51:
        raise SystemExit(f"expected 51 states, found {len(rows)}")
    if len({tuple(r[k] for k in STAMP[:3]) for r in rows}) != 1:
        raise SystemExit("state files come from different models, data or years")
    with open(HERE / "results.csv", "w", newline="") as f:
        out = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        out.writeheader()
        out.writerows(rows)

    def net(r):
        return r["children_lifted"] - r["children_entering"]

    def flagged(key="top_household_share", at_least=0):
        return [r["state"] for r in rows if (r[key] or 0) > 0.5 and net(r) >= at_least]

    shares = [r["top_household_share"] for r in rows if r["top_household_share"] is not None]
    print(json.dumps({
        **{k: rows[0][k] for k in STAMP[:3]},
        "run_dates_utc": sorted({r["run_date_utc"] for r in rows}),
        "net_children_lifted_51_states": round(sum(map(net, rows))),
        "median_top_household_share": round(statistics.median(shares), 4),
        "states_without_a_share": [r["state"] for r in rows if r["top_household_share"] is None],
        "median_sampled_households_lifting": statistics.median(r["sampled_households_lifting"] for r in rows),
        "states_flagged": flagged(),
        "states_flagged_counting_copies_apart": flagged("top_share_counting_copies_apart"),
        "states_lifting_1000_or_more": sum(net(r) >= 1000 for r in rows),
        "flagged_among_those": flagged(at_least=1000),
    }, indent=1))


if __name__ == "__main__":
    main(sys.argv[1])
