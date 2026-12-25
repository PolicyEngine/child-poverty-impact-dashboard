"""Test-only (branches us-read-*, never merged): a stand-in for the modal package.

The whole scripts/modal_cpid_endpoint.py imports with it. A spawned call runs in
its own Python process, as it would in its own container, and results pass
between processes as pickles, as Modal passes them. Nothing here reaches Modal.
"""
import json, os, pickle, subprocess, sys, uuid
from pathlib import Path

STUB = True
ROOT = Path(os.environ.get("STUB_ROOT", "/tmp/stub"))
JOBS, DICT = ROOT / "jobs", ROOT / "dict"
JOBS.mkdir(parents=True, exist_ok=True); DICT.mkdir(parents=True, exist_ok=True)
RUNNER = Path(__file__).resolve().parents[1] / "job.py"


class exception:
    class OutputExpiredError(Exception):
        pass


class _Chain:
    def __init__(self): self.packages = []
    def pip_install(self, *packages, **kw):
        self.packages += packages
        return self
    def __getattr__(self, name): return lambda *a, **k: self


class Image:
    @staticmethod
    def debian_slim(*a, **k): return _Chain()


class _Call:
    def __init__(self, object_id): self.object_id = object_id
    def get(self, timeout=None):
        d = JOBS / self.object_id
        if (d / "out.pkl").exists():
            ok, value = pickle.loads((d / "out.pkl").read_bytes())
            if ok: return value
            raise value
        if (d / "exit").exists(): raise RuntimeError("The process ended with no result: exit " + (d / "exit").read_text())
        if not d.exists(): raise RuntimeError("No such call")
        raise TimeoutError()


class FunctionCall:
    @staticmethod
    def from_id(object_id): return _Call(object_id)


class _Function:
    def __init__(self, f, options): self.f, self.options, self.__name__ = f, options, f.__name__
    def __call__(self, *a, **k): return self.f(*a, **k)
    def spawn(self, *args):
        object_id = "fc-" + uuid.uuid4().hex[:20]
        d = JOBS / object_id; d.mkdir()
        (d / "in.pkl").write_bytes(pickle.dumps((self.__name__, args)))
        cmd = f'"{sys.executable}" "{RUNNER}" "{d}" > "{d}/log.txt" 2>&1; echo $? > "{d}/exit.tmp"; mv "{d}/exit.tmp" "{d}/exit"'
        subprocess.Popen(["bash", "-c", cmd], env={**os.environ, "STUB_CALL_ID": object_id})
        return _Call(object_id)


class App:
    def __init__(self, *a, **k): pass
    def function(self, *a, **options): return lambda f: _Function(f, options)
    def local_entrypoint(self, *a, **k): return lambda f: f


class Volume:
    @staticmethod
    def from_name(*a, **k): return Volume()
    def reload(self): pass
    def commit(self): pass


class _FileDict:
    def _p(self, key):
        import hashlib
        return DICT / hashlib.sha256(key.encode()).hexdigest()
    def __getitem__(self, key):
        try: return pickle.loads(self._p(key).read_bytes())
        except FileNotFoundError: raise KeyError(key)
    def __setitem__(self, key, value):
        t = self._p(key).with_suffix("." + uuid.uuid4().hex); t.write_bytes(pickle.dumps(value)); t.replace(self._p(key))
    def pop(self, key):
        v = self[key]; self._p(key).unlink(missing_ok=True); return v


class Dict:
    @staticmethod
    def from_name(*a, **k): return _FileDict()


class Secret:
    @staticmethod
    def from_name(*a, **k): return None


def asgi_app(*a, **k): return lambda f: f
def current_function_call_id(): return os.environ.get("STUB_CALL_ID")
