"""Modal-hosted compute backend for the Child Poverty Impact Dashboard.

Mirrors the spawn-and-poll pattern that ``refundable-credit-conversion``
uses: the browser POSTs a job to ``/economy/start`` (or
``/household/start``), gets back a ``job_id``, then GETs
``/economy/status/{job_id}`` until ``status`` flips from ``computing``
to ``ok`` / ``error``. Heavy ``Microsimulation`` calls run as spawned
Modal functions so each HTTP request itself stays under the per-request
wall-clock limit.

Two job types:

* ``/economy``  — full statewide microsimulation (poverty, fiscal,
  distributional). The browser sends the reform as a flat dict
  (``{param.path: value | {date: value}}``); the endpoint canonicalises
  via ``Reform.from_dict`` — no PolicyEngine /us/policy round-trip.

* ``/household`` — single-household sweep across employment income
  ($0–$400k). Returns both baseline and reform results at each step.

Deploy with::

    modal deploy scripts/modal_cpid_endpoint.py

The persistent URL Modal prints is what to put in
``NEXT_PUBLIC_MODAL_CPID_URL`` (frontend ``.env.local`` and the Vercel
project's environment variables).

Test locally with::

    modal serve scripts/modal_cpid_endpoint.py
"""

from __future__ import annotations

import sys

import modal

# One variable can need dozens of others, each a few calls deep, and some
# totals count an error as no change. Python's own limit is 1,000. jedi, which
# core installs, raised it to 3,000 until 0.20.1. policyengine-us has done so
# itself since its PR #12446 (December 2026), after the version pinned below.
RECURSION_LIMIT = 3000
sys.setrecursionlimit(max(sys.getrecursionlimit(), RECURSION_LIMIT))

# Modal's client passes this one on when its server drops a connection.
try:
    from grpclib.exceptions import StreamTerminatedError
except ImportError:
    StreamTerminatedError = modal.exception.ConnectionError

# What Modal raises when a request to it doesn't get through. These say
# nothing about a job, which may still be running.
_UNREACHABLE = (
    modal.exception.ConnectionError,
    modal.exception.ServiceError,
    modal.exception.InternalError,
    modal.exception.ResourceExhaustedError,
    StreamTerminatedError,
)

app = modal.App("cpid-backend")

# Pinned for reproducibility — bump deliberately when we want a refresh
# rather than letting Modal grab whatever's latest at build time.
#
# policyengine-us 2.147.3 (2026-11-19) is the first release with #11121,
# which lets the create-state-credit contribs (e.g. a new AL/KY/MS/ND EITC)
# build. Later releases add more Medicaid medically needy work that makes
# statewide reports up to twice as slow (2.231.3 in the December 2026
# comparison in the PR that made this pin), so bump past it only after
# re-timing California. policyengine-core and spm-calculator are pinned to the
# versions 2.147.3 resolved in that comparison.
image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ca-certificates")
    .pip_install(
        "policyengine-us==2.147.3",
        "policyengine-core==3.49.19",
        "spm-calculator==1.1.0",
        "numpy>=1.24.0",
        # The versions that write the slices (slice-microcosm.yml). Another
        # pandas can read some text in the same file differently.
        "pandas==3.1.2",
        "tables==3.11.1",
        "huggingface_hub",
        "fastapi",
        "pydantic>=2",
        # eMudhra CA key compromise (2026-10-20): certifi before 2026.10.19
        # (used by requests for the Supabase calls) trusts the affected roots.
        "certifi>=2026.10.19",
    )
    # Cache-bust marker, and part of every results-cache and baseline-cache
    # key: bump it whenever the pins, the dataset or the compute code change.
    .env({"CPID_BUILD_REV": "2026-12-30-pe-us-2.147.3+15dab735d-1219"})
    .add_local_python_source("number_inputs")
)

# Dataset: the 19 December 2026 county build of Microcosm's ACS-local arm
# (the dense local-area artifact), the rebuild that adds microcosm#1531's
# Census age targets by state. Calibrated to 17,878 targets on the county
# row mapping (consumer_export.json). Adopted once it met the dashboard's
# three bars: it passes Microcosm's release checks (27 of 27), every
# state's under-18 count is within 2% of Census Vintage 2025 for July 2024,
# and the median state's Kish effective sample is at least 331 (measured
# 2026-12-23). The 18 December district build shares the hash 15dab735d,
# so the slice folder carries the build date too. Pre-sliced into 51
# per-state files on the cpid-populace-slices Volume (after a release bump,
# run slice-microcosm.yml, then scripts/upload_state_slices.py). Slices are
# exact partitions — no unit straddles a state boundary.
MICROCOSM_REPO = "policyengine/populace-us"
MICROCOSM_RELEASE = "populace-us-2024-buildo-acs-local-15dab735d-20261219T042828Z"
# Since November 2026 the dataset keeps each build in its own folder
# (listed in releases.json) rather than under a tag, so the file is
# addressed by its path at the commit that published it.
MICROCOSM_FILE = (
    f"releases/microcosm-us-2024-local/{MICROCOSM_RELEASE}/"
    "microcosm_us_2024_acs_local.h5"
)
MICROCOSM_HF_REVISION = "5d986da457223e7546cdee72e6d53ebf2aba4167"
# Short hash of the build, for labels.
MICROCOSM_REVISION = "15dab735d"
# Slice directory on the Volume: /slices/{SLICE_TAG}/{ST}.h5. Set it
# explicitly; never derive it from the hash, which two builds can share.
SLICE_TAG = "15dab735d-1219"

slices_volume = modal.Volume.from_name(
    "cpid-populace-slices", create_if_missing=True
)

# Baseline cache: every report for a state and year compares the reform with
# the same current-law simulation, so its outputs are computed once per
# (CPID_BUILD_REV, state, year) and stored here. A report then builds only
# the reform simulation. Entries are immutable per build rev, like the
# results cache; compute_economy fills a missing entry on first use and
# warm_baselines fills them ahead of time.
baseline_volume = modal.Volume.from_name(
    "cpid-baseline-cache", create_if_missing=True
)
BASELINE_ROOT = "/baseline"


# Results cache: identical (payload, build) pairs return the stored result
# instead of re-simulating. The build rev pins policyengine-us, the Microcosm
# revision, and the compute code, so entries are immutable — a new deploy
# with a bumped CPID_BUILD_REV starts a fresh keyspace and old entries just
# age out unused. This is what makes shared deep links populate instantly
# once anyone has run the same report on the current build (and the seam a
# durable store like Supabase can later replace).
results_cache = modal.Dict.from_name("cpid-results-cache", create_if_missing=True)


# --- Supabase durable store (dark until launch week) -------------------
#
# A second, durable layer behind the Modal Dict: same cache key, same
# immutable-per-build contract, but survives Dict eviction and lets us
# pre-warm all default reports before launch. Modal stays the source of
# truth — Supabase is a pure cache and the dashboard works identically
# with it off.
#
# Dark by default: reads env from the optional `cpid-supabase` Modal
# secret, which is only attached when the deploy opts in
# (CPID_ATTACH_SUPABASE=1 modal deploy ...). Without the secret every
# helper is a no-op. To activate (launch week, after the dataset lock):
#   1. Apply supabase/schema.sql to the project.
#   2. modal secret create cpid-supabase SUPABASE_URL=... \
#        SUPABASE_SERVICE_ROLE_KEY=... CPID_SUPABASE_ENABLED=1
#   3. CPID_ATTACH_SUPABASE=1 PYTHONUTF8=1 modal deploy scripts/modal_cpid_endpoint.py
# See docs/SUPABASE.md.


def _optional_supabase_secrets() -> list:
    """The cpid-supabase secret, attached unconditionally.

    The old deploy-time CPID_ATTACH_SUPABASE opt-in evaluated the env var
    AGAIN when the container re-imports this module (where it is never
    set), so the function declared one dependency while Modal attached
    two — a crash loop ("Function has 1 dependencies but container got 2
    object ids"). The secret exists now, so attach it always; the kill
    switch is CPID_SUPABASE_ENABLED=0 inside the secret.
    """
    return [modal.Secret.from_name("cpid-supabase")]


def _supabase_cfg():
    """(url, service_key) when configured AND enabled, else None."""
    import os

    if os.environ.get("CPID_SUPABASE_ENABLED") != "1":
        return None
    url = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    if not url or not key:
        return None
    return url, key


def _supabase_get(key: str):
    cfg = _supabase_cfg()
    if cfg is None:
        return None
    url, service_key = cfg
    try:
        import requests

        resp = requests.get(
            f"{url}/rest/v1/cpid_impact_results",
            params={"cache_key": f"eq.{key}", "select": "result"},
            headers={
                "apikey": service_key,
                "Authorization": f"Bearer {service_key}",
            },
            timeout=5,
        )
        rows = resp.json() if resp.ok else []
        return rows[0]["result"] if rows else None
    except Exception:  # best-effort, never a failure source
        return None


def _supabase_put(key: str, kind: str, payload: dict, result: dict) -> None:
    cfg = _supabase_cfg()
    if cfg is None:
        return
    url, service_key = cfg
    try:
        import os

        import requests

        requests.post(
            f"{url}/rest/v1/cpid_impact_results",
            json={
                "cache_key": key,
                "kind": kind,
                "build_rev": os.environ.get("CPID_BUILD_REV", "dev"),
                "state": payload.get("state"),
                "year": payload.get("year"),
                "payload": payload,
                "result": result,
            },
            headers={
                "apikey": service_key,
                "Authorization": f"Bearer {service_key}",
                "Prefer": "resolution=merge-duplicates",
            },
            timeout=10,
        )
    except Exception:
        pass


def _share_hash_canonical(config: dict):
    """Config normalized for dedupe hashing (stored config is untouched).

    The same report must always hash the same, but configs built from the
    editor vary in ways that don't change the scenario: selection arrays
    keep click order, `reformLabels` is derived display text, and nulls
    appear or vanish depending on which controls were rendered. Normalize
    all of that away; parameterValues is also pruned to selected reforms so
    values left behind by a deselected option don't fork the hash.
    """

    def strip_nulls(v):
        if isinstance(v, dict):
            out = {k: strip_nulls(x) for k, x in v.items() if x is not None}
            # An entry that only held nulls is the same as no entry.
            return {k: x for k, x in out.items() if x != {}}
        if isinstance(v, list):
            return [strip_nulls(x) for x in v]
        return v

    c = {k: v for k, v in config.items() if k != "reformLabels"}
    selected = c.get("selectedReforms")
    if isinstance(selected, list):
        c["selectedReforms"] = sorted(str(s) for s in selected)
    pv = c.get("parameterValues")
    if isinstance(pv, dict) and isinstance(selected, list):
        c["parameterValues"] = {
            k: v for k, v in pv.items() if k in set(c["selectedReforms"])
        }
    return strip_nulls(c)


def _share_has_household(config: dict) -> bool:
    """Whether a report config holds the household someone entered."""
    return bool(config.get("household"))


def _share_create(config: dict):
    """Store a share config under a short numeric id; returns it.

    Sequential ids by product choice — short memorable links (?r=6)
    beat unguessability here; the stored configs are policy scenarios.
    A report on a household someone entered isn't stored: it keeps its
    own long link, and /share refuses it. The hash slug is still written and
    still resolves, so links minted while slugs were the default keep
    working. Deduped by canonicalized config hash (see
    _share_hash_canonical), so the same report always mints the same id.
    Best-effort: returns None when Supabase is
    off/unreachable and the frontend falls back to the long
    encoded-config link.
    """
    cfg = _supabase_cfg()
    if cfg is None:
        return None
    url, service_key = cfg
    try:
        import hashlib
        import json

        import requests

        canonical = json.dumps(
            _share_hash_canonical(config),
            sort_keys=True,
            separators=(",", ":"),
        )
        config_hash = hashlib.sha256(canonical.encode()).hexdigest()[:32]
        slug = config_hash[:10]
        resp = requests.post(
            f"{url}/rest/v1/cpid_share_links",
            params={"on_conflict": "config_hash"},
            json={
                "config_hash": config_hash,
                "config": config,
                "slug": slug,
            },
            headers={
                "apikey": service_key,
                "Authorization": f"Bearer {service_key}",
                "Prefer": "resolution=merge-duplicates,return=representation",
            },
            timeout=5,
        )
        rows = resp.json() if resp.ok else []
        return int(rows[0]["id"]) if rows else None
    except Exception:
        return None


def _share_fetch(link_id: str):
    """Config for a share slug or numeric id, or None.

    A config with a household opens only by slug.
    """
    cfg = _supabase_cfg()
    if cfg is None:
        return None
    url, service_key = cfg
    try:
        import requests

        ident = str(link_id).strip()
        by_id = ident.isdigit()
        field = "id" if by_id else "slug"
        resp = requests.get(
            f"{url}/rest/v1/cpid_share_links",
            params={field: f"eq.{ident}", "select": "config"},
            headers={
                "apikey": service_key,
                "Authorization": f"Bearer {service_key}",
            },
            timeout=5,
        )
        rows = resp.json() if resp.ok else []
        config = rows[0]["config"] if rows else None
        if config and by_id and _share_has_household(config):
            return None
        return config
    except Exception:
        return None


def _cache_key(kind: str, payload: dict) -> str:
    import hashlib
    import json
    import os

    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    build = os.environ.get("CPID_BUILD_REV", "dev")
    digest = hashlib.sha256(f"{build}|{kind}|{canonical}".encode()).hexdigest()
    return f"{kind}:{build}:{digest[:32]}"


def _cache_get(key: str):
    try:
        return results_cache[key]
    except KeyError:
        pass
    except Exception:  # cache is best-effort, never a failure source
        return None
    # Durable fallback for result keys only (progress: keys stay Dict-only).
    if key.startswith(("economy:", "household:")):
        stored = _supabase_get(key)
        if stored is not None:
            _cache_put(key, stored)  # backfill the fast layer
            return stored
    return None


def _cache_put(key: str, value: dict) -> None:
    try:
        results_cache[key] = value
    except Exception:
        pass


def _result_store_put(kind: str, payload: dict, result: dict) -> None:
    """Write a finished result to both cache layers."""
    key = _cache_key(kind, payload)
    _cache_put(key, result)
    _supabase_put(key, kind, payload, result)


def _progress_put(stage: str) -> None:
    """Best-effort stage marker for the polling UI, keyed by this call's id.

    The status endpoint surfaces it while the job is computing so the 1-2
    minute statewide wait shows real progress instead of a bare spinner.
    Never allowed to fail a compute."""
    try:
        call_id = modal.current_function_call_id()
        if call_id:
            results_cache[f"progress:{call_id}"] = stage
    except Exception:
        pass


def _state_slice_path(state: str) -> str:
    import os

    path = f"/slices/{SLICE_TAG}/{state}.h5"
    if not os.path.exists(path):
        raise RuntimeError(
            f"No Microcosm slice for {state} in /slices/{SLICE_TAG}. After a "
            "release bump, run the slice-microcosm.yml workflow, then "
            "scripts/upload_state_slices.py."
        )
    return path


def _load_slice(path: str):
    """Return a factory for the slice's dataset.

    policyengine-us 2.30.2 and later read parent_1_id/parent_2_id as inputs
    and reject the blanks the October 2026 (766b7c7) slices store. Blanks are
    filled with 0, the variable's default and documented "unknown" value, in
    memory only (a slice with no blanks loads unchanged):
    the file on the Volume is never written. The dataset-move sweeps and timing
    runs used the same fill. Each call returns a fresh dataset over copies
    of the tables, so no simulation shares frames with another."""
    import pandas as pd
    from policyengine_us.data import USSingleYearDataset
    from policyengine_us.system import system

    if "parent_1_id" not in system.variables:
        return lambda: USSingleYearDataset(file_path=path)
    with pd.HDFStore(path, "r") as store:
        person = store["person"]
        cols = [c for c in ("parent_1_id", "parent_2_id") if c in person.columns]
        if not any(person[c].isna().any() for c in cols):
            return lambda: USSingleYearDataset(file_path=path)
        for c in cols:
            person[c] = person[c].fillna(0).astype("int64")
        tables = {
            n: (store[n] if f"/{n}" in store.keys() else pd.DataFrame())
            for n in ("household", "tax_unit", "spm_unit", "family", "marital_unit")
        }
        tp = (
            int(store["_time_period"].iloc[0])
            if "/_time_period" in store.keys()
            else 2024
        )
    return lambda: USSingleYearDataset(
        person=person.copy(),
        time_period=tp,
        **{k: v.copy() for k, v in tables.items()},
    )


# Household-weighted baseline totals the economy report reads. _delta and
# the stacked scoring compare the reform's totals with these, so a report
# never needs the baseline simulation itself. A name missing here still
# works (compute_economy falls back to building the baseline), it is just
# slower; add it here and bump CPID_BUILD_REV.
BASELINE_TOTALS = (
    "income_tax",
    "state_income_tax",
    "household_benefits",
    "ctc",
    "eitc",
    "snap",
    "state_ctc",
    "state_eitc",
    "basic_income",
)


def _baseline_total_names(state: str) -> list:
    names = list(BASELINE_TOTALS)
    names += [var for _, var in _state_extra_credits(state)]
    if state.upper() == "ID":
        names.append("id_ctc")
    return names


def _baseline_path(state: str, year: int) -> str:
    import os
    import re

    build = re.sub(r"[^A-Za-z0-9._+-]", "_", os.environ.get("CPID_BUILD_REV", "dev"))
    return f"{BASELINE_ROOT}/{build}/{state.upper()}_{int(year)}.npz"


def _compute_baseline(state: str, year: int, dataset_factory) -> dict:
    """The current-law outputs compute_economy reads, from one simulation.

    Household arrays: weight, id, net income. Person arrays: age, weight,
    poverty and deep poverty, household net income, household size and
    household id (person-level values use map_to="person", as the report
    does). Totals: household-weighted sums of _baseline_total_names().
    Arrays keep the dtypes the model returns (float32 for most), and totals
    are summed the way the report sums them, so a report on a cached
    baseline returns exactly what it returns without the cache."""
    import numpy as np
    from policyengine_us import Microsimulation

    sim = Microsimulation(dataset=dataset_factory())
    state = state.upper()

    def hh(name):
        return np.asarray(sim.calculate(name, period=year))

    def person(name):
        return np.asarray(sim.calculate(name, period=year, map_to="person"))

    hh_state = hh("state_code").astype(str)
    person_state = person("state_code").astype(str)
    if not (hh_state == state).all() or not (person_state == state).all():
        raise ValueError(
            f"Slice for {state!r} contains other states' households — "
            "rebuild the slices."
        )
    hh_weight = hh("household_weight")
    out = {
        "hh_weight": hh_weight,
        "hh_id": hh("household_id").astype(np.int64),
        "hh_net_income": hh("household_net_income"),
        "age": np.asarray(sim.calculate("age", period=year)),
        "person_weight": np.asarray(sim.calculate("person_weight", period=year)),
        "in_poverty": person("in_poverty").astype(bool),
        "person_net_income": person("household_net_income"),
        "person_hh_size": person("household_size"),
        "person_hh_id": person("household_id").astype(np.int64),
    }
    try:
        out["in_deep_poverty"] = person("in_deep_poverty").astype(bool)
    except Exception:
        out["in_deep_poverty"] = np.zeros_like(out["in_poverty"])
    totals = {}
    for name in _baseline_total_names(state):
        try:
            arr = np.asarray(sim.calculate(name, period=year, map_to="household"))
            totals[name] = float((arr * hh_weight).sum())
        except Exception:
            # Same convention as the report's _delta: a variable the model
            # can't compute counts as no change.
            totals[name] = None
    names = sorted(totals)
    out["total_names"] = np.array(names)
    out["total_values"] = np.array(
        [np.nan if totals[n] is None else totals[n] for n in names]
    )
    return out


def _baseline_for(state: str, year: int, dataset_factory, log=print) -> dict:
    """Cached current-law outputs for (build, state, year); fills on a miss.

    Writes go to a temporary name and are renamed into place, so a reader
    never sees a partial file, and two reports filling the same entry at
    once both write the same values."""
    import os

    import numpy as np

    path = _baseline_path(state, year)
    try:
        baseline_volume.reload()
    except Exception:
        pass
    if os.path.exists(path):
        try:
            with np.load(path, allow_pickle=False) as z:
                data = {k: z[k] for k in z.files}
            log("baseline loaded from cache")
            return data
        except Exception as exc:  # a corrupt entry is recomputed, not fatal
            log(f"baseline cache unreadable ({exc}); recomputing")
    data = _compute_baseline(state, year, dataset_factory)
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = f"{path}.{os.getpid()}.tmp.npz"
        np.savez(tmp, **data)
        os.replace(tmp, path)
        baseline_volume.commit()
        log("baseline computed and cached")
    except Exception as exc:  # caching is best-effort
        log(f"baseline computed; cache write failed ({exc})")
    return data


# --- request numbers ----------------------------------------------------


def _number(value, field: str):
    """Return a request value as a finite number, or say which field isn't one."""
    import math

    from number_inputs import NumberInputError, parse_number_text

    number = parse_number_text(value) if isinstance(value, str) else value
    try:
        finite = math.isfinite(number)
    except (TypeError, OverflowError):
        finite = False
    if not finite:
        raise NumberInputError(f"`{field}` must be a number.")
    return number


def _read_reform(reform, field: str) -> dict:
    """Return a request's reform with its values as numbers and its dates checked."""
    from number_inputs import NumberInputError

    if not isinstance(reform, dict):
        raise NumberInputError(f"`{field}` must hold parameters and their values.")
    read: dict = {}
    for path, spec in reform.items():
        name = f"{field}/{path}"
        if not isinstance(spec, dict):
            read[path] = _number(spec, name)
            continue
        # Loading the engine takes a moment, so only values given by date do it.
        from policyengine_core.periods import period

        try:
            for dates in spec:
                for date in dates.split("."):
                    period(date)
        except ValueError as error:
            raise NumberInputError(
                f"`{name}` must give its values by date, such as 2026-01-01."
            ) from error
        read[path] = {
            dates: _number(value, f"{name}/{dates}") for dates, value in spec.items()
        }
    return read


def _read_request(payload: dict) -> dict:
    """Return a copy of a request with its year and reform values as numbers.

    A field that isn't there is left to the job."""
    read = dict(payload)
    if "year" in payload:
        read["year"] = _number(payload["year"], "year")
    for field in ("reform", "dependent_exemption_reform"):
        if payload.get(field):
            read[field] = _read_reform(payload[field], field)
    return read


def _read_household_request(payload: dict) -> dict:
    """Return a copy of a household request with its number inputs as numbers."""
    from number_inputs import NumberInputError

    read = _read_request(payload)
    for field in ("income_range", "dependent_ages"):
        if field in payload:
            if not isinstance(payload[field], list):
                raise NumberInputError(f"`{field}` must be a list of numbers.")
            read[field] = [
                _number(value, f"{field}/{index}")
                for index, value in enumerate(payload[field])
            ]

    always = ["head_age"]
    # A blank one of these counts as not given.
    unless_blank = [
        "self_employment_income",
        "social_security",
        "unemployment_compensation",
        "taxable_pension_income",
        "long_term_capital_gains",
        "qualified_dividend_income",
        "taxable_interest_income",
    ]
    if payload.get("married"):
        always.append("spouse_employment_income")
        unless_blank.append("spouse_age")
    given = [field for field in always if field in payload]
    given += [field for field in unless_blank if payload.get(field)]
    for field in given:
        read[field] = _number(payload[field], field)
    return read


def _build_core_reform_dict(reform: dict | None, year: int) -> dict | None:
    """Coerce the frontend's flat reform dict into the
    ``{param.path: {date: value}}`` shape PolicyEngine-core's
    ``Reform.from_dict`` expects.

    Frontend sends scalars (defaulting effective date to ``{year}-01-01``)
    or ``{date: value}`` maps. Either is accepted here; output is always
    in the date-keyed form.
    """
    if not reform:
        return None
    default_date = f"{year}-01-01"
    out: dict = {}
    for path, spec in reform.items():
        if isinstance(spec, dict):
            out[path] = dict(spec)
        else:
            out[path] = {default_date: spec}
    return out


# Stacked provision scoring (JCT convention): the fiscal table's provision
# rows are scored sequentially — each row's cost is the change in total
# budgetary impact from adding that provision's parameters on top of the
# provisions stacked above it. Federal provisions stack before state ones
# (state credits ride on federal law), so e.g. a state %-of-federal-CTC
# credit's row includes the extra cost from a federal CTC expansion below
# it in the stack. Rows sum to the package total by construction; there is
# no separate "interactions" line.
_STACK_ORDER = ["federal_ctc", "federal_eitc", "state_ctc", "state_eitc"]


def _attribution_group(param_key: str, st_l: str) -> str | None:
    """Bucket a reform parameter into a stacked-scoring group.

    Params returning None (child allowance, SNAP, dependent exemptions,
    grocery credit) are non-credit provisions: they stack first as a
    bundle and their rows report direct outlay deltas, which are already
    actual costs.
    """
    key = param_key.lower()
    if "exemption" in key or "grocery" in key:
        return None
    if key.startswith("gov.irs.credits.ctc") or key.startswith(
        "gov.contrib.congress.afa"
    ):
        return "federal_ctc"
    if key.startswith("gov.irs.credits.eitc") or key.startswith(
        "gov.contrib.congress.mcdonald_rivet"
    ):
        return "federal_eitc"
    state_prefixes = (
        f"gov.states.{st_l}.",
        f"gov.contrib.states.{st_l}.",
    )
    if key.startswith(state_prefixes):
        # State EITC parameter paths aren't uniformly named: CA/IA/IN/UT/WI
        # use "earned_income", MO's is the WFTC, WA's the Working Families
        # Tax Credit. MN's cwfc deliberately stays in state_ctc — the
        # dashboard reports the combined Child & Working Families Credit
        # under the CTC row (see the MN table footnote).
        eitc_markers = ("eitc", "earned_income", "wftc", "working_families")
        return (
            "state_eitc"
            if any(m in key for m in eitc_markers)
            else "state_ctc"
        )
    return None


_ALLOW_ORIGINS = [
    "http://localhost:3000",
    "http://localhost:3009",
    "https://child-poverty-impact-dashboard.vercel.app",
    "https://child-poverty-impact-dashboard-sigma.vercel.app",
    # Launch host: the dashboard mounts at
    # policyengine.org/us/child-poverty-impact-dashboard via the app-zone
    # rewrite in policyengine-app-v2, so the browser origin is the apex.
    "https://policyengine.org",
    "https://www.policyengine.org",
]
_ALLOW_ORIGIN_REGEX = (
    # Vercel preview deployments, plus any localhost port for local dev
    # (next dev picks 3001+ when 3000 is taken, which otherwise fails CORS).
    r"(https://child-poverty-impact-dashboard-[a-z0-9-]+(?:-policy-engine)?\.vercel\.app"
    r"|http://localhost:\d+)"
)


# --- household sweep ----------------------------------------------------


# SPM geography for the household calculator. policyengine-us 2.x sets SPM
# thresholds by county, and a household with only a state raises
# SPMInputError for in_poverty (which _val would turn into "not in poverty").
# The calculator has no county input and the model has no state-level SPM
# geography (county, metro or national only), so it uses the national
# threshold. Statewide runs keep county thresholds from the dataset's
# county inputs.
HOUSEHOLD_SPM = {"geography_kind": "national"}


def _build_household_situation(
    payload: dict,
    employment_income: float,
    sweep: tuple | None = None,
) -> dict:
    """Build the PolicyEngine situation dict.

    One tax unit with the head, optional spouse, and any children. When
    ``sweep`` is ``(min, max, count)`` the head's employment income is
    swept via a PolicyEngine ``axes`` block instead of a fixed value, so a
    single vectorised ``Simulation`` computes the whole net-income chart at
    once (far faster than one Simulation per income point).
    """
    year = int(payload["year"])
    state = str(payload["state"]).upper()
    married = bool(payload.get("married", False))
    head_age = int(payload.get("head_age", 35))
    spouse_age = payload.get("spouse_age")
    dependent_ages = list(payload.get("dependent_ages", []))

    people: dict = {
        "head": {
            "age": {year: head_age},
            # None when sweeping — the axes block supplies the values.
            "employment_income": {
                year: None if sweep else float(employment_income)
            },
        }
    }
    members = ["head"]
    if married:
        people["spouse"] = {
            "age": {year: int(spouse_age) if spouse_age else 35},
            "employment_income": {
                year: float(payload.get("spouse_employment_income", 0))
            },
        }
        members.append("spouse")
    for i, age in enumerate(dependent_ages):
        key = f"dep{i}"
        people[key] = {"age": {year: int(age)}}
        members.append(key)

    # Optional extra income sources on the head.
    for key in (
        "self_employment_income",
        "social_security",
        "unemployment_compensation",
        "taxable_pension_income",
        "long_term_capital_gains",
        "qualified_dividend_income",
        "taxable_interest_income",
    ):
        val = float(payload.get(key, 0) or 0)
        if val > 0:
            people["head"][key] = {year: val}

    situation: dict = {
        "people": people,
        "tax_units": {"tax_unit": {"members": members}},
        "households": {
            "household": {"members": members, "state_name": {year: state}}
        },
    }
    if sweep is not None:
        income_min, income_max, count = sweep
        situation["axes"] = [
            [
                {
                    "name": "employment_income",
                    "min": float(income_min),
                    "max": float(income_max),
                    "count": int(count),
                    "period": year,
                }
            ]
        ]
    return situation


def _own_state_credit_vars(sim, state_code: str, year: int, kind: str) -> list:
    """This state's own EITC/CTC variable names, from the year's list
    (``state_eitcs``/``state_ctcs``). The ``state_eitc``/``state_ctc``
    aggregates ``adds`` every state's credits, and some taxsim components
    fire universally — so for one household we sum only this state's own
    variables instead. (``basic_income`` / the child allowance is NOT in
    these lists, so it stays separate.)"""
    st = state_code.lower()
    try:
        node = getattr(
            sim.tax_benefit_system.parameters.gov.states.household, kind
        )
        names = list(node(f"{year}-01-01"))
    except Exception:
        return []
    return [
        v for v in names
        if v.startswith(f"{st}_") or v.startswith(f"taxsim_{st}_")
    ]


# Per-state credits that get their own display line (household card,
# sweep hovercard, and economy program row) instead of folding into the
# CTC/EITC buckets or the interactions residual.
STATE_EXTRA_CREDITS = {
    "ID": [("grocery_credit", "id_grocery_credit")],
}


def _state_extra_credits(state_code: str) -> list:
    return STATE_EXTRA_CREDITS.get(state_code.upper(), [])


ID_REVIVE_FLAG = "gov.contrib.states.id.ctc.in_effect"

# Make-refundable EITC contribs (MO/OH/SC/UT) deliver the credit through a
# NEW uncapped variable while the registry variable keeps computing its
# liability-capped value as an orphaned phantom. When the flag is active,
# the reform-side sum must swap the registry variable for the replacement:
# baseline keeps the capped registry value (the actual baseline benefit),
# reform counts only the replacement (the actual delivered credit).
REFUNDABLE_EITC_CONVERSIONS = {
    "MO": {
        "flag": "gov.contrib.states.mo.child_poverty_impact_dashboard.eitc.in_effect",
        "registry_var": "mo_wftc",
        "replacement": "mo_refundable_wftc",
    },
    "OH": {
        "flag": "gov.contrib.states.oh.child_poverty_impact_dashboard.eitc.in_effect",
        "registry_var": "oh_eitc",
        "replacement": "oh_refundable_eitc",
    },
    "SC": {
        "flag": "gov.contrib.states.sc.child_poverty_impact_dashboard.eitc.in_effect",
        "registry_var": "sc_eitc",
        "replacement": "sc_fully_refundable_eitc",
    },
    "UT": {
        "flag": "gov.contrib.states.ut.child_poverty_impact_dashboard.eitc.in_effect",
        "registry_var": "ut_eitc",
        "replacement": "ut_fully_refundable_eitc",
    },
}


def _refundable_eitc_conversion(state_code: str, reform_payload):
    """Active conversion entry for this state's make-refundable flag, or
    None."""
    conv = REFUNDABLE_EITC_CONVERSIONS.get(state_code.upper())
    if conv and bool((reform_payload or {}).get(conv["flag"])):
        return conv
    return None


def _id_ctc_var_lists(state_code: str, reform_payload, ctc_vars, ctc_extras):
    """Idaho's id_ctc reports the worksheet entitlement even while the
    credit is EXPIRED (a phantom ~$410/2-kid value in the 2026+ baseline),
    so it must never be counted on the baseline side — and on the reform
    side only when the revive contrib is active. Returns adjusted
    (ctc_vars, ctc_extras)."""
    if state_code.upper() != "ID":
        return ctc_vars, ctc_extras
    vars_wo = [v for v in ctc_vars if v != "id_ctc"]
    revive = bool((reform_payload or {}).get(ID_REVIVE_FLAG))
    extras = list(ctc_extras) + (["id_ctc"] if revive else [])
    return vars_wo, extras


def _reform_created_credit_vars(
    sim_baseline, sim_reform, state_code: str
) -> tuple[list, list]:
    """Variable names the reform CREATES for this state's EITC/CTC.

    The create-state-credit contribs (gov.contrib.states.{xx}.
    child_poverty_impact_dashboard.*) define new {st}_eitc /
    {st}_ctc / {st}_refundable_ctc variables that the gov.states.household
    registries do not include, so the registry-derived sums miss them and
    a created credit (e.g. ND's 10% EITC) shows $0 in the household
    breakdown even though it pays out. A variable absent from baseline law
    but present in the reform system belongs in the reform-side sum.
    Returns (eitc_extras, ctc_extras)."""
    st = state_code.lower()
    b_vars = sim_baseline.tax_benefit_system.variables
    r_vars = sim_reform.tax_benefit_system.variables
    eitc_extras, ctc_extras = [], []
    for name, bucket in (
        (f"{st}_eitc", eitc_extras),
        (f"{st}_ctc", ctc_extras),
        (f"{st}_refundable_ctc", ctc_extras),
    ):
        if name not in b_vars and name in r_vars:
            bucket.append(name)
    # Idaho's revived id_ctc reports the full worksheet entitlement (not the
    # liability-capped amount like ga_ctc/ut_ctc), and id_refundable_ctc pays
    # only the UNUSED portion — summing both double-counts the refund. With
    # the refund cap pinned to the credit amount, id_ctc alone equals the
    # delivered total, so drop the top-up from the sum.
    if st == "id" and f"{st}_refundable_ctc" in ctc_extras:
        ctc_extras.remove(f"{st}_refundable_ctc")
    return eitc_extras, ctc_extras


def _household_point(
    sim_baseline,
    sim_reform,
    year: int,
    state_code: str,
    sim_dep=None,
    reform_payload=None,
) -> dict:
    """Compute the per-point payload the React client expects.

    ``sim_dep`` is an optional baseline-plus-(dependent-exemption-only)
    simulation. When supplied, each row carries ``dependent_exemption_change``
    = baseline state income tax − dependent-only state income tax, which
    isolates the dependent-exemption portion from the rest of the reform
    (federal tax, state CTC/EITC) exactly as the economy breakdown does.
    """

    def _val(sim, name: str, map_to: str = None) -> float:
        try:
            return float(sim.calculate(name, period=year, map_to=map_to)[0])
        except Exception:
            return 0.0

    eitc_vars = _own_state_credit_vars(sim_baseline, state_code, year, "state_eitcs")
    ctc_vars = _own_state_credit_vars(sim_baseline, state_code, year, "state_ctcs")
    # Reform-created credits (create-a-state-EITC/CTC contribs) exist only
    # in the reform system — include them in the reform row's sums.
    eitc_extras, ctc_extras = _reform_created_credit_vars(
        sim_baseline, sim_reform, state_code
    )
    ctc_vars, ctc_extras = _id_ctc_var_lists(
        state_code, reform_payload, ctc_vars, ctc_extras
    )
    conv = _refundable_eitc_conversion(state_code, reform_payload)
    reform_eitc_excludes = [conv["registry_var"]] if conv else []
    if conv:
        eitc_extras = list(eitc_extras) + [conv["replacement"]]

    # Colorado's Family Affordability Credit and Montana's EITC are defined
    # per person; every other listed credit is per tax unit.
    def _sum(sim, names: list) -> float:
        return float(sum(_val(sim, n, map_to="tax_unit") for n in names))

    def _row(
        sim,
        extra_eitc: list = [],
        extra_ctc: list = [],
        exclude_eitc: list = [],
    ) -> dict:
        return {
            "net_income": _val(sim, "household_net_income"),
            "federal_income_tax": _val(sim, "income_tax"),
            "state_income_tax": _val(sim, "state_income_tax"),
            "federal_ctc": _val(sim, "ctc"),
            "federal_eitc": _val(sim, "eitc"),
            "state_ctc": _sum(sim, ctc_vars + extra_ctc),
            "state_eitc": _sum(
                sim,
                [v for v in eitc_vars if v not in exclude_eitc] + extra_eitc,
            ),
            "child_allowance": _val(sim, "basic_income"),
            "snap_benefits": _val(sim, "snap"),
            "in_poverty": bool(_val(sim, "in_poverty") > 0),
            **{
                key: _val(sim, var)
                for key, var in _state_extra_credits(state_code)
            },
        }

    base_row = _row(sim_baseline)
    reform_row = _row(
        sim_reform, eitc_extras, ctc_extras, exclude_eitc=reform_eitc_excludes
    )
    # Isolated dependent-exemption portion (signed as a benefit: positive when
    # the exemption is raised, negative when shrunk/eliminated). 0 when no
    # dependent-exemption sub-reform is sent.
    dep_change = 0.0
    if sim_dep is not None:
        dep_change = _val(sim_baseline, "state_income_tax") - _val(
            sim_dep, "state_income_tax"
        )
    base_row["dependent_exemption_change"] = dep_change
    reform_row["dependent_exemption_change"] = dep_change
    return {"baseline": base_row, "reform": reform_row}


@app.function(
    image=image, timeout=600, memory=2048, secrets=_optional_supabase_secrets()
)
def compute_household_sweep(payload: dict) -> dict:
    """Run a household income sweep on Modal."""
    import time
    import numpy as np
    from number_inputs import read_number_inputs
    from policyengine_core.reforms import Reform
    from policyengine_us import Simulation

    t0 = time.perf_counter()

    def _log(stage: str) -> None:
        print(f"[{time.perf_counter() - t0:6.2f}s] {stage}", flush=True)
        _progress_put(stage)

    # The result is stored under the request as it was sent.
    sent, payload = payload, _read_household_request(payload)
    year = int(payload["year"])
    incomes = list(payload.get("income_range", []))
    if not incomes:
        incomes = [
            float(i) for i in np.arange(0, 400_001, 10_000).tolist()
        ]

    reform_payload = payload.get("reform")
    reform_dict = _build_core_reform_dict(reform_payload, year)
    reform = Reform.from_dict(reform_dict) if reform_dict else None
    _log(f"reform loaded (params={len(reform_dict) if reform_dict else 0})")

    # Optional dependent-exemption-only sub-reform, for isolating its portion
    # of the state income-tax change (mirrors the economy breakdown).
    dep_reform_payload = payload.get("dependent_exemption_reform")
    dep_reform_dict = _build_core_reform_dict(dep_reform_payload, year)
    dep_reform = Reform.from_dict(dep_reform_dict) if dep_reform_dict else None
    if dep_reform is not None:
        _log("dependent-exemption sub-reform loaded")

    state_code = str(payload["state"]).upper()

    if len(incomes) == 1:
        # Single household point — no sweep.
        situation = read_number_inputs(
            _build_household_situation(payload, incomes[0]),
            Simulation.default_tax_benefit_system_instance,
        )
        sim_b = Simulation(situation=situation, spm=HOUSEHOLD_SPM)
        sim_r = (
            Simulation(situation=situation, reform=reform, spm=HOUSEHOLD_SPM)
            if reform is not None
            else sim_b
        )
        sim_dep = (
            Simulation(situation=situation, reform=dep_reform, spm=HOUSEHOLD_SPM)
            if dep_reform is not None
            else None
        )
        point = _household_point(
            sim_b,
            sim_r,
            year,
            state_code,
            sim_dep=sim_dep,
            reform_payload=payload.get("reform"),
        )
        data_points = [{"income": float(incomes[0]), **point["reform"]}]
        baseline_data_points = [{"income": float(incomes[0]), **point["baseline"]}]
    else:
        # Vectorised sweep: ONE Simulation with an employment_income axis
        # computes every income point at once (≫ faster than per-point sims).
        situation = read_number_inputs(
            _build_household_situation(
                payload, 0.0, sweep=(incomes[0], incomes[-1], len(incomes))
            ),
            Simulation.default_tax_benefit_system_instance,
        )
        sim_b = Simulation(situation=situation, spm=HOUSEHOLD_SPM)
        sim_r = (
            Simulation(situation=situation, reform=reform, spm=HOUSEHOLD_SPM)
            if reform is not None
            else sim_b
        )
        eitc_vars = _own_state_credit_vars(sim_b, state_code, year, "state_eitcs")
        ctc_vars = _own_state_credit_vars(sim_b, state_code, year, "state_ctcs")
        # Reform-created credits exist only in the reform system; include
        # them when summing the reform rows (created e.g. by ND's 10% EITC).
        eitc_extras, ctc_extras = _reform_created_credit_vars(
            sim_b, sim_r, state_code
        )
        ctc_vars, ctc_extras = _id_ctc_var_lists(
            state_code, payload.get("reform"), ctc_vars, ctc_extras
        )
        conv = _refundable_eitc_conversion(state_code, payload.get("reform"))
        reform_eitc_excludes = [conv["registry_var"]] if conv else []
        if conv:
            eitc_extras = list(eitc_extras) + [conv["replacement"]]
        n = len(incomes)

        def _arr(sim, name: str, map_to: str = None):
            try:
                return np.asarray(
                    sim.calculate(name, period=year, map_to=map_to), dtype=float
                )
            except Exception:
                return np.zeros(n)

        def _sum_arr(sim, names: list):
            total = np.zeros(n)
            for nm in names:
                # Per-person credits have one value per person and income.
                total = total + _arr(sim, nm, map_to="tax_unit")
            return total

        def _rows(
            sim,
            extra_eitc: list = [],
            extra_ctc: list = [],
            exclude_eitc: list = [],
        ):
            net = _arr(sim, "household_net_income")
            fit = _arr(sim, "income_tax")
            sit = _arr(sim, "state_income_tax")
            fctc = _arr(sim, "ctc")
            feitc = _arr(sim, "eitc")
            sctc = _sum_arr(sim, ctc_vars + extra_ctc)
            seitc = _sum_arr(
                sim,
                [v for v in eitc_vars if v not in exclude_eitc] + extra_eitc,
            )
            ca = _arr(sim, "basic_income")
            snap = _arr(sim, "snap")
            pov = _arr(sim, "in_poverty")
            extras = {
                key: _arr(sim, var)
                for key, var in _state_extra_credits(state_code)
            }
            return [
                {
                    "income": float(incomes[i]),
                    "net_income": float(net[i]),
                    "federal_income_tax": float(fit[i]),
                    "state_income_tax": float(sit[i]),
                    "federal_ctc": float(fctc[i]),
                    "federal_eitc": float(feitc[i]),
                    "state_ctc": float(sctc[i]),
                    "state_eitc": float(seitc[i]),
                    "child_allowance": float(ca[i]),
                    "snap_benefits": float(snap[i]),
                    "in_poverty": bool(pov[i] > 0),
                    **{key: float(arr[i]) for key, arr in extras.items()},
                }
                for i in range(n)
            ]

        sim_dep = (
            Simulation(situation=situation, reform=dep_reform, spm=HOUSEHOLD_SPM)
            if dep_reform is not None
            else None
        )

        baseline_data_points = _rows(sim_b)
        data_points = _rows(
            sim_r, eitc_extras, ctc_extras, exclude_eitc=reform_eitc_excludes
        )

        # Isolated dependent-exemption portion per income point: baseline state
        # income tax − dependent-only state income tax. 0 everywhere when no
        # dependent-exemption sub-reform is supplied.
        if sim_dep is not None:
            dep_delta = _arr(sim_b, "state_income_tax") - _arr(
                sim_dep, "state_income_tax"
            )
        else:
            dep_delta = np.zeros(n)
        for i in range(n):
            v = float(dep_delta[i])
            baseline_data_points[i]["dependent_exemption_change"] = v
            data_points[i]["dependent_exemption_change"] = v

    _log(f"sweep done ({len(incomes)} points)")

    result = {
        "state": payload.get("state"),
        "year": year,
        "data_points": data_points,
        "baseline_data_points": baseline_data_points,
    }
    _result_store_put("household", sent, result)
    return result


# --- statewide economy --------------------------------------------------


def _source_household_ids(hh_table, person_hh_id):
    """Number each person's sampled household, so that its copies share a number.

    The dataset can hold several copies of one survey household, each under
    its own household_id. household_source_id is the survey's own number, so
    it identifies a household only together with household_spine. A blank in
    either is an error: households can't be told apart by it. The slice builder
    writes blanks in text columns as "nan" or "None"."""
    import numpy as np
    import pandas as pd

    keys = hh_table[["household_spine", "household_source_id"]]
    text = keys.astype(str).apply(lambda column: column.str.strip())
    if (keys.isna() | text.isin(["", "nan", "None", "<NA>"])).any(axis=None):
        raise ValueError("a household has no survey or source number")
    source = keys.groupby(list(keys), sort=False).ngroup()
    by_household = pd.Series(
        source.to_numpy(), index=hh_table["household_id"].astype(np.int64)
    )
    return by_household.loc[person_hh_id].to_numpy()


def _household_net_lifts(age, person_weight, person_household, pov_baseline, pov_reform):
    """Net children lifted per household with any child crossing the poverty line."""
    import numpy as np

    changed = (age < 18) & (pov_baseline != pov_reform)
    # Only changed children contribute. Those poor at baseline were lifted,
    # and the others entered poverty. Household numbers need not be contiguous.
    signed_weights = person_weight[changed] * np.where(pov_baseline[changed], 1, -1)
    _, household = np.unique(person_household[changed], return_inverse=True)
    return np.bincount(household, weights=signed_weights)


def _top_household_share(
    net_lifted, age, person_weight, person_household, pov_baseline, pov_reform
) -> float | None:
    """Largest household's share of net_lifted, possibly above one.

    net_lifted is the net count the report shows. It comes from float32
    weights, so summing the households again here could give another total:
    rounding can even leave it above zero when no household lifts anyone."""
    if net_lifted <= 0:
        return None
    lifts = _household_net_lifts(
        age, person_weight, person_household, pov_baseline, pov_reform
    )
    top = lifts.max()
    return float(top / net_lifted) if top > 0 else None


@app.function(
    image=image,
    # Three hours and 24 GB. On the December 2026 file, California's largest
    # report (four credits, a child allowance and a dependent exemption, no
    # stored baseline) took 76 minutes on a 16 GB GitHub runner that had to
    # swap, and California reports peaked at about 22.6 GiB. It hasn't been
    # timed on Modal, where PR #148 measured 27 minutes for a cold two-credit
    # California report on October's file. The other eight states tested took
    # 2 to 16 minutes.
    timeout=10800,
    memory=24576,
    cpu=2.0,
    volumes={"/slices": slices_volume, BASELINE_ROOT: baseline_volume},
    secrets=_optional_supabase_secrets(),
)
def compute_economy(payload: dict) -> dict:
    """Compute statewide microsim impact (poverty, fiscal, distributional)."""
    import time
    import numpy as np
    from policyengine_core.reforms import Reform
    from policyengine_us import Microsimulation

    t0 = time.perf_counter()

    def _log(stage: str) -> None:
        print(f"[{time.perf_counter() - t0:6.2f}s] {stage}", flush=True)
        _progress_put(stage)

    # The result is stored under the request as it was sent.
    sent, payload = payload, _read_request(payload)
    year = int(payload["year"])
    state_code = payload.get("state")
    if not state_code:
        raise ValueError("`state` is required.")

    # Pre-built per-state slice of the pinned Microcosm revision (verified to
    # reproduce the national state-masked values exactly). The baseline
    # build checks every household and person is in the state, so a
    # mis-built slice (wrong state's households) fails loudly.
    from policyengine_us.system import system as baseline_system

    state = state_code.upper()
    dataset_path = _state_slice_path(state)
    _dataset = _load_slice(dataset_path)

    reform_payload = payload.get("reform")
    reform_dict = _build_core_reform_dict(reform_payload, year)
    reform = Reform.from_dict(reform_dict) if reform_dict else None
    _log(
        f"reform loaded (params={len(reform_dict) if reform_dict else 0}) "
        f"on slice {SLICE_TAG}/{state}"
    )

    # Current law comes from the baseline cache (computed on a miss), so the
    # report builds only the reform simulation. With no reform the reform
    # side IS the baseline and no simulation is built at all.
    bl = _baseline_for(state, year, _dataset, log=_log)
    sim_reform = (
        Microsimulation(dataset=_dataset(), reform=reform)
        if reform is not None
        else None
    )
    _log("microsims built")

    household_weight = bl["hh_weight"]
    # Row order is identical across sims built from the same slice; check it
    # so a stale cache entry can never pair the wrong households.
    if sim_reform is not None:
        reform_ids = np.asarray(
            sim_reform.calculate("household_id", period=year)
        ).astype(np.int64)
        if reform_ids.shape != bl["hh_id"].shape or not (
            reform_ids == bl["hh_id"]
        ).all():
            raise ValueError(
                f"Cached baseline rows for {state} {year} don't match the "
                "slice — bump CPID_BUILD_REV to rebuild the baseline cache."
            )
    bl_totals = {
        str(n): (None if np.isnan(v) else float(v))
        for n, v in zip(bl["total_names"], bl["total_values"])
    }
    _bl_sim: list = []

    def _baseline_sim():
        """Fallback for a total the cache doesn't hold (see
        BASELINE_TOTALS): build the baseline simulation once."""
        if not _bl_sim:
            _log("building baseline simulation for an uncached total")
            _bl_sim.append(Microsimulation(dataset=_dataset()))
        return _bl_sim[0]

    def _hh_sum(sim, name: str) -> float:
        arr = np.array(sim.calculate(name, period=year, map_to="household"))
        return float((arr * household_weight).sum())

    def _bl_sum(name: str) -> float:
        if name in bl_totals:
            value = bl_totals[name]
            if value is None:
                raise ValueError(f"baseline could not compute {name}")
            return value
        return _hh_sum(_baseline_sim(), name)

    def _rf_sum(name: str) -> float:
        if sim_reform is None:
            return _bl_sum(name)
        return _hh_sum(sim_reform, name)

    def _rf_person(name: str):
        return np.asarray(
            sim_reform.calculate(name, period=year, map_to="person")
        )

    # Per-program fiscal breakdown. The grant deliverable lists CTC,
    # EITC, SNAP, dependent exemption, UBI, and state credits explicitly.
    # PE-US gives us totals for each program; "cost" = baseline - reform
    # when the reform increases the benefit (sign flipped to positive),
    # so we report (reform - baseline) and let the frontend flip if it
    # prefers cost positive.
    #
    # Caveat: variables like `ctc` track the claimed amount which can be
    # unchanged by a refundability reform even though the cash outlay
    # changes (the refundable portion gets paid out vs offsetting tax).
    # `total_budgetary_impact` captures the true cost regardless;
    # per-program numbers may understate the impact for reforms that
    # convert credits between refundable and nonrefundable.
    def _delta(name: str) -> float:
        try:
            return _rf_sum(name) - _bl_sum(name)
        except Exception:
            return 0.0

    def _reform_only_sum(name: str) -> float:
        """Total of a variable the reform CREATES.

        The create-state-credit contribs (e.g. gov.contrib.states.ms.
        child_poverty_impact_dashboard.eitc) define new {st}_eitc /
        {st}_refundable_ctc variables that the gov.states.household
        registries — and therefore the state_eitc / state_ctc aggregates —
        do not include, so _delta() misses them entirely. A variable absent
        from baseline law contributes its whole reform-side total as the
        change."""
        if (
            sim_reform is None
            or name in baseline_system.variables
            or name not in sim_reform.tax_benefit_system.variables
        ):
            return 0.0
        try:
            return _hh_sum(sim_reform, name)
        except Exception:
            return 0.0

    st_l = state.lower()
    federal_tax_change = _delta("income_tax")
    state_tax_change = _delta("state_income_tax")
    benefit_change = _delta("household_benefits")
    ctc_change = _delta("ctc")
    eitc_change = _delta("eitc")
    snap_change = _delta("snap")
    state_ctc_change = (
        _delta("state_ctc")
        + _reform_only_sum(f"{st_l}_ctc")
        # id_ctc reports the full entitlement and its refundable contrib
        # pays only the unused portion, so adding id_refundable_ctc would
        # double-count the refund (see _reform_created_credit_vars).
        + (
            _reform_only_sum(f"{st_l}_refundable_ctc")
            if st_l != "id"
            else 0.0
        )
    )
    # Idaho phantom-baseline correction: id_ctc reports its worksheet value
    # even while expired, so delta(state_ctc) nets the revive against a
    # baseline that never pays. Add the phantom baseline back when the
    # revive is active (without it the id_ctc delta is zero anyway).
    if st_l == "id" and bool((reform_payload or {}).get(ID_REVIVE_FLAG)):
        state_ctc_change += _bl_sum("id_ctc")
    state_eitc_change = _delta("state_eitc") + _reform_only_sum(f"{st_l}_eitc")
    # Make-refundable conversions (MO/OH/SC/UT): the registry variable keeps
    # computing its liability-capped value as a phantom under the reform
    # while the credit is delivered through the replacement variable — swap
    # them on the reform side of the attribution.
    _conv = _refundable_eitc_conversion(state_code, reform_payload)
    if _conv:
        state_eitc_change += _rf_sum(_conv["replacement"]) - _rf_sum(
            _conv["registry_var"]
        )
    # ubi_center basic income — the child allowance / baby bonus reforms.
    ubi_change = _delta("basic_income")
    # Per-state extra credits (e.g. Idaho's grocery credit) get their own
    # program rows instead of landing in the interactions residual.
    extra_credit_changes = {
        f"{key}_change": _delta(var)
        for key, var in _state_extra_credits(state_code)
    }
    _log("fiscal done")

    # Dependent exemption/credit cost — isolated. A dependent exemption only
    # moves state income tax, and that delta overlaps with state CTC/EITC
    # changes in the combined reform, so attribute it via a separate
    # baseline-vs-(dependent-only) sub-simulation. Reported as a benefit-value
    # delta (baseline tax - reform tax) to match the sign of the credit rows:
    # negative when the exemption is shrunk/eliminated. Skipped (0) when no
    # dependent-exemption sub-reform is sent — only one extra microsim, and
    # only when the option is used.
    dependent_exemption_change = 0.0
    dep_payload = payload.get("dependent_exemption_reform")
    dep_dict = (
        _build_core_reform_dict(dep_payload, year) if dep_payload else None
    )
    # The isolation sub-simulation is deferred to the end of the request so
    # the third national sim is built only after the baseline/reform sims are
    # released (three concurrent national sims would strain even 32GB).
    baseline_state_tax_total = _bl_sum("state_income_tax")
    # Scalars for the stacked-scoring sims.
    baseline_federal_tax_total = _bl_sum("income_tax")
    baseline_benefits_total = _bl_sum("household_benefits")

    # ---- Poverty: overall, children, young children (0-3), deep child poverty.
    age_arr = bl["age"]
    person_weight = bl["person_weight"]
    pov_bl_arr = bl["in_poverty"].astype(bool)
    pov_rf_arr = (
        pov_bl_arr
        if sim_reform is None
        else _rf_person("in_poverty").astype(bool)
    )
    deep_bl_arr = bl["in_deep_poverty"].astype(bool)
    try:
        deep_rf_arr = (
            deep_bl_arr
            if sim_reform is None
            else _rf_person("in_deep_poverty").astype(bool)
        )
    except Exception:
        deep_bl_arr = np.zeros_like(pov_bl_arr)
        deep_rf_arr = np.zeros_like(pov_rf_arr)

    all_mask = np.ones_like(age_arr, dtype=bool)
    child_mask = age_arr < 18
    young_child_mask = age_arr < 4  # ages 0-3 (prenatal-3 in the grant)

    def _rate(arr, mask):
        w = person_weight[mask]
        total = float(w.sum())
        if total == 0:
            return 0.0
        return float((arr[mask] * w).sum() / total * 100)

    def _lifted(mask):
        # Lifted = was in poverty baseline AND not in poverty reform.
        return float(
            ((pov_bl_arr & ~pov_rf_arr) * person_weight * mask).sum()
        )

    def _entered(mask):
        # Entered = NOT in poverty baseline AND in poverty reform — the
        # reverse flow. The headline metric is the NET (lifted - entered);
        # reporting only the gross lifted count framed a poverty-increasing
        # reform as "N children lifted out of poverty".
        return float(
            ((~pov_bl_arr & pov_rf_arr) * person_weight * mask).sum()
        )

    _log("poverty done")

    # ---- Distributional analysis: per-decile averages, winners/losers,
    # Gini, and aggregate shares. Deciles are over persons by their
    # household's equivalised net income (square-root scale), which is
    # the standard PolicyEngine convention.
    # Person-level gain = household net income change for the person's
    # household, expanded to person level via map_to="person".
    person_net_baseline = bl["person_net_income"]
    person_net_reform = (
        person_net_baseline
        if sim_reform is None
        else _rf_person("household_net_income")
    )
    person_gain = person_net_reform - person_net_baseline
    # Per-person equivalised baseline (used to cut deciles and compute
    # relative gain). Equivalised = household net / sqrt(household size),
    # standard PolicyEngine convention.
    person_hh_size = bl["person_hh_size"]
    person_equiv_baseline = person_net_baseline / np.sqrt(
        np.maximum(person_hh_size, 1)
    )

    def _weighted_deciles(values, weights):
        """Return 10 decile-edge indicators (1..10) for each row, by
        weighted percentile. Edge cases: zero or all-equal income → all
        in decile 1."""
        if weights.sum() == 0:
            return np.ones_like(values, dtype=int)
        order = np.argsort(values, kind="stable")
        sorted_w = weights[order]
        cum_w = np.cumsum(sorted_w)
        total = cum_w[-1]
        # Decile boundaries at 10%, 20%, …, 90% of total weight.
        cuts = np.searchsorted(cum_w, total * np.arange(1, 10) / 10)
        decile_sorted = np.searchsorted(cuts, np.arange(len(values))) + 1
        decile = np.empty_like(decile_sorted)
        decile[order] = decile_sorted
        return np.clip(decile, 1, 10)

    decile_arr = _weighted_deciles(person_equiv_baseline, person_weight)

    total_weight = float(person_weight.sum())
    total_benefit = float((person_gain * person_weight).sum())

    avg_gain_all = (
        total_benefit / total_weight if total_weight > 0 else 0.0
    )
    bottom_50_mask = decile_arr <= 5
    top_10_mask = decile_arr == 10
    bottom_20_mask = decile_arr <= 2
    top_20_mask = decile_arr >= 9

    def _avg(mask):
        w = person_weight[mask]
        s = float(w.sum())
        if s == 0:
            return 0.0
        return float((person_gain[mask] * w).sum() / s)

    def _share(mask):
        if total_benefit == 0:
            return 0.0
        return float(
            (person_gain[mask] * person_weight[mask]).sum() / total_benefit
            * 100
        )

    # Per-person relative gain vs. baseline income. Use equivalised
    # baseline so the 5%-cutoff buckets aren't dominated by large
    # households.
    rel_gain = np.where(
        person_net_baseline > 0,
        person_gain / np.maximum(person_net_baseline, 1),
        0.0,
    )

    GAIN_THRESHOLD = 0.05
    LOSS_THRESHOLD = -0.05

    decile_impacts = []
    for d in range(1, 11):
        mask = decile_arr == d
        w = person_weight[mask]
        sw = float(w.sum())
        if sw == 0:
            decile_impacts.append(
                {
                    "decile": d,
                    "average_gain": 0.0,
                    "relative_gain": 0.0,
                    "percent_gaining": 0.0,
                    "percent_losing": 0.0,
                    "percent_unchanged": 100.0,
                    "gain_more_than_5_pct": 0.0,
                    "gain_less_than_5_pct": 0.0,
                    "no_change_pct": 100.0,
                    "lose_less_than_5_pct": 0.0,
                    "lose_more_than_5_pct": 0.0,
                    "total_benefit": 0.0,
                    "share_of_total_benefit": 0.0,
                }
            )
            continue
        g = person_gain[mask]
        r = rel_gain[mask]
        gain_total = float((g * w).sum())
        # Decile relative gain = decile total gain / decile baseline net
        # income, for the "relative" (% change) distributional view.
        decile_baseline_total = float((person_net_baseline[mask] * w).sum())
        decile_relative_gain = (
            gain_total / decile_baseline_total
            if decile_baseline_total > 0
            else 0.0
        )
        pct_gain_more = float((w * (r > GAIN_THRESHOLD)).sum() / sw * 100)
        pct_gain_less = float(
            (w * ((r > 0) & (r <= GAIN_THRESHOLD))).sum() / sw * 100
        )
        pct_lose_less = float(
            (w * ((r < 0) & (r >= LOSS_THRESHOLD))).sum() / sw * 100
        )
        pct_lose_more = float((w * (r < LOSS_THRESHOLD)).sum() / sw * 100)
        pct_no_change = max(
            0.0,
            100.0 - pct_gain_more - pct_gain_less - pct_lose_less - pct_lose_more,
        )
        decile_impacts.append(
            {
                "decile": d,
                "average_gain": float((g * w).sum() / sw),
                "relative_gain": decile_relative_gain,
                "percent_gaining": pct_gain_more + pct_gain_less,
                "percent_losing": pct_lose_less + pct_lose_more,
                "percent_unchanged": pct_no_change,
                "gain_more_than_5_pct": pct_gain_more,
                "gain_less_than_5_pct": pct_gain_less,
                "no_change_pct": pct_no_change,
                "lose_less_than_5_pct": pct_lose_less,
                "lose_more_than_5_pct": pct_lose_more,
                "total_benefit": gain_total,
                "share_of_total_benefit": (
                    gain_total / total_benefit * 100 if total_benefit else 0.0
                ),
            }
        )

    def _gini(values, weights):
        """Weighted Gini from the Lorenz-curve trapezoidal formula.
        Clips values to non-negative — negative net incomes (taxes
        exceeding cash income) otherwise push Gini past 1."""
        if weights.sum() == 0 or values.size == 0:
            return 0.0
        v = np.clip(values, 0, None)
        order = np.argsort(v, kind="stable")
        v_s = v[order]
        w_s = weights[order]
        cum_vw = np.cumsum(v_s * w_s)
        total_w = float(w_s.sum())
        total_vw = float(cum_vw[-1])
        if total_w == 0 or total_vw == 0:
            return 0.0
        # G = 1 - Σ w_i (cum_vw_i + cum_vw_{i-1}) / (total_w * total_vw)
        #   = 1 - Σ w_i (2*cum_vw_i - v_i*w_i) / (total_w * total_vw)
        return float(
            1.0 - (w_s * (2 * cum_vw - v_s * w_s)).sum() / (total_w * total_vw)
        )

    # Gini over equivalised net income (sqrt-of-size scale). Using the
    # raw household-net-mapped-to-person inflates Gini because each
    # person in a large household carries the full household total
    # rather than a per-capita share.
    person_equiv_reform = person_net_reform / np.sqrt(
        np.maximum(person_hh_size, 1)
    )
    baseline_gini = _gini(person_equiv_baseline, person_weight)
    reform_gini = _gini(person_equiv_reform, person_weight)

    pct_gaining_all = float(
        (person_weight * (person_gain > 0)).sum() / total_weight * 100
        if total_weight > 0 else 0.0
    )
    pct_losing_all = float(
        (person_weight * (person_gain < 0)).sum() / total_weight * 100
        if total_weight > 0 else 0.0
    )
    pct_unchanged_all = max(0.0, 100.0 - pct_gaining_all - pct_losing_all)

    _log("distributional done")

    # ---- Congressional-district impacts. The ACS-local frame carries
    # each household's district (dataset column congressional_district_geoid,
    # 119th-Congress boundaries — the frame is calibrated to all 436 CD
    # populations). Aggregate the person/household arrays already computed
    # above per district. For 2027/2028 this stays on 119th-Congress
    # districts until a 120th-Congress frame ships (swap district_congress
    # and the frontend geojson together at that point).
    district_rows: list = []
    hh_table = None
    try:
        hh_table = _dataset().household
        geoid_raw = hh_table["congressional_district_geoid"].astype(str)
        # Normalize to 4-digit STATEFP+CD (e.g. '0639'; at-large '5600').
        hh_geoid_by_id = {
            int(h): g.zfill(4)
            for h, g in zip(hh_table["household_id"], geoid_raw)
        }
        hh_ids = bl["hh_id"].astype(int)
        person_hh_ids = bl["person_hh_id"].astype(int)
        hh_geoid = np.array([hh_geoid_by_id.get(h, "") for h in hh_ids])
        person_geoid = np.array(
            [hh_geoid_by_id.get(h, "") for h in person_hh_ids]
        )
        hh_net_gain = (
            np.zeros_like(bl["hh_net_income"])
            if sim_reform is None
            else np.asarray(
                sim_reform.calculate("household_net_income", period=year)
            )
            - bl["hh_net_income"]
        )

        for g in sorted(set(hh_geoid) - {""}):
            hm = hh_geoid == g
            pm = person_geoid == g
            hw = household_weight[hm]
            pw = person_weight[pm]
            hw_total = float(hw.sum())
            pw_total = float(pw.sum())
            if hw_total == 0:
                continue
            cm = pm & child_mask
            cw_total = float(person_weight[cm].sum())
            district_rows.append(
                {
                    "geoid": g,
                    # '00' district number = the state's at-large seat.
                    "district_number": int(g[2:]),
                    "n_households": int(hm.sum()),
                    "households": hw_total,
                    "residents": pw_total,
                    "average_household_gain": float(
                        (hh_net_gain[hm] * hw).sum() / hw_total
                    ),
                    "total_gain": float((hh_net_gain[hm] * hw).sum()),
                    "percent_gaining": float(
                        (pw * (person_gain[pm] > 0)).sum() / pw_total * 100
                        if pw_total else 0.0
                    ),
                    "percent_losing": float(
                        (pw * (person_gain[pm] < 0)).sum() / pw_total * 100
                        if pw_total else 0.0
                    ),
                    "child_baseline_rate": _rate(pov_bl_arr, cm),
                    "child_reform_rate": _rate(pov_rf_arr, cm),
                    "children_lifted": _lifted(cm),
                    "child_population": cw_total,
                }
            )
        district_rows.sort(key=lambda r: r["district_number"])
    except Exception as exc:  # never fail the request over the CD extra
        print(f"district aggregation failed: {exc}", flush=True)
        district_rows = []

    # Largest sampled household's share of the net children lifted. It uses the
    # table the districts just read, so it never opens the slice again.
    top_household_share = None
    try:
        top_household_share = _top_household_share(
            _lifted(child_mask) - _entered(child_mask),
            age_arr,
            person_weight,
            _source_household_ids(hh_table, bl["person_hh_id"]),
            pov_bl_arr,
            pov_rf_arr,
        )
    except Exception as exc:  # never fail the request over the share
        print(f"top household share failed: {exc!r}", flush=True)
    _log("districts done")

    # Dependent exemption/credit cost — isolated. A dependent exemption only
    # moves state income tax, and that delta overlaps with state CTC/EITC
    # changes in the combined reform, so attribute it via a separate
    # baseline-vs-(dependent-only) sub-simulation. Reported as a benefit-value
    # delta (baseline tax - reform tax) to match the sign of the credit rows.
    # Runs last, after the baseline/reform sims are released — three
    # concurrent national Microcosm sims would strain the container.
    if dep_dict:
        import gc

        sim_reform = None
        _bl_sim.clear()
        gc.collect()
        sim_dep = Microsimulation(
            dataset=_dataset(), reform=Reform.from_dict(dep_dict)
        )
        dependent_exemption_change = baseline_state_tax_total - _hh_sum(
            sim_dep, "state_income_tax"
        )
        del sim_dep
        gc.collect()
        _log("dependent-exemption isolation done")

    # ---- Stacked provision scoring (see _STACK_ORDER). One extra sim per
    # intermediate stack step, run sequentially after the main sims are
    # released (the last step IS the full reform, so a single-group reform
    # with no non-credit provisions costs zero extra sims; the worst case
    # is capped at len(_STACK_ORDER) - 1 + 1 extras). Budget-signed raw
    # dollars (negative = cost), state-resident-scoped.
    stacked: dict = {}
    if reform_dict:
        import gc

        groups: dict = {}
        nongroup: dict = {}
        for k, v in (reform_payload or {}).items():
            g = _attribution_group(k, st_l)
            if g:
                groups.setdefault(g, {})[k] = v
            else:
                nongroup[k] = v
        order = [g for g in _STACK_ORDER if g in groups]
        if order:
            if not dep_dict:
                sim_reform = None
                _bl_sim.clear()
                gc.collect()

            def _budget_at(payload_subset: dict):
                """(federal, state) budget-signed deltas vs baseline for a
                partial stack of the reform's parameters."""
                sub = _build_core_reform_dict(payload_subset, year)
                sim = Microsimulation(
                    dataset=_dataset(), reform=Reform.from_dict(sub)
                )
                fed = (
                    _hh_sum(sim, "income_tax") - baseline_federal_tax_total
                ) - (
                    _hh_sum(sim, "household_benefits")
                    - baseline_benefits_total
                )
                st_delta = (
                    _hh_sum(sim, "state_income_tax") - baseline_state_tax_total
                )
                del sim
                gc.collect()
                return fed, st_delta

            full_federal = federal_tax_change - benefit_change
            full_state = state_tax_change
            cum_payload = dict(nongroup)
            prev_fed, prev_state = (
                _budget_at(cum_payload) if nongroup else (0.0, 0.0)
            )
            base_fed, base_state = prev_fed, prev_state
            if nongroup:
                _log("stacked step done: non-credit bundle")
            rows = []
            for i, g in enumerate(order):
                cum_payload.update(groups[g])
                if i == len(order) - 1:
                    # Final stack step is the full reform — already computed.
                    fed, st_delta = full_federal, full_state
                else:
                    fed, st_delta = _budget_at(cum_payload)
                    _log(f"stacked step done: {g}")
                rows.append(
                    {
                        "key": g,
                        "federal": fed - prev_fed,
                        "state": st_delta - prev_state,
                    }
                )
                prev_fed, prev_state = fed, st_delta
            stacked = {
                "order": order,
                "rows": rows,
                # Non-credit provisions (child allowance, SNAP, dependent
                # exemption, grocery credit...) stack first as a bundle;
                # this is that bundle's budget effect vs baseline.
                "base_federal": base_fed,
                "base_state": base_state,
            }
            _log("stacked scoring done")

    result = {
        "state": state_code,
        "year": year,
        "fiscal": {
            "federal_tax_change": federal_tax_change,
            "state_tax_change": state_tax_change,
            "benefit_change": benefit_change,
            "total_budgetary_impact": federal_tax_change
            + state_tax_change
            - benefit_change,
            "ctc_change": ctc_change,
            "eitc_change": eitc_change,
            "snap_change": snap_change,
            "state_ctc_change": state_ctc_change,
            "state_eitc_change": state_eitc_change,
            "ubi_change": ubi_change,
            "dependent_exemption_change": dependent_exemption_change,
            **extra_credit_changes,
            "stacked": stacked,
        },
        "poverty": {
            "overall_baseline_rate": _rate(pov_bl_arr, all_mask),
            "overall_reform_rate": _rate(pov_rf_arr, all_mask),
            "child_baseline_rate": _rate(pov_bl_arr, child_mask),
            "child_reform_rate": _rate(pov_rf_arr, child_mask),
            "young_child_baseline_rate": _rate(pov_bl_arr, young_child_mask),
            "young_child_reform_rate": _rate(pov_rf_arr, young_child_mask),
            "deep_child_baseline_rate": _rate(deep_bl_arr, child_mask),
            "deep_child_reform_rate": _rate(deep_rf_arr, child_mask),
            "children_lifted": _lifted(child_mask),
            "young_children_lifted": _lifted(young_child_mask),
            # Gross reverse flows; frontends net these against the lifted
            # counts. Absent on results cached before 2026-09-11.
            "children_entering": _entered(child_mask),
            "young_children_entering": _entered(young_child_mask),
            "top_household_share": top_household_share,
        },
        "districts": district_rows,
        "district_congress": 119,
        "distributional": {
            "deciles": decile_impacts,
            "average_gain_all": avg_gain_all,
            "average_gain_bottom_50": _avg(bottom_50_mask),
            "average_gain_top_10": _avg(top_10_mask),
            "share_to_bottom_20_pct": _share(bottom_20_mask),
            "share_to_bottom_50_pct": _share(bottom_50_mask),
            "share_to_top_20_pct": _share(top_20_mask),
            "share_to_top_10_pct": _share(top_10_mask),
            "baseline_gini": baseline_gini,
            "reform_gini": reform_gini,
            "gini_change": reform_gini - baseline_gini,
            "percent_gaining": pct_gaining_all,
            "percent_losing": pct_losing_all,
            "percent_unchanged": pct_unchanged_all,
        },
    }
    # Stored reports don't expire. If the household table couldn't be read, this
    # one has no districts and no share, so leave the next request to try again.
    if hh_table is not None:
        _result_store_put("economy", sent, result)
    return result


STATE_CODES = (
    "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN "
    "MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA "
    "WV WI WY"
).split()


@app.function(
    image=image,
    timeout=3600,
    memory=24576,
    cpu=2.0,
    volumes={"/slices": slices_volume, BASELINE_ROOT: baseline_volume},
)
def warm_baseline(state: str, year: int) -> dict:
    """Fill one (state, year) baseline-cache entry; a no-op when present."""
    import time

    t0 = time.perf_counter()
    lines: list = []
    bl = _baseline_for(
        state, year, _load_slice(_state_slice_path(state)), log=lines.append
    )
    if "cache write failed" in lines[-1]:
        # A report can do without the cache; a warm-up that saved nothing failed.
        raise RuntimeError(f"{state} {year}: {lines[-1]}")
    return {
        "state": state,
        "year": year,
        "seconds": round(time.perf_counter() - t0, 1),
        "households": int(bl["hh_id"].size),
        "status": lines[-1] if lines else "",
    }


@app.local_entrypoint()
def warm_baselines(years: str = "2026", states: str = ""):
    """Fill the baseline cache for a deploy that bumps CPID_BUILD_REV, so
    the first report in each state doesn't pay for the baseline:

        modal run scripts/modal_cpid_endpoint.py::warm_baselines
        modal run scripts/modal_cpid_endpoint.py::warm_baselines \
            --years 2024,2025,2026,2027,2028 --states CA,TX

    Run it from the commit to be deployed, before `modal deploy`: it uses a
    temporary app and the same CPID_BUILD_REV, so it tries the image and the
    slices without touching the live site. Entries are skipped when present,
    so a rerun is cheap."""
    year_list = [int(y) for y in years.split(",") if y.strip()]
    state_list = [
        s.strip().upper() for s in states.split(",") if s.strip()
    ] or STATE_CODES
    args = [(s, y) for y in year_list for s in state_list]
    failed = 0
    for r in warm_baseline.starmap(args, return_exceptions=True, order_outputs=False):
        if isinstance(r, Exception):
            failed += 1
            print(f"FAILED: {r!r}")
        else:
            print(
                f"{r['state']} {r['year']}: {r['seconds']}s, "
                f"{r['households']} households ({r['status']})"
            )
    print(f"{len(args) - failed}/{len(args)} baseline entries ready")


# --- spawn-and-poll FastAPI surface ------------------------------------


@app.function(
    image=image, timeout=300, memory=512, secrets=_optional_supabase_secrets()
)
@modal.asgi_app()
def web():
    from fastapi import FastAPI, HTTPException
    from fastapi.middleware.cors import CORSMiddleware
    from fastapi.responses import JSONResponse

    from number_inputs import NumberInputError

    api = FastAPI()
    api.add_middleware(
        CORSMiddleware,
        allow_origins=_ALLOW_ORIGINS,
        allow_origin_regex=_ALLOW_ORIGIN_REGEX,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @api.exception_handler(NumberInputError)
    def number_input_error(request, error):
        return JSONResponse({"detail": str(error)}, status_code=400)

    # NOTE: `payload: dict` (not a Pydantic model) — matches the
    # refundable-credit-conversion shape so FastAPI's body-vs-query
    # detection doesn't trip over the polymorphic reform field.
    @api.post("/economy/start")
    def economy_start(payload: dict) -> dict:
        key = _cache_key("economy", payload)
        cached = _cache_get(key)
        if cached is not None:
            # Backfill the durable store on Dict hits: results pre-warmed
            # BEFORE Supabase activation land in Supabase the next time
            # they're requested (e.g. re-running the pre-warm script),
            # without recomputing. Upsert semantics make repeats cheap.
            _supabase_put(key, "economy", payload, cached)
            return {"job_id": f"cache:{key}"}
        _read_request(payload)  # answers other text with a 400
        call = compute_economy.spawn(payload)
        return {"job_id": call.object_id}

    @api.post("/household/start")
    def household_start(payload: dict) -> dict:
        key = _cache_key("household", payload)
        cached = _cache_get(key)
        if cached is not None:
            _supabase_put(key, "household", payload, cached)
            return {"job_id": f"cache:{key}"}
        _read_household_request(payload)  # answers other text with a 400
        call = compute_household_sweep.spawn(payload)
        return {"job_id": call.object_id}

    @api.get("/economy/status/{job_id}")
    def economy_status(job_id: str):
        return _status(job_id)

    @api.get("/household/status/{job_id}")
    def household_status(job_id: str):
        return _status(job_id)

    @api.post("/share")
    def share_create(payload: dict) -> dict:
        """Mint a short share id for a report config (PE-app-style ids)."""
        config = payload.get("config")
        if not isinstance(config, dict):
            raise HTTPException(status_code=422, detail="config required")
        if _share_has_household(config):
            # The page falls back to a long link that carries the config.
            raise HTTPException(
                status_code=422,
                detail="A report with a household can't be stored.",
            )
        link_id = _share_create(config)
        if link_id is None:
            raise HTTPException(
                status_code=503, detail="Share store unavailable."
            )
        return {"id": link_id}

    @api.get("/share/{link_id}")
    def share_get(link_id: str) -> dict:
        config = _share_fetch(link_id)
        if config is None:
            raise HTTPException(status_code=404, detail="Unknown share id.")
        return {"config": config}

    def _status(job_id: str) -> dict:
        # Cache-backed pseudo-jobs: the start endpoint found a stored result
        # for this exact (payload, build) pair, so there is no FunctionCall.
        if job_id.startswith("cache:"):
            cached = _cache_get(job_id[len("cache:"):])
            if cached is not None:
                return {"status": "ok", "result": cached, "cached": True}
            return {"status": "error", "message": "Cached result expired; retry."}
        try:
            call = modal.FunctionCall.from_id(job_id)
            result = call.get(timeout=0)
            try:
                results_cache.pop(f"progress:{job_id}")
            except Exception:
                pass
            return {"status": "ok", "result": result}
        except modal.exception.OutputExpiredError:
            raise HTTPException(status_code=410, detail="Result expired.")
        except TimeoutError:
            stage = _cache_get(f"progress:{job_id}")
            if stage:
                return {"status": "computing", "stage": stage}
            return {"status": "computing"}
        except NumberInputError:
            raise
        except _UNREACHABLE:
            # The page asks again after a 503.
            raise HTTPException(
                status_code=503, detail="Couldn't check the report. Try again."
            )
        except Exception as exc:
            return {"status": "error", "message": str(exc)}

    @api.get("/healthz")
    def healthz():
        # Surface the deployed policyengine-us version so the reform-score sweep
        # can label snapshots by what the dashboard ACTUALLY runs and warn when
        # the deploy is behind the repo's pin.
        import os

        try:
            from importlib.metadata import version

            pe_us = version("policyengine-us")
        except Exception:  # pragma: no cover
            pe_us = None
        return {
            "ok": True,
            "policyengine_us": pe_us,
            "dataset": (
                f"{MICROCOSM_REPO}/{MICROCOSM_FILE}@{MICROCOSM_HF_REVISION[:12]}"
                f" (per-state slices {SLICE_TAG})"
            ),
            "dataset_release": MICROCOSM_RELEASE,
            "build_rev": os.environ.get("CPID_BUILD_REV"),
            "baseline_cache": "cpid-baseline-cache",
            "supabase": "enabled" if _supabase_cfg() else "disabled",
        }

    return api
