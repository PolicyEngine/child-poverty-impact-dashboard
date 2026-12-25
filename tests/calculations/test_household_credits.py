"""The household chart runs in every state and agrees with the household card.

The chart computes many incomes at once; the card computes one. Both add up
the state's child credits and EITCs. Colorado's Family Affordability Credit
and Montana's EITC are defined per person in policyengine-us, not per tax
unit, so adding them without mapping broke the chart for any household of more
than one person, and the card counted only the first person's amount.

These tests use the real model. ``modal`` is a stand-in; nothing reaches it.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from types import ModuleType
from unittest.mock import MagicMock

import pytest

ENDPOINT = Path(__file__).resolve().parents[2] / "scripts" / "modal_cpid_endpoint.py"
STATES = (
    "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN "
    "MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA "
    "WV WI WY"
).split()
PARENT = {
    "year": 2026,
    "married": False,
    "head_age": 30,
    "spouse_age": None,
    "dependent_ages": [2, 7],
    "reform": None,
    "dependent_exemption_reform": None,
}
COLORADO_AMOUNT = "gov.states.co.tax.income.credits.family_affordability.amount"


@pytest.fixture(scope="module")
def sweep():
    """The backend's household job, run here instead of on Modal."""
    modal = MagicMock()
    modal.App.return_value.function.side_effect = lambda *a, **k: lambda f: f
    modal.App.return_value.local_entrypoint.side_effect = lambda *a, **k: lambda f: f
    modal.asgi_app.side_effect = lambda *a, **k: lambda f: f
    fake = ModuleType("modal")
    fake.__getattr__ = lambda name: getattr(modal, name)
    with pytest.MonkeyPatch.context() as patch:
        patch.setitem(sys.modules, "modal", fake)
        spec = importlib.util.spec_from_file_location("cpid_household_credits", ENDPOINT)
        endpoint = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(endpoint)
        patch.setattr(endpoint, "_progress_put", lambda *_: None)
        patch.setattr(endpoint, "_result_store_put", lambda *_: None)
        yield endpoint.compute_household_sweep


def card_and_chart(sweep, **household):
    """The card's result at $20,000 and the chart's point at the same income."""
    request = {**PARENT, **household}
    card = sweep({**request, "income_range": [20_000]})
    chart = sweep({**request, "income_range": [0, 20_000, 40_000]})
    assert [p["income"] for p in chart["data_points"]] == [0, 20_000, 40_000]
    for rows in ("baseline_data_points", "data_points"):
        assert chart[rows][1] == pytest.approx(card[rows][0], abs=0.01), rows
    return card["baseline_data_points"][0], card["data_points"][0]


@pytest.mark.parametrize("state", STATES)
def test_the_chart_agrees_with_the_card_in_every_state(sweep, state):
    card_and_chart(sweep, state=state)


def test_colorados_family_affordability_credit_counts_every_child(sweep):
    before, after = card_and_chart(sweep, state="CO", reform={COLORADO_AMOUNT: 3273})
    gain = after["state_ctc"] - before["state_ctc"]
    assert gain > 3273  # more than the younger child's amount alone
    assert gain == pytest.approx(after["net_income"] - before["net_income"], abs=0.01)


def test_montanas_eitc_counts_when_the_spouse_is_older(sweep):
    younger_first, _ = card_and_chart(
        sweep, state="MT", married=True, head_age=33, spouse_age=35
    )
    older_first, _ = card_and_chart(
        sweep, state="MT", married=True, head_age=35, spouse_age=33
    )
    assert younger_first["state_eitc"] > 0
    assert younger_first["state_eitc"] == pytest.approx(older_first["state_eitc"])


@pytest.mark.parametrize("state,child,earned", [("GA", 500, 600), ("UT", 1000, 1200)])
def test_both_refundable_credits_reach_state_income_tax(sweep, state, child, earned):
    prefix = f"gov.contrib.states.{state.lower()}"
    ctc = {f"{prefix}.ctc.refundable.amount": child}
    eitc = {f"{prefix}.child_poverty_impact_dashboard.eitc.in_effect": True}
    if state == "GA":
        ctc["gov.states.ga.tax.income.credits.ctc.amount"] = child
        ctc[f"{prefix}.ctc.refundable.in_effect"] = True
        eitc[f"{prefix}.child_poverty_impact_dashboard.eitc.match"] = 0.1
    else:
        ctc[f"{prefix}.ctc.in_effect"] = True
        ctc[f"{prefix}.ctc.amount"] = child

    def refund(reform):
        result = sweep(
            {**PARENT, "state": state, "income_range": [15_000], "reform": reform}
        )
        return -result["data_points"][0]["state_income_tax"]

    assert refund(ctc) == pytest.approx(child)
    assert refund(eitc) == pytest.approx(earned)
    assert refund(ctc | eitc) == pytest.approx(child + earned)
