"""The dependent age toggle's wording matches what each state's reform does.

Turning on "dependents under a certain age" activates the state's contributed
reform with an age limit. In most states, dependents at or above the age then
keep the current-law exemption or credit, so the toggle limits a change to
younger dependents. In the rest, those dependents lose it outright. The
dashboard words the toggle by ``age_limit.older_dependents`` in
``frontend/data/dependent-exemption-reforms.json``; this test checks that
field against the pinned policyengine-us, and checks that the toggle alone
changes nothing for younger dependents: where ``age_limit.send_current_amount``
is set, the reform carries the exact current-law amount, because the
contributed reform's own default can drift from current law.

Every state's reform is defined only for its own state, so one simulation
holds a household in each state and applies all 27 states' reforms at once.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

DATA = Path(__file__).resolve().parents[2] / "frontend" / "data"
REGISTRY = DATA / "dependent-exemption-reforms.json"
CURRENT_LAW = json.loads((DATA / "current-law-defaults.json").read_text())
YEAR = 2026
YEARS = (2026, 2027, 2028)
AGE_LIMIT = 18
YOUNG, OLD = 10, 20


def _entries() -> dict:
    data = json.loads(REGISTRY.read_text())
    return {
        st: e["age_limit"]
        for st, e in data.items()
        if isinstance(e, dict) and e.get("age_limit")
    }


ENTRIES = _entries()


def _situation(year: int = YEAR) -> dict:
    """A single parent earning $60,000 with one dependent, for each state and
    each dependent age (the 20-year-old is a full-time student)."""
    people, groups = {}, {k: {} for k in ("tax_units", "households", "families", "spm_units", "marital_units")}
    for st in ENTRIES:
        for age in (YOUNG, OLD):
            parent, dep, key = f"{st}_p{age}", f"{st}_d{age}", f"{st}_{age}"
            people[parent] = {"age": {year: 45}, "employment_income": {year: 60_000}}
            people[dep] = {
                "age": {year: age},
                "is_tax_unit_dependent": {year: True},
                "is_full_time_student": {year: age >= 18},
            }
            members = [parent, dep]
            groups["tax_units"][key] = {"members": members}
            groups["households"][key] = {"members": members, "state_code": {year: st}}
            groups["families"][key] = {"members": members}
            groups["spm_units"][key] = {"members": members}
            groups["marital_units"][key] = {"members": [parent]}
            groups["marital_units"][key + "_d"] = {"members": [dep]}
    return {"people": people, **groups}


def _current_amount(state: str, year: int) -> float:
    """The exact current-law amount, as currentLawExact reads it."""
    entry = CURRENT_LAW[f"{state.lower()}_dependent_exemption.amount"]
    return next(iter(entry["paths"].values()))[str(year)]


def _reform(eliminate: bool, year: int = YEAR) -> dict:
    """The dashboard's reform with the toggle on at 18 in every state and the
    amount untouched, as buildDependentExemptionReform emits it."""
    out = {}
    for st, al in ENTRIES.items():
        out[al["reform_in_effect"]] = True
        out[al["in_effect"]] = True
        out[al["threshold"]] = AGE_LIMIT
        if eliminate:
            out[al["reform_amount"]] = 0
        elif al.get("send_current_amount"):
            out[al["reform_amount"]] = _current_amount(st, year)
    return out


def _taxes(reform: dict | None, year: int) -> dict:
    """Each tax unit's state income tax, keyed by (state, dependent age)."""
    from policyengine_core.reforms import Reform
    from policyengine_us import Simulation

    situation = _situation(year)
    r = (
        Reform.from_dict({k: {f"{year}-01-01": v} for k, v in reform.items()})
        if reform
        else None
    )
    values = Simulation(situation=situation, reform=r).calculate(
        "state_income_tax", year
    )
    return {
        (k.rsplit("_", 1)[0], int(k.rsplit("_", 1)[1])): float(v)
        for k, v in zip(situation["tax_units"], values)
    }


@pytest.fixture(scope="module")
def state_tax_changes():
    """Change in each tax unit's state income tax from current law in 2026,
    keyed by (state, dependent age), with the toggle alone and with
    Eliminate."""
    base = _taxes(None, YEAR)
    toggle = _taxes(_reform(eliminate=False), YEAR)
    eliminate = _taxes(_reform(eliminate=True), YEAR)
    return (
        {k: toggle[k] - base[k] for k in base},
        {k: eliminate[k] - base[k] for k in base},
    )


@pytest.fixture(scope="module")
def toggle_alone_by_year():
    """Change from current law with the toggle alone, for each year the
    dashboard offers."""
    out = {}
    for year in YEARS:
        base = _taxes(None, year)
        toggle = _taxes(_reform(eliminate=False, year=year), year)
        out[year] = {k: toggle[k] - base[k] for k in base}
    return out


def test_registry_declares_older_dependents():
    assert len(ENTRIES) == 27
    for st, al in ENTRIES.items():
        assert al.get("older_dependents") in ("keep", "lose"), st


@pytest.mark.parametrize("state", sorted(ENTRIES))
def test_older_dependents_match_the_model(state_tax_changes, state):
    toggle, _ = state_tax_changes
    change = toggle[(state, OLD)]
    if ENTRIES[state]["older_dependents"] == "keep":
        assert abs(change) < 0.5, (
            f"{state}: a {OLD}-year-old dependent's state tax moved by "
            f"{change:.2f} with only the age toggle on; the dashboard says "
            "older dependents keep current law"
        )
    else:
        assert change > 0.5, (
            f"{state}: a {OLD}-year-old dependent's state tax moved by "
            f"{change:.2f} with only the age toggle on; the dashboard says "
            "older dependents no longer receive it"
        )


@pytest.mark.parametrize("state", sorted(ENTRIES))
def test_eliminate_reaches_younger_dependents(state_tax_changes, state):
    _, eliminate = state_tax_changes
    assert eliminate[(state, YOUNG)] > 0.5, state


@pytest.mark.parametrize("year", YEARS)
@pytest.mark.parametrize("state", sorted(ENTRIES))
def test_toggle_alone_leaves_younger_dependents_alone(
    toggle_alone_by_year, state, year
):
    change = toggle_alone_by_year[year][(state, YOUNG)]
    assert abs(change) < 0.01, (
        f"{state} {year}: turning on only the age toggle moved a "
        f"{YOUNG}-year-old dependent's state tax by {change:.2f}"
    )
