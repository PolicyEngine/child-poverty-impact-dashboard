"""Indiana's dependent exemption card controls both pieces of the exemption.

Indiana gives each dependent the $1,000 per-person exemption and each
dependent child under 19 (or full-time student under 24) an additional
$1,500 (IC 6-3-1-3.5(a)). The card's amount is the $1,000 piece, separated
for dependents by the contributed reform; its "additional exemption" input
is the $1,500 piece. The reforms below are the ones the frontend builds
(frontend/__tests__/in-dependent-exemption.test.ts checks the builder emits
exactly these), run through the pinned policyengine-us.
"""

from __future__ import annotations

import pytest

YEAR = 2026
C = "gov.contrib.states.in.dependent_exemption"
ADDITIONAL = "gov.states.in.tax.income.exemptions.additional.amount"

# Dependent cases: (age, full-time student).
CASES = {
    "child_10": (10, False),
    "student_20": (20, True),
    "adult_20": (20, False),
}

REFORMS = {
    "eliminate": {f"{C}.in_effect": True, f"{C}.amount": 0, ADDITIONAL: 0},
    "eliminate_under_18": {
        f"{C}.in_effect": True,
        f"{C}.age_limit.in_effect": True,
        f"{C}.age_limit.threshold": 18,
        f"{C}.amount": 0,
        ADDITIONAL: 0,
    },
    "toggle_alone": {
        f"{C}.in_effect": True,
        f"{C}.age_limit.in_effect": True,
        f"{C}.age_limit.threshold": 18,
        f"{C}.amount": 1000,
    },
    "amount_2000": {f"{C}.in_effect": True, f"{C}.amount": 2000},
    "additional_500": {ADDITIONAL: 500},
}

# Change in each household's Indiana exemptions from current law.
EXPECTED = {
    # Both pieces go: $2,500 for a qualifying child, $1,000 for an adult
    # dependent who isn't a student.
    "eliminate": {"child_10": -2500, "student_20": -2500, "adult_20": -1000},
    # The $1,000 piece is age-limited; the $1,500 piece follows its own age
    # rules, so a 20-year-old student loses it too.
    "eliminate_under_18": {"child_10": -2500, "student_20": -1500, "adult_20": 0},
    "toggle_alone": {"child_10": 0, "student_20": 0, "adult_20": 0},
    "amount_2000": {"child_10": 1000, "student_20": 1000, "adult_20": 1000},
    "additional_500": {"child_10": -1000, "student_20": -1000, "adult_20": 0},
}


def _situation() -> dict:
    """A single parent earning $60,000 in Indiana with one dependent."""
    people, groups = {}, {
        k: {} for k in ("tax_units", "households", "families", "spm_units", "marital_units")
    }
    for case, (age, student) in CASES.items():
        parent, dep = f"{case}_p", f"{case}_d"
        people[parent] = {"age": {YEAR: 45}, "employment_income": {YEAR: 60_000}}
        people[dep] = {
            "age": {YEAR: age},
            "is_tax_unit_dependent": {YEAR: True},
            "is_full_time_student": {YEAR: student},
        }
        members = [parent, dep]
        groups["tax_units"][case] = {"members": members}
        groups["households"][case] = {"members": members, "state_code": {YEAR: "IN"}}
        groups["families"][case] = {"members": members}
        groups["spm_units"][case] = {"members": members}
        groups["marital_units"][case] = {"members": [parent]}
        groups["marital_units"][case + "_d"] = {"members": [dep]}
    return {"people": people, **groups}


def _calc(reform: dict | None, variable: str) -> dict:
    from policyengine_core.reforms import Reform
    from policyengine_us import Simulation

    r = (
        Reform.from_dict({k: {f"{YEAR}-01-01": v} for k, v in reform.items()})
        if reform
        else None
    )
    values = Simulation(situation=_situation(), reform=r).calculate(variable, YEAR)
    return dict(zip(CASES, (float(v) for v in values)))


@pytest.fixture(scope="module")
def baseline():
    return _calc(None, "in_exemptions")


@pytest.mark.parametrize("reform", sorted(REFORMS))
def test_exemption_changes(baseline, reform):
    after = _calc(REFORMS[reform], "in_exemptions")
    changes = {case: round(after[case] - baseline[case], 2) for case in CASES}
    assert changes == EXPECTED[reform]


def test_eliminate_raises_tax_by_both_pieces():
    """Eliminate raises a child's Indiana tax by the rate on $2,500."""
    from policyengine_us.system import system

    rate = system.parameters(f"{YEAR}-01-01").gov.states["in"].tax.income.agi_rate
    base = _calc(None, "in_income_tax_before_refundable_credits")
    after = _calc(REFORMS["eliminate"], "in_income_tax_before_refundable_credits")
    assert after["child_10"] - base["child_10"] == pytest.approx(2500 * rate, abs=0.01)
