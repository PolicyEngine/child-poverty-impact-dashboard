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
import re
from pathlib import Path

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


def test_slice_path_reads_the_slice_tag():
    tree = _tree()
    fn = next(
        n
        for n in tree.body
        if isinstance(n, ast.FunctionDef) and n.name == "_state_slice_path"
    )
    names = {n.id for n in ast.walk(fn) if isinstance(n, ast.Name)}
    assert "SLICE_TAG" in names
    assert "MICROCOSM_REVISION" not in names


def test_release_names_the_build_hash():
    tree = _tree()
    assert _string(tree, "MICROCOSM_REVISION") in _string(tree, "MICROCOSM_RELEASE")
    assert _string(tree, "SLICE_TAG").startswith(_string(tree, "MICROCOSM_REVISION"))


def test_hugging_face_revision_is_a_commit():
    # A branch such as main moves; a commit pins the file's bytes.
    assert re.fullmatch(r"[0-9a-f]{40}", _string(_tree(), "MICROCOSM_HF_REVISION"))


def test_build_rev_names_the_slices_and_model_pin():
    tree = _tree()
    rev = _build_rev(tree)
    assert rev.endswith("+" + _string(tree, "SLICE_TAG"))
    assert f"pe-us-{_pe_us_pin(tree)}+" in rev


def test_pandas_is_pinned():
    # Slices are checked by reading them back with one pandas version, so the
    # backend has to read them with a named one too.
    pins = [
        node.value
        for node in ast.walk(_tree())
        if isinstance(node, ast.Constant) and str(node.value).startswith("pandas")
    ]
    assert len(pins) == 1 and re.fullmatch(r"pandas==\d+\.\d+\.\d+", pins[0]), pins
