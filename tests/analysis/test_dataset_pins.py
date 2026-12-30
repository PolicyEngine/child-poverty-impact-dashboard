"""The backend's dataset pins agree with each other and with the slice folder.

Two Microcosm builds can share a hash (the 18 and 19 December 2026 ACS-local
builds are both 15dab735d), so the backend reads slices from an explicit
SLICE_TAG folder, never from a cut of the hash. CPID_BUILD_REV keys the
results and baseline caches, so it must change whenever the slices or the
policyengine-us pin change. This test reads the module's source (importing it
would construct the Modal app).
"""

from __future__ import annotations

import ast
import json
import re
from pathlib import Path

import pytest

ENDPOINT = Path(__file__).resolve().parents[2] / "scripts" / "modal_cpid_endpoint.py"


def _tree() -> ast.Module:
    return ast.parse(ENDPOINT.read_text())


def _constant(tree: ast.Module, name: str) -> ast.expr:
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Name) and t.id == name for t in node.targets
        ):
            return node.value
    raise AssertionError(f"{name} not found")


def _string(tree: ast.Module, name: str) -> str:
    node = _constant(tree, name)
    assert isinstance(node, ast.Constant) and isinstance(node.value, str), (
        f"{name} should be a plain string literal"
    )
    return node.value


def _build_rev(tree: ast.Module) -> str:
    for node in ast.walk(tree):
        if isinstance(node, ast.Dict):
            for key, value in zip(node.keys, node.values):
                if isinstance(key, ast.Constant) and key.value == "CPID_BUILD_REV":
                    return ast.literal_eval(value)
    raise AssertionError("CPID_BUILD_REV not found")


def _pe_us_pin(tree: ast.Module) -> str:
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            match = re.fullmatch(r"policyengine-us==(\S+)", node.value)
            if match:
                return match.group(1)
    raise AssertionError("policyengine-us pin not found")


def test_slices_come_from_the_whole_slice_tag(monkeypatch):
    # Run the function itself, so a path built from part of the tag fails.
    tree = _tree()
    fn = next(
        n
        for n in tree.body
        if isinstance(n, ast.FunctionDef) and n.name == "_state_slice_path"
    )
    scope = {"SLICE_TAG": "15dab735d-1219"}
    exec(compile(ast.Module([fn], []), str(ENDPOINT), "exec"), scope)
    monkeypatch.setattr("os.path.exists", lambda path: True)
    assert scope["_state_slice_path"]("WY") == "/slices/15dab735d-1219/WY.h5"


def test_slice_tag_names_the_release_by_hash_and_day():
    # The 18 and 19 December builds share a hash, so the day has to match too.
    tree = _tree()
    build, day = _string(tree, "SLICE_TAG").split("-")
    assert build == _string(tree, "MICROCOSM_REVISION")
    assert re.search(rf"-{build}-\d{{4}}{day}T\d{{6}}Z$", _string(tree, "MICROCOSM_RELEASE"))


def test_hugging_face_revision_is_a_commit():
    # A branch such as main moves; a commit pins the file's bytes.
    assert re.fullmatch(r"[0-9a-f]{40}", _string(_tree(), "MICROCOSM_HF_REVISION"))


def test_build_rev_names_the_slices_and_model_pin():
    tree = _tree()
    rev = _build_rev(tree)
    assert rev.endswith("+" + _string(tree, "SLICE_TAG"))
    assert f"pe-us-{_pe_us_pin(tree)}+" in rev


@pytest.mark.parametrize("package", ["pandas", "tables"])
def test_slices_are_read_with_the_version_that_wrote_them(package):
    # The slicing workflow writes every slice and reads it back with one version.
    # Another pandas can read the same text differently, and PyTables 3.12.0
    # writes different bytes for the same input.
    pins = [
        node.value
        for node in ast.walk(_tree())
        if isinstance(node, ast.Constant) and str(node.value).startswith(f"{package}==")
    ]
    workflow = (ENDPOINT.parents[1] / ".github/workflows/slice-microcosm.yml").read_text()
    assert pins == re.findall(rf"{package}==[\d.]+", workflow)
    assert len(pins) == 1
    # Local analysis and CI read the same files, so they use it too.
    root = ENDPOINT.parents[1]
    assert re.findall(rf'"({package}[=><~]=[\d.]+)"', (root / "pyproject.toml").read_text()) == pins
    ci = (root / ".github/workflows/ci.yml").read_text()
    installs = [line for line in ci.splitlines() if "pip install" in line and "policyengine-us==" in line]
    assert installs and all(f'"{pins[0]}"' in line for line in installs)


def test_about_page_table_names_the_pinned_release():
    # The table's rates come from the release the backend reads. Refresh
    # frontend/data/state-child-poverty.json when the release changes.
    table = json.loads(
        (ENDPOINT.parents[1] / "frontend/data/state-child-poverty.json").read_text()
    )
    now = re.search(
        r"now2026 and now2024: (\S+)\. Both with policyengine-us (\S+),",
        table["_source"],
    )
    assert now, "the table's _source should name its release and model version"
    assert now.groups() == (
        _string(_tree(), "MICROCOSM_RELEASE"),
        _pe_us_pin(_tree()),
    )
    assert len({row["state"] for row in table["states"]}) == 51


def test_the_backend_raises_pythons_recursion_limit_as_it_loads():
    # At module level, so it holds in every container before any calculation.
    lines = [ast.unparse(node) for node in _tree().body]
    limit = next(i for i, line in enumerate(lines) if line == "RECURSION_LIMIT = 3000")
    assert lines[limit + 1] == "sys.setrecursionlimit(max(sys.getrecursionlimit(), RECURSION_LIMIT))"
