"""Cut per-state slices of a Microcosm national file without loading it whole.

A slice holds one state's households (by state_fips) and every person, tax
unit, SPM unit, family and marital unit in them, weights unchanged, in the
"table" format scripts/modal_cpid_endpoint.py reads. Numeric blocks are read
in row chunks and object blocks whole, so all 51 states fit in a few passes
on a free GitHub runner. The 19 December 2026 file (13.7 GB) peaked at 9.2
GiB. Plain pandas / PyTables / numpy: no Modal, no policyengine-us.

    python scripts/slice_states_streaming.py NATIONAL.h5 --states ALL \
        --out slices --report manifest.json

It raises if an id is missing or repeats, if a person's household or group is
not in the file, if a group straddles a state boundary, if any state's table
comes out empty, if a saved slice does not read back as what was selected, or
if the 51 slices do not hold every national row exactly once. A slice gets its
name only after it reads back right. The report gives each slice's row counts
and sha256.
.github/workflows/slice-microcosm.yml runs it, and
scripts/upload_state_slices.py puts the result on the Modal Volume.

Rows, order, columns and values match what build_slices in
scripts/build_populace_state_slices.py wrote for the October 2026 release
(compared for WY, IN and CA). That file has no object columns, which this
script treats differently on purpose: a missing value stays missing, where
build_slices stores it as True, False or text, and 0/1 codes stay numbers,
where build_slices stores them as True/False.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import multiprocessing
import os
import resource
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from pathlib import Path

import numpy as np
import pandas as pd
import tables

try:  # pandas >= 2.2: True by default from pandas 3
    from pandas._config import using_string_dtype
except ImportError:  # pragma: no cover - older pandas

    def using_string_dtype() -> bool:
        return False


from pandas._libs.lib import is_string_array

STATE_FIPS = {
    "AL": 1, "AK": 2, "AZ": 4, "AR": 5, "CA": 6, "CO": 8, "CT": 9,
    "DE": 10, "DC": 11, "FL": 12, "GA": 13, "HI": 15, "ID": 16,
    "IL": 17, "IN": 18, "IA": 19, "KS": 20, "KY": 21, "LA": 22,
    "ME": 23, "MD": 24, "MA": 25, "MI": 26, "MN": 27, "MS": 28,
    "MO": 29, "MT": 30, "NE": 31, "NV": 32, "NH": 33, "NJ": 34,
    "NM": 35, "NY": 36, "NC": 37, "ND": 38, "OH": 39, "OK": 40,
    "OR": 41, "PA": 42, "RI": 44, "SC": 45, "SD": 46, "TN": 47,
    "TX": 48, "UT": 49, "VT": 50, "VA": 51, "WA": 53, "WV": 54,
    "WI": 55, "WY": 56,
}
GROUP_ENTITIES = ("tax_unit", "spm_unit", "family", "marital_unit")
ENTITIES = ("household", "person", *GROUP_ENTITIES)
# The only data year the dashboard's slices hold.
SLICE_TIME_PERIOD = 2024


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S', time.gmtime())}Z] {msg}", flush=True)


def peak_rss_gib() -> float:
    # ru_maxrss is KiB on Linux, bytes on macOS.
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return rss / (1024**3 if sys.platform == "darwin" else 1024**2)


# --- normalization -------------------------------------------------------
# Spine bookkeeping columns (source ids and the like) load as mixed-dtype
# objects that HDF "table" format refuses to save. A column of only True and
# False becomes bool. One that holds nothing but True, False, 1 and 0, or has
# missing values among them, becomes 1.0 / 0.0 / NaN, never text: a model
# input stored as the text "0.0" fails to load, or reads as True. Any other
# column becomes str, with bytes decoded, not str()-ed. Missing values stay
# missing in every case. This runs over whole national object blocks, so the
# choice of type is the same in every state.
def _to_str(v):
    return v.decode("utf-8") if isinstance(v, bytes) else str(v)


def normalize_object_columns(df: pd.DataFrame) -> list:
    converted = []
    for col in df.columns:
        if df[col].dtype == object:
            missing = df[col].isna()
            values = df[col][~missing]
            if set(values.unique()) <= {True, False}:  # 1 and 0 equal them
                whole = not missing.any() and (
                    pd.api.types.infer_dtype(values) in ("boolean", "empty")
                )
                df[col] = df[col].where(~missing, np.nan).astype(bool if whole else float)
            else:
                df[col] = df[col].where(~missing, np.nan).map(_to_str, na_action="ignore")
            converted.append(col)
    return converted


# --- writer --------------------------------------------------------------
# The body of USSingleYearDataset.save in policyengine-us
# (policyengine_us/data/dataset_schema.py), so a slice reads back through
# USSingleYearDataset(file_path=...). It leaves out timestamps and the
# per-column search indexes (which carry timestamps and which nothing
# reads), so the same input and library versions give the same sha256.
TABLE_NAMES = ("person", "household", "tax_unit", "spm_unit", "family", "marital_unit")


def save_single_year(file_path: str, frames: dict, time_period: int) -> None:
    tables_ = tuple(frames.get(n, pd.DataFrame()) for n in TABLE_NAMES)
    Path(file_path).unlink(missing_ok=True)
    with pd.HDFStore(file_path) as f:
        for name, df in zip(TABLE_NAMES, tables_):
            if len(df) > 0:
                f.put(name, df, format="table", data_columns=True,
                      index=False, track_times=False)
        f.put(
            "_time_period",
            pd.Series([int(str(time_period))]),
            format="table",
            index=False,
            track_times=False,
        )


def _same_values(want: pd.Series, got: pd.Series) -> bool:
    missing = want.isna().to_numpy()
    if not np.array_equal(missing, got.isna().to_numpy()):
        return False
    if pd.api.types.is_numeric_dtype(want.dtype):  # bool included
        a, b = want.to_numpy(), got.to_numpy()
        return a.dtype == b.dtype and np.array_equal(a[~missing], b[~missing])
    # As Python objects: numpy's fixed-width text ignores a trailing zero byte.
    return want[~missing].tolist() == got[~missing].tolist()


def check_saved(file_path: str, frames: dict, rows: int = 50_000) -> None:
    """Read a slice back and compare every value with what was meant to be
    saved. The table format can change text without an error: it drops a
    zero byte at the end, so two distinct ids can become one. This proves the
    slice for the pandas version in the report; pandas 3.0 reads the text "nan"
    as missing from the same file."""
    with pd.HDFStore(file_path, "r") as f:
        for name in TABLE_NAMES:
            want = frames[name]
            if f.get_storer(name).nrows != len(want):
                raise ValueError(f"{file_path}: {name} lost or gained rows when saved")
            for a in range(0, len(want), rows):
                got = f.select(name, start=a, stop=a + rows)
                part = want.iloc[a:a + rows]
                if list(got.columns) != list(part.columns):
                    raise ValueError(f"{file_path}: {name} columns changed when saved")
                for col in part.columns:
                    if not _same_values(part[col], got[col]):
                        raise ValueError(f"{file_path}: {name}.{col} changed when saved")


# --- reader --------------------------------------------------------------
def _block_frame(values, columns, index) -> pd.DataFrame:
    """One block as a DataFrame, built the way pandas' BlockManagerFixed.read
    builds it (pandas/io/pytables.py), including its string inference."""
    arr = values.T
    if isinstance(arr, np.ndarray):
        arr = np.asfortranarray(arr)
    df = pd.DataFrame(arr, columns=columns, index=index, copy=False)
    if (
        using_string_dtype()
        and isinstance(values, np.ndarray)
        and is_string_array(values, skipna=True)
    ):
        df = df.astype(pd.StringDtype(na_value=np.nan))
    return df


class FixedFrameReader:
    """Reads one pandas fixed-format DataFrame ("frame" storer) by row chunks.

    Numeric blocks are 2D (rows, cols) PyTables arrays read with start/stop
    (pandas' own read_array). Object blocks are single pickled VLArray rows
    that can only be read whole; they are read once, normalized, and sliced
    by position."""

    def __init__(self, store: pd.HDFStore, key: str):
        st = store.get_storer(key)
        if getattr(st, "pandas_kind", None) != "frame":
            raise ValueError(f"/{key} is not a fixed-format frame ({st!r})")
        self.key = key
        self.storer = st
        self.items = st.read_index("axis0")
        self.index = st.read_index("axis1")
        self.nrows = len(self.index)
        self.numeric = []  # (node key, columns, row bytes)
        obj_frames = []
        for i in range(st.nblocks):
            blk_items = st.read_index(f"block{i}_items")
            columns = self.items[self.items.get_indexer(blk_items)]
            node_key = f"block{i}_values"
            node = getattr(st.group, node_key)
            if isinstance(node, tables.VLArray):
                values = st.read_array(node_key)
                obj_frames.append(_block_frame(values, columns, self.index))
            else:
                if node.shape[0] != self.nrows:
                    raise ValueError(
                        f"/{key}/{node_key}: shape {node.shape} vs {self.nrows} rows"
                    )
                row_bytes = node.dtype.itemsize * len(columns)
                self.numeric.append((node_key, columns, row_bytes))
        self.object_frame = pd.concat(obj_frames, axis=1) if obj_frames else None

    def chunks(self, chunk_bytes: int):
        row_bytes = max(1, sum(rb for _, _, rb in self.numeric))
        step = max(1, int(chunk_bytes // row_bytes))
        for a in range(0, self.nrows, step):
            b = min(self.nrows, a + step)
            idx = self.index[a:b]
            parts = [
                _block_frame(self.storer.read_array(k, start=a, stop=b), cols, idx)
                for k, cols, _ in self.numeric
            ]
            if self.object_frame is not None:
                parts.append(self.object_frame.iloc[a:b])
            yield pd.concat(parts, axis=1).reindex(columns=self.items)


def check_column_names(store: pd.HDFStore) -> None:
    """A column name may appear in only one entity table. policyengine-us
    flattens the tables into one namespace and refuses a repeated name."""
    seen: dict = {}
    for entity in ENTITIES:
        for name in store.get_storer(entity).read_index("axis0"):
            if name in seen:
                raise ValueError(f"column {name} is in both {seen[name]} and {entity}")
            seen[name] = entity


def check_ids(ids: pd.Series, name: str) -> pd.Index:
    """An entity's own ids: none missing, none repeated."""
    if ids.isna().any():
        raise ValueError(f"{name} is missing for {int(ids.isna().sum())} rows")
    if not ids.is_unique:
        raise ValueError(f"{name} repeats in the national file")
    return pd.Index(ids)


def _concat_rows(parts: list) -> pd.DataFrame:
    return pd.concat(parts, axis=0) if len(parts) > 1 else parts[0]


def cut(path: str, states: list, out_dir: str, chunk_bytes: int) -> dict:
    t0 = time.perf_counter()
    os.makedirs(out_dir, exist_ok=True)
    converted: dict = {}
    frames = {st: {} for st in states}
    with pd.HDFStore(path, "r") as store:
        check_column_names(store)
        if "/_time_period" in store.keys():
            period = int(store["_time_period"].iloc[0])
            if period != SLICE_TIME_PERIOD:
                raise ValueError(f"the file is for {period}, not {SLICE_TIME_PERIOD}")
        # Households: state_fips == fips.
        rd = FixedFrameReader(store, "household")
        if rd.object_frame is not None:
            cols = normalize_object_columns(rd.object_frame)
            if cols:
                converted["household"] = cols
        sel = {st: [] for st in states}
        fips_counts = {st: 0 for st in STATE_FIPS}
        all_hh_ids = []
        for df in rd.chunks(chunk_bytes):
            all_hh_ids.append(df["household_id"].copy())
            for st, fips in STATE_FIPS.items():
                m = df["state_fips"] == fips
                fips_counts[st] += int(m.sum())
                if st in sel:
                    sel[st].append(df[m])
        n_households = rd.nrows
        national_rows = {"household": n_households}
        known_hh_ids = check_ids(_concat_rows(all_hh_ids), "household_id")
        for st in states:
            frames[st]["household"] = _concat_rows(sel[st])
        del rd, sel
        log(f"household pass done ({n_households} rows), peak {peak_rss_gib():.2f} GiB")

        # People: every person in a kept household.
        rd = FixedFrameReader(store, "person")
        if rd.object_frame is not None:
            cols = normalize_object_columns(rd.object_frame)
            if cols:
                converted["person"] = cols
        hh_ids = {st: set(frames[st]["household"]["household_id"]) for st in states}
        sel = {st: [] for st in states}
        national_gid = {g: [] for g in GROUP_ENTITIES}
        if "person_id" not in rd.items:
            raise ValueError("the person table has no person_id")
        person_ids = []
        for df in rd.chunks(chunk_bytes):
            person_ids.append(df["person_id"].copy())
            orphans = int((~df["person_household_id"].isin(known_hh_ids)).sum())
            if orphans:
                raise ValueError(f"{orphans} people belong to no household in the file")
            for g in GROUP_ENTITIES:
                # A copy, so the chunk's whole block is not kept alive.
                national_gid[g].append(df[f"person_{g}_id"].copy())
            for st in states:
                sel[st].append(df[df["person_household_id"].isin(hh_ids[st])])
        n_persons = rd.nrows
        national_rows["person"] = n_persons
        check_ids(_concat_rows(person_ids), "person_id")
        del person_ids
        for st in states:
            frames[st]["person"] = _concat_rows(sel[st])
        national_gid = {g: _concat_rows(v) for g, v in national_gid.items()}
        del rd, sel
        log(f"person pass done ({n_persons} rows), peak {peak_rss_gib():.2f} GiB")

        # Group entities: every group a kept person belongs to; no group may
        # straddle the state boundary.
        for g in GROUP_ENTITIES:
            ids = {st: set(frames[st]["person"][f"person_{g}_id"].unique()) for st in states}
            for st in states:
                n_members = int(national_gid[g].isin(ids[st]).sum())
                n_person = len(frames[st]["person"])
                if n_members != n_person:
                    raise ValueError(
                        f"{st}: {g} straddles the state boundary "
                        f"({n_members} members vs {n_person} persons)"
                    )
            rd = FixedFrameReader(store, g)
            if rd.object_frame is not None:
                cols = normalize_object_columns(rd.object_frame)
                if cols:
                    converted[g] = cols
            national_rows[g] = rd.nrows
            sel = {st: [] for st in states}
            group_ids = []
            for df in rd.chunks(chunk_bytes):
                group_ids.append(df[f"{g}_id"].copy())
                for st in states:
                    sel[st].append(df[df[f"{g}_id"].isin(ids[st])])
            known_ids = check_ids(_concat_rows(group_ids), f"{g}_id")
            if not national_gid[g].isin(known_ids).all():
                raise ValueError(f"some people belong to a {g} that is not in the file")
            for st in states:
                frames[st][g] = _concat_rows(sel[st])
            del rd, sel
            log(f"{g} pass done, peak {peak_rss_gib():.2f} GiB")
    del national_gid
    print(f"object columns normalized: {converted}", flush=True)

    report: dict = {
        "input": path,
        "states": {},
        "object_columns_normalized": converted,
        "pandas": pd.__version__,
        "tables": tables.__version__,
        "numpy": np.__version__,
        "infer_string": bool(using_string_dtype()),
    }
    for st in states:
        empty = [name for name in ENTITIES if frames[st][name].empty]
        if empty:
            raise ValueError(f"{st} has no rows in: {', '.join(empty)}")
    for st in states:
        out = os.path.join(out_dir, f"{st}.h5")
        sliced = {k: v.reset_index(drop=True) for k, v in frames[st].items()}
        partial = f"{out}.partial"
        save_single_year(partial, sliced, SLICE_TIME_PERIOD)
        check_saved(partial, sliced)
        os.replace(partial, out)
        digest = hashlib.sha256()
        with open(out, "rb") as fh:
            for block in iter(lambda: fh.read(8 * 1024 * 1024), b""):
                digest.update(block)
        report["states"][st] = {
            "households": len(sliced["household"]),
            "persons": len(sliced["person"]),
            **{g: len(sliced[g]) for g in GROUP_ENTITIES},
            "bytes": os.path.getsize(out),
            "sha256": digest.hexdigest(),
        }
        print(f"sha256 {digest.hexdigest()}  {st}.h5", flush=True)
        log(
            f"{st}: {len(sliced['household'])} hh / {len(sliced['person'])} persons "
            f"-> {os.path.getsize(out) / 1e6:.1f}MB"
        )
        frames[st] = None

    # Coverage: every national household is in exactly one state's slice
    # (counted for all 51 states, written or not).
    total_hh = sum(fips_counts.values())
    report["coverage"] = {
        "households_national": n_households,
        "households_in_51_states": total_hh,
        "by_state": fips_counts,
    }
    report["national_rows"] = national_rows
    report["seconds"] = round(time.perf_counter() - t0, 1)
    report["peak_rss_gib"] = round(peak_rss_gib(), 3)
    if total_hh != n_households:
        raise ValueError(
            f"Slices do not partition the frame: {total_hh}/{n_households} households"
        )
    return report


def household_counts(path: str) -> dict:
    """Unweighted households per state, for planning passes."""
    counts = {st: 0 for st in STATE_FIPS}
    with pd.HDFStore(path, "r") as store:
        for df in FixedFrameReader(store, "household").chunks(256 * 1024 * 1024):
            by_fips = df["state_fips"].value_counts()
            for st, fips in STATE_FIPS.items():
                counts[st] += int(by_fips.get(fips, 0))
    return counts


def plan_passes(counts: dict, states: list, max_households: int) -> list:
    """Group states into passes of at most max_households (first fit, largest
    first). A state larger than that gets its own pass."""
    passes: list = []
    for st in sorted(states, key=lambda s: (-counts[s], s)):
        for group in passes:
            if sum(counts[s] for s in group) + counts[st] <= max_households:
                group.append(st)
                break
        else:
            passes.append([st])
    return passes


def in_fresh_process(fn, *args):
    """Run fn(*args) in a new process, so its memory is returned afterwards.
    A worker that is killed is an error here; multiprocessing.Pool would wait
    for it forever."""
    context = multiprocessing.get_context("spawn")
    with ProcessPoolExecutor(max_workers=1, mp_context=context) as pool:
        try:
            return pool.submit(fn, *args).result()
        except BrokenProcessPool as exc:
            raise RuntimeError(
                "a worker was killed, most likely for memory: lower --max-households"
            ) from exc


def cut_in_passes(path: str, states: list, out_dir: str, chunk_bytes: int,
                  max_households: int) -> dict:
    """Cut the states pass by pass, each in a fresh process, and merge the
    reports. Slices these states already have in out_dir are removed once the
    national file's household table has been read, so a run that fails while
    cutting leaves none from an earlier file."""
    outputs = [Path(out_dir, f"{st}.h5") for st in states]
    if Path(path).resolve() in {out.resolve() for out in outputs}:
        raise RuntimeError(f"{path} is one of the slices this run would replace")
    passes = plan_passes(household_counts(path), states, max_households)
    for out in outputs:
        out.unlink(missing_ok=True)
    log(f"{len(states)} states in {len(passes)} passes: "
        + "; ".join(",".join(p) for p in passes))
    merged: dict = {"slices": {}, "passes": []}
    for group in passes:
        report = in_fresh_process(cut, path, group, out_dir, chunk_bytes)
        merged["slices"].update(report["states"])
        merged["passes"].append({
            "states": group,
            "seconds": report["seconds"],
            "peak_rss_gib": report["peak_rss_gib"],
        })
        for key in ("coverage", "national_rows", "object_columns_normalized",
                    "pandas", "tables", "numpy"):
            merged[key] = report[key]
    if set(merged["slices"]) != set(states):
        raise ValueError(f"missing slices: {sorted(set(states) - set(merged['slices']))}")
    if set(states) == set(STATE_FIPS):
        for name, national in merged["national_rows"].items():
            key = {"household": "households", "person": "persons"}.get(name, name)
            total = sum(s[key] for s in merged["slices"].values())
            if total != national:
                raise ValueError(f"the 51 slices hold {total} of {national} {name} rows")
    return merged


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("national", help="national Microcosm .h5 (pandas fixed format)")
    p.add_argument("--states", required=True, help="comma-separated codes, or ALL")
    p.add_argument("--out", required=True, help="output folder for <ST>.h5")
    p.add_argument("--chunk-mb", type=int, default=256, help="numeric rows per read, in MB")
    p.add_argument("--max-households", type=int, default=385_000,
                   help="most sample households per pass (385,000 peaked at 9.2 GiB)")
    p.add_argument("--report", help="write the JSON report here")
    args = p.parse_args(argv)
    if args.states.strip().upper() == "ALL":
        states = list(STATE_FIPS)
    else:
        states = [s.strip().upper() for s in args.states.split(",") if s.strip()]
    unknown = [s for s in states if s not in STATE_FIPS]
    if unknown or not states:
        p.error(f"unknown states: {unknown}" if unknown else "no states given")
    report = cut_in_passes(args.national, states, args.out,
                           args.chunk_mb * 1024 * 1024, args.max_households)
    if args.report:
        Path(args.report).write_text(json.dumps(report, indent=1))
    for done in report["passes"]:
        log(f"{','.join(done['states'])}: {done['seconds']} s, peak {done['peak_rss_gib']} GiB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
