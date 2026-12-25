"""Test-only. Act as the browser: start each report, poll it, ask again, then try requests the server should refuse.
    python client.py ST FILE KEY...
Prints checks, times and memory only; results go to out/ and leave the runner encrypted."""
import json, os, sys, time, urllib.error, urllib.request
from pathlib import Path
BASE, ORIGIN = "http://127.0.0.1:8000", "https://policyengine.org"
st, which, keys = sys.argv[1], sys.argv[2], sys.argv[3:]
P = json.loads((Path(__file__).parent / "payloads.json").read_text()); OUT = Path("out"); OUT.mkdir(exist_ok=True); bad = []
JOBS = Path(os.environ["STUB_ROOT"]) / "jobs"

def call(path, body=None, origin=ORIGIN):
    r = urllib.request.Request(BASE + path, data=None if body is None else json.dumps(body).encode(), headers={"Content-Type": "application/json", "Origin": origin})
    try:
        with urllib.request.urlopen(r, timeout=120) as f: return f.status, json.loads(f.read()), f.headers.get("access-control-allow-origin")
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b"{}"), e.headers.get("access-control-allow-origin")

def check(name, ok, extra=""):
    print(("PASS " if ok else "FAIL ") + name, extra, flush=True)
    if not ok: bad.append(name)

def run(route, body, limit=9000):
    t0 = time.time(); s, j, cors = call(f"/{route}/start", body)
    if s != 200: return s, j, 0, [], cors, ""
    stages, job = [], j["job_id"]
    while time.time() - t0 < limit:
        s, r, _ = call(f"/{route}/status/{job}")
        if s != 200 or r["status"] != "computing": return s, r, round(time.time() - t0, 1), stages, cors, job
        if r.get("stage") and r["stage"] not in stages: stages.append(r["stage"])
        time.sleep(3)
    return 0, {"status": "gave up"}, limit, stages, cors, job

s, h, _ = call("/healthz"); check("healthz", s == 200 and h["ok"] and h["dataset_release"].endswith("20261219T042828Z") and h["policyengine_us"] == "2.147.3", json.dumps({k: h.get(k) for k in ("policyengine_us", "dataset_release", "build_rev", "supabase")}))
timing = []
for key in keys:
    body = P[key]["payload"]; s, r, secs, stages, cors, job = run("economy", body); ok = s == 200 and r["status"] == "ok"
    meta = json.loads((JOBS / job / "meta.json").read_text()) if job and (JOBS / job / "meta.json").exists() else {}
    check(f"report {key}", ok, f"{secs}s, process {meta.get('seconds')}s, peak {meta.get('peak_gib')} GiB, {len(stages)} stages seen" + ("" if ok else " " + json.dumps(r)[:300]))
    timing.append({"key": key, "file": which, "wall": secs, **meta, "stages": stages})
    if not ok: continue
    x = r["result"]; f = x["fiscal"]; k = f["stacked"]; (OUT / f"{which}_{key}.json").write_text(json.dumps({"payload": body, "result": x}, indent=1))
    check(f"  site may read it", cors == ORIGIN)
    if k:
        fed = k["base_federal"] + sum(q["federal"] for q in k["rows"]); sta = k["base_state"] + sum(q["state"] for q in k["rows"])
        check("  credits add up to the total", abs(fed + sta - f["total_budgetary_impact"]) <= 1 + 1e-9 * abs(f["total_budgetary_impact"]), f"{len(k['rows'])} credits in order {k['order']}")
    check("  poverty, districts and deciles are there", 0 < x["poverty"]["child_baseline_rate"] < 100 and len(x["districts"] or []) >= 1 and len(x["distributional"]["deciles"]) == 10)
    s2, r2, secs2, _, _, job2 = run("economy", body); check("  asking again returns the stored result", job2.startswith("cache:") and r2.get("result") == x, f"{secs2}s")
bads = json.loads(json.dumps(P[keys[0]]["payload"])); bads["reform"][next(iter(bads["reform"]))] = "import os"
s, j, _ = call("/economy/start", bads); check("text in a number is refused", s == 400, str(s))
s, j, _ = call("/economy/status/fc-doesnotexist"); check("an unknown job gives an error, not a hang", s == 200 and j["status"] == "error", f"{s} {j.get('status')}")
s, j, _ = call("/share/999999999999"); check("a number that can't exist gives 404", s == 404, str(s))
s, j, _ = call("/share", {"config": {"populationType": "household", "household": {"age": 1}, "selectedReforms": []}}); check("a household report can't be stored", s == 422, str(s))
s, j, _ = call("/share", {"config": {"populationType": "statewide", "household": None, "selectedReforms": ["ca_eitc"]}}); check("with no store, sharing says so", s == 503, str(s))
s, j, c = call("/healthz", origin="https://example.com"); check("other sites may not read it", c is None, str(c))
s, r, secs, _, _, _ = run("household", {"reform": P[keys[0]]["payload"]["reform"], "dependent_exemption_reform": None, "year": 2026, "state": st, "married": False, "head_age": 30, "spouse_age": None, "dependent_ages": [2, 7], "income_range": [0, 10000, 20000, 40000, 80000]}, 900); check("household report", s == 200 and r["status"] == "ok", f"{secs}s" + ("" if r.get("status") == "ok" else " " + json.dumps(r)[:300]))
(OUT / f"{which}_{st}_timing.json").write_text(json.dumps({"state": st, "file": which, "health": h, "reports": timing, "failed": bad}, indent=1))
print("FAILED: " + ", ".join(bad) if bad else "ALL CHECKS PASSED"); sys.exit(bool(bad))
