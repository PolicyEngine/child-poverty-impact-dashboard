"""The dependent age toggle's wording matches what each state's reform does.

Turning on "dependents under a certain age" activates the state's contributed
reform with an age limit. In most states, dependents at or above the age then
keep the current-law exemption or credit, so the toggle limits a change to
younger dependents. In the rest, those dependents lose it outright. The
dashboard words the toggle by ``age_limit.older_dependents`` in
``frontend/data/dependent-exemption-reforms.json``; this test checks that
field against the pinned policyengine-us.

Every state's reform is defined only for its own state, so one simulation
holds a household in each state and applies all 27 states' reforms at once.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

REGISTRY = (
    Path(__file__).resolve().parents[2]
    / "frontend"
    / "data"
    / "dependent-exemption-reforms.json"
)
YEAR = 2026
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


def _situation() -> dict:
    """A single parent earning $60,000 with one dependent, for each state and
    each dependent age (the 20-year-old is a full-time student)."""
    people, groups = {}, {k: {} for k in ("tax_units", "households", "families", "spm_units", "marital_units")}
    for st in ENTRIES:
        for age in (YOUNG, OLD):
            parent, dep, key = f"{st}_p{age}", f"{st}_d{age}", f"{st}_{age}"
            people[parent] = {"age": {YEAR: 45}, "employment_income": {YEAR: 60_000}}
            people[dep] = {
                "age": {YEAR: age},
                "is_tax_unit_dependent": {YEAR: True},
                "is_full_time_student": {YEAR: age >= 18},
            }
            members = [parent, dep]
            groups["tax_units"][key] = {"members": members}
            groups["households"][key] = {"members": members, "state_code": {YEAR: st}}
            groups["families"][key] = {"members": members}
            groups["spm_units"][key] = {"members": members}
            groups["marital_units"][key] = {"members": [parent]}
            groups["marital_units"][key + "_d"] = {"members": [dep]}
    return {"people": people, **groups}


def _reform(eliminate: bool) -> dict:
    """The dashboard's reform with the toggle on at 18 in every state, as
    buildDependentExemptionReform emits it."""
    out = {}
    for al in ENTRIES.values():
        out[al["reform_in_effect"]] = True
        out[al["in_effect"]] = True
        out[al["threshold"]] = AGE_LIMIT
        if eliminate:
            out[al["reform_amount"]] = 0
    return out


@pytest.fixture(scope="module")
def state_tax_changes():
    """Change in each tax unit's state income tax from current law, keyed by
    (state, dependent age), with the toggle alone and with Eliminate."""
    from policyengine_core.reforms import Reform
    from policyengine_us import Simulation

    situation = _situation()
    keys = list(situation["tax_units"])

    def taxes(reform):
        r = (
            Reform.from_dict({k: {f"{YEAR}-01-01": v} for k, v in reform.items()})
            if reform
            else None
        )
        sim = Simulation(situation=situation, reform=r)
        values = sim.calculate("state_income_tax", YEAR)
        return dict(zip(keys, (float(v) for v in values)))

    base = taxes(None)
    toggle = taxes(_reform(eliminate=False))
    eliminate = taxes(_reform(eliminate=True))

    def by_state(t):
        return {
            (k.rsplit("_", 1)[0], int(k.rsplit("_", 1)[1])): t[k] - base[k]
            for k in keys
        }

    return by_state(toggle), by_state(eliminate)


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
