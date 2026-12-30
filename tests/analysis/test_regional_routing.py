"""Exercise regional routing without loading Modal or a real dataset."""

import ast
import re
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
ENDPOINT = ROOT / "scripts/modal_cpid_endpoint.py"


def test_no_retired_regional_uris():
    retired = re.compile(r"policyengine-us-data/(?:states|districts)/")
    offenders = []
    for folder in ("analysis", "scripts"):
        for path in (ROOT / folder).rglob("*.py"):
            tree = ast.parse(path.read_text(encoding="utf-8"))
            for node in ast.walk(tree):
                if (
                    isinstance(node, ast.Constant)
                    and isinstance(node.value, str)
                    and retired.search(node.value)
                ):
                    offenders.append(str(path.relative_to(ROOT)))
                    break
    assert not offenders


def test_districts_from_state_slice():
    # Run the endpoint's actual path helper and district aggregation in
    # isolation from the rest of the economy simulation and Modal decorators.
    tree = ast.parse(ENDPOINT.read_text(encoding="utf-8"))
    functions = {n.name: n for n in tree.body if isinstance(n, ast.FunctionDef)}
    district = next(
        n
        for n in functions["compute_economy"].body
        if isinstance(n, ast.Try) and "district_rows.append" in ast.unparse(n)
    )
    households = pd.DataFrame(
        {"household_id": [3, 1, 2], "congressional_district_geoid": [602, 601, 602]}
    )
    scope = {
        "MICROCOSM_REVISION": "synthetic",
        "np": np,
        "_dataset": lambda: SimpleNamespace(household=households),
        "bl": {
            "hh_id": np.array([1, 2, 3]),
            "person_hh_id": np.array([3, 1, 2, 1]),
            "hh_net_income": np.zeros(3),
        },
        "sim_reform": None,
        "household_weight": np.array([1, 2, 4]),
        "person_weight": np.array([4, 1, 2, 1]),
        "child_mask": np.array([True, False, False, True]),
        "person_gain": np.zeros(4),
        "pov_bl_arr": np.zeros(4),
        "pov_rf_arr": np.zeros(4),
        "_rate": lambda values, mask: 0,
        "_lifted": lambda mask: 0,
        "district_rows": [],
    }
    body = [functions["_state_slice_path"], *district.body]
    code = compile(ast.Module(body, []), str(ENDPOINT), "exec")
    exec(code, scope)  # noqa: S102 - only the local endpoint blocks selected above
    with patch("os.path.exists", return_value=True):
        assert scope["_state_slice_path"]("CA") == "/slices/syntheti/CA.h5"
    assert [
        (r["geoid"], r["households"], r["residents"], r["child_population"])
        for r in scope["district_rows"]
    ] == [("0601", 1, 2, 1), ("0602", 6, 6, 4)]
