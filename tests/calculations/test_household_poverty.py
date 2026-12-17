"""The household calculator computes poverty status on the pinned engine.

policyengine-us 2.x sets SPM thresholds by county and raises SPMInputError for
``in_poverty`` when a household has only a state. The calculator's ``_val`` and
``_arr`` helpers turn any error into 0, so without a usable SPM geography every
household would show "not in poverty" with no error anywhere. The backend runs
the calculator on ``HOUSEHOLD_SPM`` (the national threshold); this test builds
households with the backend's own ``_build_household_situation`` and checks
that poverty status computes and moves with income.

The backend module constructs a Modal app at import, so the builder and the
setting are read from its source instead of imported.
"""

from __future__ import annotations

import ast
from pathlib import Path

import numpy as np
import pytest
from policyengine_us import Simulation

ENDPOINT = Path(__file__).resolve().parents[2] / "scripts" / "modal_cpid_endpoint.py"
YEAR = 2026


def _endpoint_names() -> dict:
    tree = ast.parse(ENDPOINT.read_text())
    keep = [
        n
        for n in tree.body
        if (isinstance(n, ast.FunctionDef) and n.name == "_build_household_situation")
        or (
            isinstance(n, ast.Assign)
            and any(isinstance(t, ast.Name) and t.id == "HOUSEHOLD_SPM" for t in n.targets)
        )
    ]
    assert len(keep) == 2, "expected _build_household_situation and HOUSEHOLD_SPM"
    ns: dict = {}
    exec(compile(ast.Module(body=keep, type_ignores=[]), str(ENDPOINT), "exec"), ns)
    return ns


NS = _endpoint_names()
PAYLOAD = {"year": YEAR, "married": True, "dependent_ages": [4, 9]}


@pytest.mark.parametrize("state", ["TX", "CA", "NY"])
def test_single_household_poverty_status(state):
    build = NS["_build_household_situation"]
    payload = {**PAYLOAD, "state": state}
    poor = Simulation(situation=build(payload, 0.0), spm=NS["HOUSEHOLD_SPM"])
    rich = Simulation(situation=build(payload, 250_000.0), spm=NS["HOUSEHOLD_SPM"])
    assert bool(poor.calculate("in_poverty", YEAR)[0])
    assert not bool(rich.calculate("in_poverty", YEAR)[0])


def test_income_sweep_poverty_status():
    build = NS["_build_household_situation"]
    situation = build({**PAYLOAD, "state": "TX"}, 0.0, sweep=(0, 400_000, 41))
    sim = Simulation(situation=situation, spm=NS["HOUSEHOLD_SPM"])
    pov = np.asarray(sim.calculate("in_poverty", YEAR), dtype=bool)
    assert pov.shape == (41,)
    assert pov[0] and not pov[-1]
