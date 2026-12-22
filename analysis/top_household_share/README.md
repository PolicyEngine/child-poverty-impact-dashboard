# Largest household share by state

How much of each state's child poverty result rests on one sampled household,
for issue #130. The reform is $2,000 for each child under 4 in 2026, the
allowance that issue uses.

| | |
|---|---|
| Model | policyengine-us 2.147.3 |
| Data | `populace-us-2024-buildo-acs-local-766b7c7-20261017T030317Z` |
| Run | 2026-12-22 (UTC), [GitHub Actions run 51060701582](https://github.com/PolicyEngine/child-poverty-impact-dashboard/actions/runs/51060701582) |

## Results

One sampled household accounts for more than half of the net children lifted in
25 of 51 states (counting DC). The dashboard's note would show in 24 of them:
Alaska's count rounds to zero, so it gets no note. Of the 40 states where the
allowance lifts at least 1,000 children, 16 would show it. The median share is
49.6%. The median number of sampled households with children lifted on net is
20.

`results.csv` has a row for each state:

- `top_household_share`: what the dashboard's backend returns.
- `top_share_counting_copies_apart`: the same share if each copy of a sampled
  household counted as its own household.
- `sampled_households_lifting`: sampled households with children lifted on net.
- `households`, `copies`: rows in the state's slice, and how many of them repeat
  a sampled household.

The dataset holds 9,963 CPS households twice, once as sampled and once with
imputed tax detail. Counting the copies apart would hide Nevada's flag (43.6%
apart, 87.0% together). New Hampshire goes from 56.9% to 94.3%, and Washington
from 51.2% to 82.2%.

Two open issues affect this data release: PolicyEngine/microcosm#2105 (some
tax-return income sits on dependents) and PolicyEngine/microcosm#2134 (taxable
SEP withdrawals). Their effect on these shares hasn't been measured, so measure
again when the backend moves to a newer release.

## Method

`measure.py` cuts each state's rows from the public national file and runs
`compute_economy` from `scripts/modal_cpid_endpoint.py` on them. For Wyoming,
Indiana and Illinois, all 858 values in the reports matched the live backend's
on 2026-12-22 exactly.

`measure.py` stops if a report comes back without a share. It cuts the slices in
a temporary folder and writes only the JSON files to `--out`, a folder it
creates.

These shares describe one reform. Another reform can have a different largest
household in the same state.

## Run it

In Python 3.11 with the backend's pins, plus `tables` and `modal` (no Modal
account needed). It downloads the national file, 9.8 GB, from Hugging Face:

```bash
python analysis/top_household_share/measure.py --out out WY IN IL
python analysis/top_household_share/summarize.py out   # needs all 51 states
```
