"""The share store never takes a household, or gives one out by number.

Short links use counting ids, so anyone can read a stored report by trying
numbers. These tests run the backend's own web app over a stand-in for the
Supabase table; nothing here reaches a real store.

The backend module constructs a Modal app at import, so the web app and the
functions it uses are read from its source instead of imported.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest
import requests
from fastapi.testclient import TestClient

ENDPOINT = Path(__file__).resolve().parents[2] / "scripts" / "modal_cpid_endpoint.py"
STATEWIDE = {
    "states": ["AL"],
    "populationType": "statewide",
    "household": None,
    "selectedReforms": ["al_eitc"],
    "year": 2026,
}
HOUSEHOLD = {
    **STATEWIDE,
    "populationType": "household",
    "household": {
        "state": "AL",
        "year": 2026,
        "adults": [{"age": 41}],
        "children": [{"age": 5}],
        "income": {"employment_income": 33333},
    },
}


class Reply:
    ok = True

    def __init__(self, rows):
        self.rows = rows

    def json(self):
        return self.rows


@pytest.fixture
def store(monkeypatch):
    """The rows of the table, filled and read through the backend's requests."""
    rows: list[dict] = []

    def post(url, json, **_):
        assert url == "https://store.invalid/rest/v1/cpid_share_links"
        rows.append({"id": len(rows) + 1, **json})
        return Reply(rows[-1:])

    def get(url, params, **_):
        assert url == "https://store.invalid/rest/v1/cpid_share_links"
        [(field, value)] = [(k, v) for k, v in params.items() if k != "select"]
        wanted = value.removeprefix("eq.")
        # The id column holds integers, so the database reads "06" as 6.
        wanted = int(wanted) if field == "id" else wanted
        return Reply([r for r in rows if r[field] == wanted])

    monkeypatch.setattr(requests, "post", post)
    monkeypatch.setattr(requests, "get", get)
    monkeypatch.setenv("CPID_SUPABASE_ENABLED", "1")
    monkeypatch.setenv("SUPABASE_URL", "https://store.invalid")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "made-up")
    return rows


@pytest.fixture
def client(store):
    tree = ast.parse(ENDPOINT.read_text())
    keep = []
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and (
            node.name in ("web", "_supabase_cfg") or node.name.startswith("_share_")
        ):
            node.decorator_list = []
            keep.append(node)
        elif isinstance(node, ast.Assign) and node.targets[0].id.startswith("_ALLOW_"):
            keep.append(node)
    names: dict = {}
    exec(compile(ast.Module(body=keep, type_ignores=[]), str(ENDPOINT), "exec"), names)
    return TestClient(names["web"]())


def test_a_report_with_a_household_is_refused(client, store):
    reply = client.post("/share", json={"config": HOUSEHOLD})
    assert reply.status_code == 422
    assert store == []


@pytest.mark.parametrize("household", [None, {}, "missing"])
def test_a_report_without_a_household_is_stored_and_opens_by_number(client, household):
    config = {**STATEWIDE, "household": household}
    if household == "missing":
        del config["household"]
    reply = client.post("/share", json={"config": config})
    assert reply.json() == {"id": 1}
    assert client.get("/share/1").json() == {"config": config}


def test_a_stored_household_opens_by_slug_but_not_by_number(client, store):
    store.append({"id": 6, "slug": "0a1b2c3d4e", "config": HOUSEHOLD})
    by_number = client.get("/share/6")
    unknown = client.get("/share/7")
    assert by_number.status_code == unknown.status_code == 404
    # Nothing tells a reader that the number exists.
    assert by_number.json() == unknown.json()
    assert client.get("/share/0a1b2c3d4e").json() == {"config": HOUSEHOLD}


@pytest.mark.parametrize("number", ["6 ", "%206", "06", "+6", "6.0", "٦"])
def test_other_ways_to_write_the_number_do_not_open_it(client, store, number):
    store.append({"id": 6, "slug": "0a1b2c3d4e", "config": HOUSEHOLD})
    assert client.get(f"/share/{number}").status_code == 404
