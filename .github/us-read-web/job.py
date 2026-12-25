"""Test-only. One spawned call in its own process: run it, store its result, record time and memory."""
import json, pickle, sys, threading, time
from pathlib import Path
import common

d = Path(sys.argv[1]); peak = [0.0]; done = threading.Event()
def watch():
    while not done.wait(2):
        s = Path("/proc/self/status")
        if s.exists():
            v = {l.split(":")[0]: l.split()[1] for l in s.read_text().splitlines() if l.startswith(("VmRSS", "VmSwap"))}
            peak[0] = max(peak[0], sum(map(int, v.values())) / 1024**2)
threading.Thread(target=watch, daemon=True).start()
t0 = time.perf_counter(); e = common.endpoint()
name, args = pickle.loads((d / "in.pkl").read_bytes())
try: out = (True, getattr(e, name)(*args))
except Exception as exc:
    import traceback; traceback.print_exc(); out = (False, exc)
(d / "meta.json").write_text(json.dumps({"function": name, "seconds": round(time.perf_counter() - t0, 1), "peak_gib": round(peak[0], 2)}))
t = d / "out.tmp"; t.write_bytes(pickle.dumps(out)); t.replace(d / "out.pkl"); done.set()
