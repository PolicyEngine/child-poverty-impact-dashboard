"""Check the largest household's share of a state's result, without Modal or microdata."""

import ast
import importlib.util
import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace
from unittest.mock import MagicMock

import numpy as np
import pandas as pd
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from hypothesis.extra.numpy import arrays


# A busy runner can take longer than Hypothesis's 200 ms limit on one example.
untimed = settings(deadline=None)

ENDPOINT = Path(__file__).resolve().parents[2] / "scripts" / "modal_cpid_endpoint.py"
NAMES = ("_source_household_ids", "_household_net_lifts", "_top_household_share")


def _load_helpers():
    # Importing the whole endpoint would construct the Modal app.
    tree = ast.parse(ENDPOINT.read_text())
    tree.body = [
        node
        for node in tree.body
        if isinstance(node, ast.FunctionDef)
        and node.name in NAMES
    ]
    ns = {}
    exec(compile(tree, str(ENDPOINT), "exec"), ns)  # noqa: S102 - only the local helpers
    return [ns[name] for name in NAMES]


_source_household_ids, _household_net_lifts, _top_household_share = _load_helpers()


def _net_children_lifted(age, weight, baseline, reform):
    # Match compute_economy's independent gross counts.
    children = age < 18
    lifted = float(((baseline & ~reform) * weight * children).sum())
    entered = float(((~baseline & reform) * weight * children).sum())
    return lifted - entered


def _share(age, weight, household, baseline, reform):
    net = _net_children_lifted(age, weight, baseline, reform)
    return _top_household_share(net, age, weight, household, baseline, reform)


@pytest.mark.parametrize("weights, expected", [([3, 4, 3], 0.6), ([2, 4, 2], 0.5)])
def test_siblings_count_together(weights, expected):
    share = _share(
        np.array([0, 8, 17]),
        np.array(weights),
        np.array([987654321, 10, 987654321]),
        np.ones(3, dtype=bool),
        np.zeros(3, dtype=bool),
    )
    assert share == pytest.approx(expected)


@pytest.mark.parametrize("entering, expected", [(6, None), (5, None), (3, 2.5)])
def test_entries_can_cancel_lifts_or_make_share_exceed_one(entering, expected):
    share = _share(
        np.array([8, 9]),
        np.array([5, entering]),
        np.array([12, 34]),
        np.array([True, False]),
        np.array([False, True]),
    )
    assert share == expected


def _table(ids, spines, sources):
    return pd.DataFrame(
        {
            "household_id": ids,
            "household_spine": spines,
            "household_source_id": sources,
        }
    )


def test_copies_of_one_sampled_household_count_together():
    # Households 30 and 10 copy CPS household 7. Household 20 is a different
    # household that happens to carry the same number in the ACS.
    table = _table([10, 20, 30], ["asec_puf", "acs_2024_1yr", "asec_puf"], [7, 7, 7])
    ids = np.array([30, 20, 10, 30])
    source = _source_household_ids(table, ids)
    assert source[0] == source[2] == source[3] != source[1]

    age, weight = np.array([4, 9, 2, 40]), np.array([3, 5, 4, 3])
    before, after = np.ones(4, dtype=bool), np.zeros(4, dtype=bool)
    assert _share(age, weight, ids, before, after) == pytest.approx(5 / 12)
    assert _share(age, weight, source, before, after) == pytest.approx(7 / 12)


def test_a_person_whose_household_is_not_in_the_table_is_an_error():
    with pytest.raises(KeyError):
        _source_household_ids(_table([1], ["asec_puf"], [7]), np.array([1, 2]))


@untimed
@given(st.lists(st.tuples(st.sampled_from("ab"), st.integers(0, 5)), min_size=1), st.data())
def test_source_ids_match_exactly_when_survey_and_number_do(keys, data):
    n = len(keys)
    household = np.array(data.draw(st.permutations(range(100, 100 + n))))
    table = _table(household, [k[0] for k in keys], [k[1] for k in keys])
    rows = np.array(data.draw(st.lists(st.integers(0, n - 1), min_size=1)))
    source = _source_household_ids(table, household[rows])
    for i, a in zip(rows, source):
        for j, b in zip(rows, source):
            assert (a == b) == (keys[i] == keys[j])


def test_share_divides_by_the_net_the_report_shows():
    # Summed as float32, the way the report sums them, these add up to just
    # under 2, so one household is more than half. In float64 it is just under.
    weight = np.array([1, 0.02, 0.81, 0.17], dtype=np.float32)
    before, after = np.ones(4, dtype=bool), np.zeros(4, dtype=bool)
    assert _share(np.full(4, 5), weight, np.arange(4), before, after) > 0.5


def test_no_share_when_the_reported_net_is_zero():
    # In float64 a net of 2**-25 is left, and the share would be 33,554,432.
    weight = np.array([1, 2**-25, 1], dtype=np.float32)
    before = np.array([True, True, False])
    assert _share(np.full(3, 5), weight, np.arange(3), before, ~before) is None


def test_no_share_when_only_rounding_leaves_a_net_lift():
    # Every household lifts as many children as it pushes into poverty, but
    # the float32 sums differ by 2**-23.
    e = 2**-24
    weight = np.array([1, e, e, e, e, 1], dtype=np.float32)
    before = np.array([False, False, False, True, True, True])
    args = np.full(6, 5), weight, np.array([1, 2, 3, 2, 3, 1]), before, ~before
    assert _top_household_share(2**-23, *args) is None


@pytest.mark.parametrize("blank", [None, np.nan, "nan", "None", "", " "])
@pytest.mark.parametrize("column", ["household_spine", "household_source_id"])
def test_a_household_without_a_survey_or_number_is_an_error(column, blank):
    table = _table([1, 2, 3], ["asec_puf"] * 3, ["5", "6", "7"]).astype(object)
    table.loc[[0, 1], column] = blank
    with pytest.raises(ValueError, match="no survey or source number"):
        _source_household_ids(table, np.array([1, 2, 3]))


def test_no_reform():
    baseline = np.array([True, False])
    share = _share(
        np.array([7, 15]), np.array([2, 3]), np.array([1, 2]), baseline, baseline
    )
    assert share is None


def test_household_sums_match_net_lift():
    age = np.array([17, 3, 6, 18, 8])
    weight = np.array([5.5, 1.5, 3, 100, 1])
    ids = np.array([2, 2, 4, 4, 5])
    baseline = np.array([True, False, True, True, False])
    reform = np.array([False, True, False, False, True])
    lifts = _household_net_lifts(age, weight, ids, baseline, reform)
    assert sorted(lifts) == [-1, 3, 4]
    assert lifts.sum() == pytest.approx(
        _net_children_lifted(age, weight, baseline, reform)
    )
    share = _share(age, weight, ids, baseline, reform)
    assert share == pytest.approx(4 / 6)


@st.composite
def populations(draw):
    count = draw(st.integers(1, 200))
    sizes = draw(arrays(int, count, elements=st.integers(1, 6)))
    ids = np.repeat(np.arange(count), sizes)
    age = draw(arrays(int, ids.size, elements=st.integers(0, 100)))
    # Binary fractions keep exact cancellations at zero after rescaling.
    weight = draw(arrays(int, ids.size, elements=st.integers(0, 100_000))) / 4
    baseline = draw(arrays(bool, ids.size))
    reform = draw(arrays(bool, ids.size))
    return age, weight, ids, baseline, reform


@untimed
@given(populations())
def test_conservation_definition_and_bounds(population):
    age, weight, ids, baseline, reform = population
    net = _net_children_lifted(age, weight, baseline, reform)
    lifts = _household_net_lifts(*population)
    assert lifts.sum() == pytest.approx(net)

    # Independent per-person reference for the largest household and the bound.
    expected = np.zeros(ids.max() + 1)
    for a, w, hh, before, after in zip(*population):
        if a < 18:
            expected[hh] += w * (int(before) - int(after))
    positive = expected[expected > 0]
    share = _share(*population)
    if net <= 0 or not positive.size:
        assert share is None
    else:
        assert share == pytest.approx(positive.max() / net)
        assert share >= positive.max() / positive.sum() > 0


@untimed
@given(populations(), st.data(), st.integers(1, 1000))
def test_household_order_scale_and_adults_do_not_matter(population, data, scale):
    age, weight, ids, baseline, reform = population
    share = _share(*population)

    ranks = data.draw(st.permutations(range(ids.max() + 1)))
    order = np.argsort(np.asarray(ranks)[ids], kind="stable")
    shuffled = _share(*(arr[order] for arr in population))
    scaled = _share(age, weight * (scale / 8), ids, baseline, reform)
    adults = age >= 18
    changed_adults = _share(
        age, weight + adults, ids, baseline ^ adults, reform ^ adults
    )
    assert shuffled == scaled == changed_adults == share


# --- compute_economy itself -------------------------------------------------

# Households 30 and 10 are copies of CPS household 7. Household 20 has the
# same number in the ACS. The person in household 40 is an adult.
HOUSEHOLDS = pd.DataFrame(
    {
        "household_id": [10, 20, 30, 40],
        "household_spine": ["asec_puf", "acs_2024_1yr", "asec_puf", "asec_puf"],
        "household_source_id": [7, 7, 7, 8],
        "congressional_district_geoid": ["5600"] * 4,
    }
)
# Household 20 has three children: two are lifted and one enters poverty.
PERSON_HOUSEHOLD = np.array([30, 20, 20, 20, 10, 40])
AGE = np.array([4, 9, 12, 1, 2, 40])
WEIGHT = np.array([3, 5, 2, 5, 4, 6], dtype=np.float32)
POOR_BEFORE = np.array([True, True, True, False, True, True])
POOR_AFTER = np.array([False, False, False, True, False, False])
REFORM = {"gov.contrib.ubi_center.basic_income.amount.person.flat": 2000}


class _ReformSim:
    """Changes who is poor, and nothing else."""

    tax_benefit_system = SimpleNamespace(variables={})
    poor = POOR_AFTER

    def __init__(self, dataset, reform=None):
        pass

    def calculate(self, name, period, map_to=None):
        if name == "household_id":
            return HOUSEHOLDS["household_id"].to_numpy()
        if name == "in_poverty":
            return self.poor.astype(float)
        return np.zeros(len(PERSON_HOUSEHOLD if map_to == "person" else HOUSEHOLDS))


@pytest.fixture
def report(monkeypatch):
    """Run compute_economy on a warm baseline and the given household table."""
    policyengine_us = pytest.importorskip("policyengine_us")
    modal = MagicMock()
    for name in ("function", "local_entrypoint"):
        getattr(modal.App.return_value, name).side_effect = lambda *a, **k: lambda f: f
    modal.asgi_app.side_effect = lambda *a, **k: lambda f: f
    fake = ModuleType("modal")
    fake.__getattr__ = lambda name: getattr(modal, name)
    monkeypatch.setitem(sys.modules, "modal", fake)
    spec = importlib.util.spec_from_file_location("cpid_endpoint_under_test", ENDPOINT)
    endpoint = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(endpoint)

    people, households = np.zeros(len(AGE)), np.zeros(len(HOUSEHOLDS))
    totals = sorted(endpoint._baseline_total_names("WY"))
    baseline = {
        "hh_weight": np.ones(len(HOUSEHOLDS), dtype=np.float32),
        "hh_id": HOUSEHOLDS["household_id"].to_numpy(),
        "hh_net_income": households,
        "age": AGE,
        "person_weight": WEIGHT,
        "in_poverty": POOR_BEFORE,
        "in_deep_poverty": np.zeros(len(AGE), dtype=bool),
        "person_net_income": people,
        "person_hh_size": np.ones(len(AGE)),
        "person_hh_id": PERSON_HOUSEHOLD,
        "total_names": np.array(totals),
        "total_values": np.zeros(len(totals)),
    }

    def run(dataset, reform=REFORM, poor=POOR_AFTER):
        run.stored = []
        monkeypatch.setattr(_ReformSim, "poor", poor)
        monkeypatch.setattr(policyengine_us, "Microsimulation", _ReformSim)
        monkeypatch.setattr(endpoint, "_state_slice_path", lambda state: "")
        monkeypatch.setattr(endpoint, "_load_slice", lambda path: dataset)
        monkeypatch.setattr(endpoint, "_baseline_for", lambda *a, **k: baseline)
        monkeypatch.setattr(endpoint, "_progress_put", lambda *a: None)
        monkeypatch.setattr(
            endpoint, "_result_store_put", lambda kind, payload, r: run.stored.append(r)
        )
        return endpoint.compute_economy({"state": "WY", "year": 2026, "reform": reform})

    return run


def _slice(table):
    return lambda: SimpleNamespace(household=table)


def test_report_shares_out_the_net_and_counts_copies_together(report):
    result = report(_slice(HOUSEHOLDS))
    poverty = result["poverty"]
    assert (poverty["children_lifted"], poverty["children_entering"]) == (14, 5)
    # CPS household 7 lifts 3 + 4, and ACS household 7 lifts 5 + 2 - 5. Counting
    # the copies apart would give 4 of 9, and the gross count 7 of 14.
    assert poverty["top_household_share"] == pytest.approx(7 / 9)
    assert report.stored == [result]


def test_report_has_a_share_only_when_the_net_is_positive(report):
    # A child in household 20 enters poverty. One copy's child is lifted, then
    # the other copy's too, so the net is 3 - 5, then 3 + 4 - 5.
    poor = POOR_BEFORE.copy()
    poor[3], poor[0] = True, False
    assert report(_slice(HOUSEHOLDS), poor=poor)["poverty"]["top_household_share"] is None
    poor[4] = False
    assert report(_slice(HOUSEHOLDS), poor=poor)["poverty"]["top_household_share"] == 3.5


@pytest.mark.parametrize(
    "table",
    [
        HOUSEHOLDS.drop(columns="household_spine"),
        HOUSEHOLDS.drop(columns="household_source_id"),
        HOUSEHOLDS.assign(household_source_id=[7, None, None, 8]),
        pd.concat([HOUSEHOLDS, HOUSEHOLDS.head(1)]),
        HOUSEHOLDS.iloc[1:],
    ],
    ids=["no spine", "no source id", "blank ids", "repeated household", "missing household"],
)
def test_report_survives_a_table_the_share_cannot_use(report, table):
    result = report(_slice(table))
    assert report.stored == [result]
    assert result["poverty"].pop("top_household_share") is None
    expected = report(_slice(HOUSEHOLDS))
    del expected["poverty"]["top_household_share"]
    assert result["poverty"] == expected["poverty"]


def _opens(times):
    """A slice that can be opened this many times, then fails."""
    left = iter(range(times))

    def dataset():
        if next(left, None) is None:
            raise OSError("slice unavailable")
        return SimpleNamespace(household=HOUSEHOLDS)

    return dataset


def test_the_share_never_opens_the_slice_again(report):
    # Without the share, a report opens the slice twice: for the reform
    # simulation and for the districts.
    result = report(_opens(2))
    assert result["poverty"]["top_household_share"] == pytest.approx(7 / 9)
    assert [d["geoid"] for d in result["districts"]] == ["5600"]


def test_a_report_without_the_household_table_is_returned_but_not_stored(report):
    result = report(_opens(1))
    assert result["poverty"]["children_lifted"] == 14
    assert result["poverty"]["top_household_share"] is None
    assert result["districts"] == []
    assert report.stored == []


def test_report_with_no_reform_has_no_share(report):
    poverty = report(_opens(1), reform=None)["poverty"]
    assert poverty["children_lifted"] == 0
    assert poverty["top_household_share"] is None
