"""Check the statewide concentration measure without loading Modal or microdata."""

import ast
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from hypothesis import given
from hypothesis import strategies as st
from hypothesis.extra.numpy import arrays


NAMES = ("_source_household_ids", "_household_net_lifts", "_top_household_share")


def _load_helpers():
    # Importing the whole endpoint would construct the Modal app.
    path = Path(__file__).resolve().parents[2] / "scripts" / "modal_cpid_endpoint.py"
    tree = ast.parse(path.read_text())
    tree.body = [
        node
        for node in tree.body
        if isinstance(node, ast.FunctionDef)
        and node.name in NAMES
    ]
    ns = {}
    exec(compile(tree, str(path), "exec"), ns)  # noqa: S102 - only the local helpers
    return [ns[name] for name in NAMES]


_source_household_ids, _household_net_lifts, _top_household_share = _load_helpers()


def _net_children_lifted(age, weight, baseline, reform):
    # Match compute_economy's independent gross counts.
    children = age < 18
    lifted = float(((baseline & ~reform) * weight * children).sum())
    entered = float(((~baseline & reform) * weight * children).sum())
    return lifted - entered


@pytest.mark.parametrize("weights, expected", [([3, 4, 3], 0.6), ([2, 4, 2], 0.5)])
def test_siblings_count_together(weights, expected):
    share = _top_household_share(
        np.array([0, 8, 17]),
        np.array(weights),
        np.array([987654321, 10, 987654321]),
        np.ones(3, dtype=bool),
        np.zeros(3, dtype=bool),
    )
    assert share == pytest.approx(expected)


@pytest.mark.parametrize("entering, expected", [(6, None), (5, None), (3, 2.5)])
def test_entries_can_cancel_lifts_or_make_share_exceed_one(entering, expected):
    share = _top_household_share(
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
    assert _top_household_share(age, weight, ids, before, after) == pytest.approx(5 / 12)
    assert _top_household_share(age, weight, source, before, after) == pytest.approx(7 / 12)


def test_a_person_whose_household_is_not_in_the_table_is_an_error():
    with pytest.raises(KeyError):
        _source_household_ids(_table([1], ["asec_puf"], [7]), np.array([1, 2]))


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


def test_no_reform():
    baseline = np.array([True, False])
    share = _top_household_share(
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
    share = _top_household_share(age, weight, ids, baseline, reform)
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
    share = _top_household_share(*population)
    if net <= 0 or not positive.size:
        assert share is None
    else:
        assert share == pytest.approx(positive.max() / net)
        assert share >= positive.max() / positive.sum() > 0


@given(populations(), st.data(), st.integers(1, 1000))
def test_household_order_scale_and_adults_do_not_matter(population, data, scale):
    age, weight, ids, baseline, reform = population
    share = _top_household_share(*population)

    ranks = data.draw(st.permutations(range(ids.max() + 1)))
    order = np.argsort(np.asarray(ranks)[ids], kind="stable")
    shuffled = _top_household_share(*(arr[order] for arr in population))
    scaled = _top_household_share(age, weight * (scale / 8), ids, baseline, reform)
    adults = age >= 18
    changed_adults = _top_household_share(
        age, weight + adults, ids, baseline ^ adults, reform ^ adults
    )
    assert shuffled == scaled == changed_adults == share
