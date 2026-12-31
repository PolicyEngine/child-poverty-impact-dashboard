"""Every baseline total compute_economy reads by name is in the baseline cache.

compute_economy reads current-law totals from the per-state baseline cache
(BASELINE_TOTALS in scripts/modal_cpid_endpoint.py). A name the cache lacks
still works — the report builds the baseline simulation to get it — but that
doubles the report's runtime without any error. This test reads the module's
source (importing it would construct the Modal app) and fails when a
``_delta("...")`` or ``_bl_sum("...")`` literal isn't cached.
"""

from __future__ import annotations

import ast
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

ENDPOINT = Path(__file__).resolve().parents[2] / "scripts" / "modal_cpid_endpoint.py"

# Read by name outside BASELINE_TOTALS on purpose: _baseline_total_names()
# adds id_ctc for Idaho, the only state whose report reads it.
ADDED_PER_STATE = {"id_ctc"}


def _module() -> ast.Module:
    return ast.parse(ENDPOINT.read_text())


def _baseline_totals(tree: ast.Module) -> set[str]:
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Name) and t.id == "BASELINE_TOTALS" for t in node.targets
        ):
            return set(ast.literal_eval(node.value))
    raise AssertionError("BASELINE_TOTALS not found")


def _names_read(tree: ast.Module) -> set[str]:
    fn = next(
        n
        for n in tree.body
        if isinstance(n, ast.FunctionDef) and n.name == "compute_economy"
    )
    names = set()
    for node in ast.walk(fn):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id in {"_delta", "_bl_sum"}
            and node.args
            and isinstance(node.args[0], ast.Constant)
            and isinstance(node.args[0].value, str)
        ):
            names.add(node.args[0].value)
    return names


def test_compute_economy_reads_only_cached_baseline_totals():
    tree = _module()
    cached = _baseline_totals(tree) | ADDED_PER_STATE
    read = _names_read(tree)
    assert read, "found no _delta/_bl_sum calls; did compute_economy change shape?"
    missing = sorted(read - cached)
    assert not missing, (
        f"compute_economy reads {missing} from the baseline, but BASELINE_TOTALS "
        "doesn't cache them; add them there and bump CPID_BUILD_REV"
    )


def _warm_baseline(root: str, commit):
    """warm_baseline and its cache code, without the Modal app around them."""
    tree = _module()
    names = {"warm_baseline", "_baseline_for", "_baseline_path"}
    tree.body = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in names]
    assert {n.name for n in tree.body} == names
    for node in tree.body:
        node.decorator_list = []
    ns = {
        "BASELINE_ROOT": root,
        "baseline_volume": SimpleNamespace(reload=lambda: None, commit=commit),
        "_state_slice_path": lambda state: "",
        "_load_slice": lambda path: None,
        "_compute_baseline": lambda *a: {"hh_id": np.arange(3)},
    }
    exec(compile(tree, str(ENDPOINT), "exec"), ns)  # noqa: S102 - only the local helpers
    return ns["warm_baseline"]


def test_a_warm_up_reports_what_it_saved_and_what_it_found(tmp_path):
    warm = _warm_baseline(str(tmp_path), lambda: None)
    assert warm("WY", 2026)["status"] == "baseline computed and cached"
    assert warm("WY", 2026)["status"] == "baseline loaded from cache"


def test_a_warm_up_that_could_not_save_counts_as_failed(tmp_path):
    # A report can do without the cache; warm_baselines counts exceptions as failures.
    def no_room():
        raise OSError("no room")

    with pytest.raises(RuntimeError, match="WY 2026: .*no room"):
        _warm_baseline(str(tmp_path), no_room)("WY", 2026)
