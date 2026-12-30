"""Exercise the actual start route with in-memory Modal services."""

import importlib.util
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from unittest.mock import MagicMock, Mock

import pytest

ENDPOINT = Path(__file__).parents[2] / "scripts/modal_cpid_endpoint.py"
CA = {"state": "CA", "year": 2026}


class Cache(dict):
    def put(self, key, value, *, skip_if_exists):
        assert skip_if_exists
        return self.setdefault(key, value) is value


@pytest.fixture
def service(monkeypatch):
    service = Mock()
    service.cache = Cache()
    service.spawn.side_effect = [Mock(object_id=i) for i in "ABC"]
    service.modal.FunctionCall.from_id.return_value.get.side_effect = TimeoutError
    modal = MagicMock()
    modal.exception.ConnectionError = ConnectionError
    modal.exception.ServiceError = OSError
    modal.FunctionCall = service.modal.FunctionCall
    modal.App.return_value.function.return_value = lambda f: f
    modal.asgi_app.return_value = lambda f: f
    monkeypatch.setitem(sys.modules, "modal", modal)
    spec = importlib.util.spec_from_file_location("endpoint", ENDPOINT)
    endpoint = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(endpoint)
    endpoint.results_cache = service.cache
    endpoint.compute_economy = service
    endpoint._supabase_get = lambda key: None
    endpoint._supabase_put = service.backfill
    api = endpoint.web()
    service.start = next(r.endpoint for r in api.routes if r.path == "/economy/start")
    service.key = endpoint._cache_key("economy", CA)
    return service


def test_overlapping_starts_and_completion(service):
    entered, release = Event(), Event()

    def spawn(payload):
        entered.set()
        assert release.wait(5)
        return Mock(object_id="A" if payload == CA else "B")

    service.spawn.side_effect = spawn
    with ThreadPoolExecutor(2) as pool:
        first = pool.submit(service.start, CA)
        assert entered.wait(5)
        second = pool.submit(service.start, CA)
        release.set()
        assert first.result() == second.result() == {"job_id": "A"}
    service.spawn.assert_called_once_with(CA)
    assert service.start(dict(CA, year=2027)) == {"job_id": "B"}
    service.cache[service.key] = {"done": True}
    assert service.start(CA) == {"job_id": "cache:" + service.key}
    assert service.spawn.call_count == 2
    service.backfill.assert_called_once()


@pytest.mark.parametrize("failure", [RuntimeError, LookupError, None])
def test_replace_terminal_call_once(service, failure):
    assert service.start(CA) == {"job_id": "A"}
    get = service.modal.FunctionCall.from_id.return_value.get
    get.side_effect = [failure, TimeoutError]
    assert service.start(CA) == service.start(CA) == {"job_id": "B"}
    assert service.spawn.call_count == 2


def test_completion_during_probe(service):
    service.start(CA)

    def complete(timeout):
        service.cache[service.key] = {"done": True}

    service.modal.FunctionCall.from_id.return_value.get.side_effect = complete
    assert service.start(CA) == {"job_id": "cache:" + service.key}
    service.spawn.assert_called_once()


def test_abandoned_reservation(service):
    service.cache["reserve:" + service.key + ":initial"] = 0
    assert service.start(CA) == service.start(CA) == {"job_id": "A"}
    service.spawn.assert_called_once()
