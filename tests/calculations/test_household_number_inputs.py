"""The backend gives the model numbers and refuses other text.

These tests run the backend's own web app and jobs on stand-ins for Modal and
for ``Simulation``; nothing here reaches either.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace
from unittest.mock import MagicMock

import numpy as np
import policyengine_us
import pytest
from fastapi.testclient import TestClient
from number_inputs import NumberInputError
from policyengine_core.reforms import Reform

ENDPOINT = Path(__file__).resolve().parents[2] / "scripts" / "modal_cpid_endpoint.py"
FLAT = "gov.contrib.ubi_center.basic_income.amount.person.flat"
REQUEST = {
    "state": "TX",
    "year": 2026,
    "married": True,
    "head_age": 35,
    "spouse_age": 33,
    "dependent_ages": [4, 9],
    "income_range": [0, 30_000],
    "spouse_employment_income": 18_000,
    "social_security": 1200,
    "reform": {FLAT: 2000},
    "dependent_exemption_reform": None,
}
UNREACHABLE = [
    "ConnectionError",
    "ServiceError",
    "InternalError",
    "ResourceExhaustedError",
]
OTHER_TEXT = ["abc", "12 apples", "1,200", "nan", ""]


@pytest.fixture
def backend(monkeypatch):
    """The backend, with its jobs held and its model inputs recorded."""
    modal = MagicMock()
    for name in ("function", "local_entrypoint"):
        getattr(modal.App.return_value, name).side_effect = lambda *a, **k: lambda f: f
    modal.asgi_app.side_effect = lambda *a, **k: lambda f: f
    for name in ("OutputExpiredError", *UNREACHABLE):
        setattr(modal.exception, name, type(name, (Exception,), {}))
    fake = ModuleType("modal")
    fake.__getattr__ = lambda name: getattr(modal, name)
    monkeypatch.setitem(sys.modules, "modal", fake)
    dropped = ModuleType("grpclib.exceptions")
    dropped.StreamTerminatedError = type("StreamTerminatedError", (Exception,), {})
    monkeypatch.setitem(sys.modules, "grpclib", ModuleType("grpclib"))
    monkeypatch.setitem(sys.modules, "grpclib.exceptions", dropped)
    spec = importlib.util.spec_from_file_location("cpid_endpoint_under_test", ENDPOINT)
    endpoint = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(endpoint)

    jobs, given, reforms, stored = [], [], [], []
    system = policyengine_us.Simulation.default_tax_benefit_system_instance

    class Simulation:
        default_tax_benefit_system_instance = system
        tax_benefit_system = system

        def __init__(self, situation, reform=None, spm=None):
            assert spm == {"geography_kind": "national"}
            given.append(situation)
            if reform is not None:
                reforms.append(reform.parameter_values)
            axes = situation.get("axes")
            self.count = axes[0][0]["count"] if axes else 1

        def calculate(self, name, period, map_to=None):
            return np.zeros(self.count)

    def spawn(payload):
        jobs.append(payload)
        return SimpleNamespace(object_id="job")

    monkeypatch.setattr(policyengine_us, "Simulation", Simulation)
    monkeypatch.setattr(endpoint, "results_cache", {})
    monkeypatch.setattr(endpoint, "_progress_put", lambda *_: None)
    monkeypatch.setattr(endpoint, "_result_store_put", lambda *a: stored.append(a))
    monkeypatch.delenv("CPID_SUPABASE_ENABLED", raising=False)
    endpoint.compute_household_sweep.spawn = spawn
    endpoint.compute_economy.spawn = spawn
    return SimpleNamespace(
        endpoint=endpoint,
        client=TestClient(endpoint.web(), raise_server_exceptions=False),
        modal=modal,
        jobs=jobs,
        given=given,
        reforms=reforms,
        stored=stored,
    )


def run(backend, **changes):
    """Start a household job, then run it as Modal would."""
    reply = backend.client.post("/household/start", json={**REQUEST, **changes})
    assert reply.json() == {"job_id": "job"}
    return backend.endpoint.compute_household_sweep(backend.jobs.pop())


@pytest.mark.parametrize("incomes", [[30_000], [0, 15_000, 30_000]])
def test_an_ordinary_household_is_unchanged(backend, incomes):
    sweep = (incomes[0], incomes[-1], len(incomes)) if len(incomes) > 1 else None
    expected = backend.endpoint._build_household_situation(
        REQUEST, 0.0 if sweep else incomes[0], sweep=sweep
    )
    sent = {**REQUEST, "income_range": incomes}

    result = run(backend, income_range=incomes)

    assert backend.given == [expected, expected]  # current law, then the reform
    assert backend.reforms == [{FLAT: {"2026-01-01": 2000}}]
    assert (result["state"], result["year"]) == ("TX", 2026)
    assert [point["income"] for point in result["data_points"]] == incomes
    assert backend.stored == [("household", sent, result)]


@pytest.mark.parametrize(
    ("field", "text", "number"),
    [
        ("year", "2026", 2026),
        ("head_age", " 12.5 ", 12.5),
        ("spouse_age", " 12.5 ", 12.5),
        ("dependent_ages", [4, " 12.5 "], [4, 12.5]),
        ("income_range", ["1e3", "30000"], [1000, 30_000]),
        ("spouse_employment_income", "30000", 30_000),
        ("social_security", "30000", 30_000),
        ("reform", {FLAT: "1200"}, {FLAT: 1200}),
        ("reform", {FLAT: {"2026-01-01": "1e3"}}, {FLAT: {"2026-01-01": 1000}}),
    ],
)
def test_number_text_gives_the_same_answer_as_the_number(backend, field, text, number):
    expected = run(backend, **{field: number})
    numbers, reforms = backend.given[:], backend.reforms[:]
    backend.given.clear()
    backend.reforms.clear()
    backend.stored.clear()

    assert run(backend, **{field: text}) == expected
    assert backend.given == numbers
    assert backend.reforms == reforms
    # Stored under the request as it was sent.
    assert backend.stored == [("household", {**REQUEST, field: text}, expected)]


@pytest.mark.parametrize("text", OTHER_TEXT)
@pytest.mark.parametrize(
    ("field", "place"),
    [
        ("year", "year"),
        ("head_age", "head_age"),
        ("spouse_employment_income", "spouse_employment_income"),
        ("dependent_ages", "dependent_ages/1"),
        ("income_range", "income_range/1"),
    ],
)
def test_other_text_is_refused_before_the_job(backend, field, place, text):
    value = text if field == place else [5, text]
    reply = backend.client.post("/household/start", json={**REQUEST, field: value})
    assert reply.status_code == 400
    assert reply.json() == {"detail": f"`{place}` must be a number."}
    assert backend.jobs == []


@pytest.mark.parametrize("text", OTHER_TEXT[:-1])
@pytest.mark.parametrize("field", ["spouse_age", "social_security"])
def test_an_optional_field_refuses_other_text_and_may_be_blank(backend, field, text):
    refused = backend.client.post("/household/start", json={**REQUEST, field: text})
    assert refused.status_code == 400
    assert refused.json() == {"detail": f"`{field}` must be a number."}
    assert backend.jobs == []

    for blank in ("", None):
        run(backend, **{field: blank})
    assert backend.given[0] == backend.given[-1]


@pytest.mark.parametrize("field", ["dependent_ages", "income_range"])
@pytest.mark.parametrize("value", ["12", 12, None, {"5": 1}])
def test_a_list_field_must_be_a_list(backend, field, value):
    reply = backend.client.post("/household/start", json={**REQUEST, field: value})
    assert reply.status_code == 400
    assert reply.json() == {"detail": f"`{field}` must be a list of numbers."}
    assert backend.jobs == []


@pytest.mark.parametrize("route", ["household", "economy"])
@pytest.mark.parametrize("field", ["reform", "dependent_exemption_reform"])
@pytest.mark.parametrize(
    ("reform", "message"),
    [
        *[({FLAT: text}, f"/{FLAT}` must be a number.") for text in OTHER_TEXT],
        ({FLAT: None}, f"/{FLAT}` must be a number."),
        ({FLAT: [1]}, f"/{FLAT}` must be a number."),
        ({FLAT: {"2026-01-01": "abc"}}, f"/{FLAT}/2026-01-01` must be a number."),
        (
            {FLAT: {"abc": 1}},
            f"/{FLAT}` must give its values by date, such as 2026-01-01.",
        ),
        ("abc", "` must hold parameters and their values."),
    ],
)
def test_a_reform_takes_numbers_by_date(backend, route, field, reform, message):
    reply = backend.client.post(f"/{route}/start", json={**REQUEST, field: reform})
    assert reply.status_code == 400
    assert reply.json() == {"detail": f"`{field}{message}"}
    assert backend.jobs == []


@pytest.mark.parametrize("job", ["compute_household_sweep", "compute_economy"])
def test_both_jobs_give_a_reform_numbers(backend, job, monkeypatch):
    received = []

    class ReachedTheModel(Exception):
        pass

    def from_dict(values, **_):
        received.append(values)
        raise ReachedTheModel

    monkeypatch.setattr(Reform, "from_dict", staticmethod(from_dict))
    monkeypatch.setattr(backend.endpoint, "_state_slice_path", lambda state: "")
    monkeypatch.setattr(backend.endpoint, "_load_slice", lambda path: None)
    reform = {
        FLAT: "1200",
        "gov.contrib.snap.abolish_net_income_test.in_effect": {
            "2026-01-01.2030-12-31": True
        },
    }
    with pytest.raises(ReachedTheModel):
        getattr(backend.endpoint, job)({**REQUEST, "year": "2026", "reform": reform})
    assert received == [{**reform, FLAT: {"2026-01-01": 1200}}]


@pytest.mark.parametrize("incomes", [[30_000], [0, 30_000]])
def test_the_finished_household_is_checked(backend, incomes, monkeypatch):
    build = backend.endpoint._build_household_situation

    def run_with_age(age):
        def build_with_age(*args, **kwargs):
            situation = build(*args, **kwargs)
            situation["people"]["head"]["age"] = {2026: age}
            return situation

        backend.given.clear()
        monkeypatch.setattr(
            backend.endpoint, "_build_household_situation", build_with_age
        )
        return run(backend, income_range=incomes)

    expected = run_with_age(1200)
    numbers = backend.given[:]
    assert run_with_age("1200") == expected
    assert backend.given == numbers

    for text in OTHER_TEXT:
        with pytest.raises(NumberInputError, match="people/head/age/2026` must be"):
            run_with_age(text)
        assert backend.given == []


@pytest.mark.parametrize("route", ["household", "economy"])
def test_the_status_of_a_job(backend, route):
    job = backend.modal.FunctionCall.from_id.return_value
    job.get.side_effect = NumberInputError("Value at `age` must be a number.")
    refused = backend.client.get(f"/{route}/status/job")
    assert refused.status_code == 400
    assert refused.json() == {"detail": "Value at `age` must be a number."}

    # The app's own errors are unchanged.
    job.get.side_effect = ValueError("a detail of the calculation")
    failed = backend.client.get(f"/{route}/status/job")
    assert failed.status_code == 200
    assert failed.json() == {
        "status": "error",
        "message": "a detail of the calculation",
    }


@pytest.mark.parametrize("route", ["household", "economy"])
@pytest.mark.parametrize("name", [*UNREACHABLE, "StreamTerminatedError"])
def test_a_check_that_does_not_reach_modal_is_not_the_end(backend, route, name):
    # The page asks again after a 503, and stops after an "error" status.
    client = backend.client
    [error] = [e for e in backend.endpoint._UNREACHABLE if e.__name__ == name]
    job = backend.modal.FunctionCall.from_id
    for call in (job, job.return_value.get):
        call.side_effect = error("Deadline exceeded")
        reply = client.get(f"/{route}/status/job")
        assert reply.status_code == 503
        assert reply.json() == {"detail": "Couldn't check the report. Try again."}
        call.side_effect = None

    # A report that failed is still final.
    job.return_value.get.side_effect = ValueError("a detail of the calculation")
    assert client.get(f"/{route}/status/job").json()["status"] == "error"


@pytest.mark.parametrize("missing", ["year", "state"])
def test_a_missing_field_is_still_the_jobs_own_error(backend, missing):
    body = {field: value for field, value in REQUEST.items() if field != missing}
    reply = backend.client.post("/household/start", json=body)
    assert reply.json() == {"job_id": "job"}
    with pytest.raises(KeyError, match=missing):
        backend.endpoint.compute_household_sweep(backend.jobs.pop())
