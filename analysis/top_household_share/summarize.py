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

    def above_half(key="top_household_share"):
        return [r for r in rows if r[key] > 0.5]

    # The dashboard shows the note unless the count of children rounds to zero.
    # JavaScript rounds 0.5 up to 1, and Python rounds it to 0.
    noted = [r for r in above_half() if net(r) >= 0.5]
    print(json.dumps({
        **{k: rows[0][k] for k in STAMP[:3]},
        "run_dates_utc": sorted({r["run_date_utc"] for r in rows}),
        "net_children_lifted_51_states": round(sum(map(net, rows))),
        "median_top_household_share": round(statistics.median(r["top_household_share"] for r in rows), 4),
        "median_sampled_households_lifting": statistics.median(r["sampled_households_lifting"] for r in rows),
        "states_above_half": [r["state"] for r in above_half()],
        "states_above_half_counting_copies_apart": [
            r["state"] for r in above_half("top_share_counting_copies_apart")
        ],
        "states_with_the_note": [r["state"] for r in noted],
        "states_lifting_1000_or_more": sum(net(r) >= 1000 for r in rows),
        "with_the_note_among_those": sum(net(r) >= 1000 for r in noted),
    }, indent=1))


if __name__ == "__main__":
    main(sys.argv[1])
