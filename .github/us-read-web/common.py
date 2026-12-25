"""Test-only. Import the repo's whole backend file with the stand-in modal package."""
import ast, os, sys
from pathlib import Path
HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path[:0] = [str(HERE / "stub"), str(REPO / "scripts")]

def build_rev():
    for node in ast.walk(ast.parse((REPO / "scripts/modal_cpid_endpoint.py").read_text())):
        if isinstance(node, ast.Dict):
            for k, v in zip(node.keys, node.values):
                if isinstance(k, ast.Constant) and k.value == "CPID_BUILD_REV": return ast.literal_eval(v)
    raise SystemExit("CPID_BUILD_REV not found")

def endpoint():
    os.environ["CPID_BUILD_REV"] = build_rev()
    import modal
    assert modal.STUB
    import modal_cpid_endpoint
    return modal_cpid_endpoint
