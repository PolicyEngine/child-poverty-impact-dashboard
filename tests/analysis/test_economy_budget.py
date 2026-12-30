"""Run the statewide budget calculation on synthetic household totals."""

from types import SimpleNamespace

import numpy as np
import pandas as pd
import policyengine_us
from policyengine_core.reforms import Reform

from tests.calculations import test_household_number_inputs

backend = test_household_number_inputs.backend


def test_minnesota_refund_and_stacked_credit(backend, monkeypatch):
    endpoint = backend.endpoint
    baseline = dict.fromkeys(endpoint.BASELINE_TOTALS, 0)
    baseline.update(household_benefits=1325, household_state_benefits=1325)
    bl = {
        "total_names": list(baseline),
        "total_values": list(baseline.values()),
        "hh_id": np.array([1]),
        "hh_weight": np.ones(1),
        "person_hh_id": np.ones(2),
        "person_weight": np.ones(2),
        "person_hh_size": np.full(2, 2),
        "person_net_income": np.full(2, 60000),
        "age": np.array([35, 9]),
        "in_poverty": np.zeros(2),
        "in_deep_poverty": np.zeros(2),
    }
    credit = "gov.irs.credits.ctc.amount"

    class Simulation:
        tax_benefit_system = SimpleNamespace(variables={})

        def __init__(self, dataset, reform):
            self.values = {
                "household_id": 1,
                "household_benefits": 1224,
                "household_state_benefits": 1224,
                "income_tax": -20 if credit in reform else 0,
            }

        def calculate(self, name, period, map_to=None):
            return np.full(2 if map_to == "person" else 1, self.values.get(name, 0))

    monkeypatch.setattr(policyengine_us, "Microsimulation", Simulation)
    monkeypatch.setattr(Reform, "from_dict", staticmethod(lambda reform: reform))
    endpoint._state_slice_path = lambda state: ""
    table = pd.DataFrame(
        {
            "household_id": [1],
            "household_spine": ["synthetic"],
            "household_source_id": [1],
            "congressional_district_geoid": ["2701"],
        }
    )
    endpoint._load_slice = lambda path: lambda: SimpleNamespace(household=table)
    endpoint._baseline_for = lambda *args, **kwargs: bl
    fiscal = endpoint.compute_economy(
        {"state": "MN", "year": 2026, "reform": {"exemption": 0, credit: 20}}
    )["fiscal"]
    stack = fiscal["stacked"]
    assert fiscal["total_budgetary_impact"] == 81
    assert (stack["base_federal"], stack["base_state"]) == (0, 101)
    assert stack["rows"] == [{"key": "federal_ctc", "federal": -20, "state": 0}]
    assert fiscal["state_benefit_change"] == -101
    assert "household_state_benefits" in endpoint.BASELINE_TOTALS
