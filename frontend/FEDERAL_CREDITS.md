# Custom federal credit parameters

The wizard and the reform builder share the defaults in
[lib/federal-credits.ts](lib/federal-credits.ts). The tables show the values
users see. An untouched control or a control returned to its default adds no
entry to the reform. Dollar amounts are annual unless otherwise specified.

All file references below use the PyPI wheel
`policyengine_us-2.147.3-py3-none-any.whl`
(SHA-256 `f5348133e94c64b3a3749d1640f7d4875dfe333f9763298e2e88511813002e2d`).
Line numbers start at 1. For a new model version, compare the numeric
defaults from `scripts/dump-default-anchors.ts` with the new parameter tree
and check the refundability flag separately.

## Child Tax Credit

Prefix each parameter with `gov.irs.credits.ctc.` and each file with
`policyengine_us/parameters/gov/irs/credits/ctc/`.

| Control | Parameter | UI → model unit | 2026 | 2027 | 2028 | Wheel file and lines |
|---|---|---|---:|---:|---:|---|
| Amount per child | `amount.base[0].amount` | USD | 2,200 | 2,300 | 2,300 | `amount/base.yaml` 4–13, 57–61 |
| Oldest eligible age | `amount.base[1].threshold` | Years → first excluded age | 16 → 17 | 16 → 17 | 16 → 17 | `amount/base.yaml` 45–49, 54–61 |
| Fully refundable (no earnings test) | `refundable.fully_refundable` | Switch → boolean | Off | Off | Off | `refundable/fully_refundable.yaml` 2–8 |
| Phase-in rate | `refundable.phase_in.rate` | % → fraction | 15 | 15 | 15 | `refundable/phase_in/rate.yaml` 2–6 |
| Earnings threshold | `refundable.phase_in.threshold` | USD | 2,500 | 2,500 | 2,500 | `refundable/phase_in/threshold.yaml` 2–7 |
| Refundable maximum per child | `refundable.individual_max` | USD | 1,700 | 1,800 | 1,800 | `refundable/individual_max.yaml` 13–21 |
| Phase-out start, single | `phase_out.threshold.SINGLE` | USD | 200,000 | 200,000 | 200,000 | `phase_out/threshold.yaml` 2–4, 17–23 |
| Phase-out start, joint | `phase_out.threshold.JOINT` | USD | 400,000 | 400,000 | 400,000 | `phase_out/threshold.yaml` 5–7, 17–23 |
| Phase-out start, separate | `phase_out.threshold.SEPARATE` | USD | 200,000 | 200,000 | 200,000 | `phase_out/threshold.yaml` 8–10, 17–23 |
| Phase-out start, head of household | `phase_out.threshold.HEAD_OF_HOUSEHOLD` | USD | 200,000 | 200,000 | 200,000 | `phase_out/threshold.yaml` 11–13, 17–23 |
| Phase-out start, surviving spouse | `phase_out.threshold.SURVIVING_SPOUSE` | USD | 200,000 | 200,000 | 200,000 | `phase_out/threshold.yaml` 14–16, 17–23 |
| Phase-out rate | `phase_out.amount` | % → USD per $1,000 | 5 → 50 | 5 → 50 | 5 → 50 | `phase_out/amount.yaml` 1–6 and `phase_out/increment.yaml` 1–6 |

The base schedule has one amount through the last eligible age. The under-six
amount in `amount/arpa.yaml` lines 4–27 requires the ARPA expansion, which
introduces a separate phase-out. The custom CTC leaves ARPA off.

The following files are under `policyengine_us/variables/gov/irs/credits/ctc/`.

- `maximum/ctc_qualifying_child_ignoring_filer_identification.py` lines 28–31
  compare age with the first excluded age.
- `phase_out/ctc_phase_out.py` lines 17–28 round excess modified AGI up to
  whole increments. `phase_out/arpa/ctc_arpa_max_addition.py` lines 18–27
  gate the age-specific expansion.
- `refundable/refundable_ctc.py` lines 28–52 and
  `refundable/ctc_refundable_maximum.py` lines 22–30 bypass the earnings
  test and refund cap when full refundability is on. The wizard hides those
  fields and omits their values from the shared report and reform.

## Earned Income Tax Credit

Prefix each parameter with `gov.irs.credits.eitc.` and each file with
`policyengine_us/parameters/gov/irs/credits/eitc/`. Brackets 0, 1, 2 and 3
represent zero, one, two and at least three qualifying children.

| Control | Parameter | UI → model unit | 2026 | 2027 | 2028 | Wheel file and lines |
|---|---|---|---:|---:|---:|---|
| Maximum, 0 | `max[0].amount` | USD | 664 | 685 | 701 | `max.yaml` 4–5, 17–24, 89–91 |
| Maximum, 1 | `max[1].amount` | USD | 4,427 | 4,573 | 4,679 | `max.yaml` 25–26, 38–45, 89–91 |
| Maximum, 2 | `max[2].amount` | USD | 7,316 | 7,552 | 7,728 | `max.yaml` 46–47, 59–66, 89–91 |
| Maximum, 3+ | `max[3].amount` | USD | 8,231 | 8,496 | 8,694 | `max.yaml` 67–68, 80–87, 89–91 |
| Phase-in rate, 0 | `phase_in_rate[0].amount` | % → fraction | 7.65 | 7.65 | 7.65 | `phase_in_rate.yaml` 11–27 |
| Phase-in rate, 1 | `phase_in_rate[1].amount` | % → fraction | 34 | 34 | 34 | `phase_in_rate.yaml` 28–37 |
| Phase-in rate, 2 | `phase_in_rate[2].amount` | % → fraction | 40 | 40 | 40 | `phase_in_rate.yaml` 38–47 |
| Phase-in rate, 3+ | `phase_in_rate[3].amount` | % → fraction | 45 | 45 | 45 | `phase_in_rate.yaml` 48–57 |
| Phase-out start, 0 | `phase_out.start[0].amount` | USD | 10,860 | 11,210 | 11,290 | `phase_out/start.yaml` 40–45, 61–64, 72–73 |
| Phase-out start, 1 | `phase_out.start[1].amount` | USD | 23,890 | 24,660 | 24,830 | `phase_out/start.yaml` 74–79, 90–93, 101–102 |
| Phase-out start, 2 | `phase_out.start[2].amount` | USD | 23,890 | 24,660 | 24,830 | `phase_out/start.yaml` 103–108, 119–122, 130–131 |
| Phase-out start, 3+ | `phase_out.start[3].amount` | USD | 23,890 | 24,660 | 24,830 | `phase_out/start.yaml` 132–137, 148–151, 159–160 |
| Phase-out rate, 0 | `phase_out.rate[0].amount` | % → fraction | 7.65 | 7.65 | 7.65 | `phase_out/rate.yaml` 11–27 |
| Phase-out rate, 1 | `phase_out.rate[1].amount` | % → fraction | 15.98 | 15.98 | 15.98 | `phase_out/rate.yaml` 28–37 |
| Phase-out rate, 2 | `phase_out.rate[2].amount` | % → fraction | 21.06 | 21.06 | 21.06 | `phase_out/rate.yaml` 38–47 |
| Phase-out rate, 3+ | `phase_out.rate[3].amount` | % → fraction | 21.06 | 21.06 | 21.06 | `phase_out/rate.yaml` 48–57 |
| Minimum age without children | `eligibility.age.min` and `eligibility.age.min_student` | Years, inclusive | 25 | 25 | 25 | `eligibility/age/min.yaml` and `eligibility/age/min_student.yaml` 1–4, 11–14 |
| Maximum age without children | `eligibility.age.max` | Years, inclusive | 64 | 64 | 64 | `eligibility/age/max.yaml` 1–4, 11–14 |

**2028 maximums.** The last explicit maximums are for 2027. Multiply each
by `185.881 / 181.654` and round to the nearest dollar. Under
`policyengine_us/parameters/`, see `gov/bls/cpi/c_cpi_u.yaml` lines 312–329,
`gov/bls/cpi/tax_year_projection/c_cpi_u.yaml` lines 3–8 and
`uprating_extensions.py` lines 135–156, 187–190 and 1759–1766. The pinned
`policyengine-core` 3.49.19 applies that growth and rounding in
`policyengine_core/parameters/operations/uprate_parameters.py` lines 419–450
and 851–882.

**Joint returns.** The model adds the existing joint bonus to each edited
start. For 2026, 2027 and 2028 respectively, the additions are $7,280,
$7,520 and $7,570 without children and $7,270, $7,510 and $7,570 with
children. See `phase_out/joint_bonus.yaml` lines 63–79 and 102–118.
Under `policyengine_us/variables/gov/irs/credits/earned_income/`,
`eitc_phase_out_start.py` lines 12–18 add the bonus and
`eligibility/eitc_demographic_eligible.py` lines 31–49 select the age
minimum by student status.

## Attribution and state matches

The service groups the two parameter prefixes under `federal_ctc` and
`federal_eitc` in `scripts/modal_cpid_endpoint.py` lines 595–613.
State matches can change without an edit to the state card. The examples
below use files under `policyengine_us/variables/gov/states/` in the wheel.

- `ma/tax/income/credits/ma_eitc.py` lines 13–16 multiply the current
  federal EITC by the state match rate.
- `ok/tax/income/credits/ok_federal_ctc.py` lines 26–38 and 55–74
  calculate the federal CTC used by Oklahoma.
  `ok/tax/income/credits/ok_child_care_child_tax_credit.py` lines 58–77
  take the larger of the child care and CTC matches, subject to state rules.
- Some matches use a fixed year. For example,
  `ok/tax/income/credits/eitc/federal_credit/ok_federal_eitc_maximum.py`
  lines 33–36 use the 2020 federal EITC maximum.
