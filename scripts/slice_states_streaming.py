"""Cut per-state slices of a Microcosm national file without loading it whole.

Same output as ``build_slices`` in scripts/build_populace_state_slices.py for
the same input file: the same households (state_fips), the same people and
group entities, the same object-column normalization, the same row order and
the same writer. The difference is how the national file is read. That script
loads every entity table whole through ``USSingleYearDataset`` (it asks Modal
for 128 GiB); this one reads each pandas "fixed" frame's numeric blocks in row
chunks and its object blocks whole, so a slice, or a few states at once, fits
in a few GB. Plain pandas / PyTables / numpy; no Modal, no policyengine-us.

    python scripts/slice_states_streaming.py NATIONAL.h5 --states WY,IN,CA \
        --out /mnt/slices

Prints a sha256 per slice and a JSON report at the end.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import resource
import sys
import time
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

# Copied from scripts/build_populace_state_slices.py (that module imports
# modal at the top, so it is not imported here).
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
# The slice's time period: build_slices passes time_period=2024.
SLICE_TIME_PERIOD = 2024


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S', time.gmtime())}Z] {msg}", flush=True)


def peak_rss_gib() -> float:
    # ru_maxrss is KiB on Linux, bytes on macOS.
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return rss / (1024**3 if sys.platform == "darwin" else 1024**2)


# --- normalization: copied from build_slices -----------------------------
# Spine bookkeeping columns (source ids etc.) load as mixed-dtype objects
# that HDF "table" format refuses to re-save; every object column becomes str
# (pure-bool ones bool). Bytes are DECODED, not str()-ed. build_slices runs
# this over each whole national entity table; here it runs over each whole
# national object block, which holds the same columns with the same values
# (object blocks are read whole), so the bool-or-str choice is the same.
def _to_str(v):
    return v.decode("utf-8") if isinstance(v, bytes) else str(v)


def normalize_object_columns(df: pd.DataFrame) -> list:
    converted = []
    for col in df.columns:
        if df[col].dtype == object:
            uniques = set(df[col].dropna().unique())
            if uniques <= {True, False}:
                df[col] = df[col].astype(bool)
            else:
                df[col] = df[col].map(_to_str)
            converted.append(col)
    return converted


# --- writer: copied from policyengine-us ---------------------------------
# policyengine_us/data/dataset_schema.py, USSingleYearDataset.save (the same
# code in policyengine-us 2.2.1, which build_slices pins; the file did not
# change between 2026-07-22 and 2026-11-18). build_slices calls it through
# USSingleYearDataset(time_period=2024, **frames).save(out).
TABLE_NAMES = ("person", "household", "tax_unit", "spm_unit", "family", "marital_unit")


def save_single_year(file_path: str, frames: dict, time_period: int) -> None:
    tables_ = tuple(frames.get(n, pd.DataFrame()) for n in TABLE_NAMES)
    Path(file_path).unlink(missing_ok=True)
    with pd.HDFStore(file_path) as f:
        for name, df in zip(TABLE_NAMES, tables_):
            if len(df) > 0:
                f.put(name, df, format="table", data_columns=True)
        f.put(
            "_time_period",
            pd.Series([int(str(time_period))]),
            format="table",
        )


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
        self.layout = []
        for i in range(st.nblocks):
            blk_items = st.read_index(f"block{i}_items")
            columns = self.items[self.items.get_indexer(blk_items)]
            node_key = f"block{i}_values"
            node = getattr(st.group, node_key)
            if isinstance(node, tables.VLArray):
                values = st.read_array(node_key)
                obj_frames.append(_block_frame(values, columns, self.index))
                self.layout.append((node_key, "object", len(columns)))
            else:
                if node.shape[0] != self.nrows:
                    raise ValueError(
                        f"/{key}/{node_key}: shape {node.shape} vs {self.nrows} rows"
                    )
                row_bytes = node.dtype.itemsize * len(columns)
                self.numeric.append((node_key, columns, row_bytes))
                self.layout.append((node_key, str(node.dtype), len(columns)))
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


def _concat_rows(parts: list) -> pd.DataFrame:
    return pd.concat(parts, axis=0) if len(parts) > 1 else parts[0]


def cut(path: str, states: list, out_dir: str, chunk_bytes: int) -> dict:
    t0 = time.perf_counter()
    os.makedirs(out_dir, exist_ok=True)
    converted: dict = {}
    frames = {st: {} for st in states}
    structure = {}
    with pd.HDFStore(path, "r") as store:
        # Households: state_fips == fips, as build_slices does.
        rd = FixedFrameReader(store, "household")
        structure["household"] = rd.layout
        if rd.object_frame is not None:
            cols = normalize_object_columns(rd.object_frame)
            if cols:
                converted["household"] = cols
        sel = {st: [] for st in states}
        fips_counts = {st: 0 for st in STATE_FIPS}
        for df in rd.chunks(chunk_bytes):
            for st, fips in STATE_FIPS.items():
                m = df["state_fips"] == fips
                fips_counts[st] += int(m.sum())
                if st in sel:
                    sel[st].append(df[m])
        n_households = rd.nrows
        for st in states:
            frames[st]["household"] = _concat_rows(sel[st])
        del rd, sel
        log(f"household pass done ({n_households} rows), peak {peak_rss_gib():.2f} GiB")

        # People: every person in a kept household.
        rd = FixedFrameReader(store, "person")
        structure["person"] = rd.layout
        if rd.object_frame is not None:
            cols = normalize_object_columns(rd.object_frame)
            if cols:
                converted["person"] = cols
        hh_ids = {st: set(frames[st]["household"]["household_id"]) for st in states}
        sel = {st: [] for st in states}
        national_gid = {g: [] for g in GROUP_ENTITIES}
        for df in rd.chunks(chunk_bytes):
            for g in GROUP_ENTITIES:
                # A copy, so the chunk's whole block is not kept alive.
                national_gid[g].append(df[f"person_{g}_id"].copy())
            for st in states:
                sel[st].append(df[df["person_household_id"].isin(hh_ids[st])])
        n_persons = rd.nrows
        for st in states:
            frames[st]["person"] = _concat_rows(sel[st])
        national_gid = {g: _concat_rows(v) for g, v in national_gid.items()}
        del rd, sel
        log(f"person pass done ({n_persons} rows), peak {peak_rss_gib():.2f} GiB")

        # Group entities: every group a kept person belongs to; no group may
        # straddle the state boundary (same check and message as build_slices).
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
            structure[g] = rd.layout
            if rd.object_frame is not None:
                cols = normalize_object_columns(rd.object_frame)
                if cols:
                    converted[g] = cols
            sel = {st: [] for st in states}
            for df in rd.chunks(chunk_bytes):
                for st in states:
                    sel[st].append(df[df[f"{g}_id"].isin(ids[st])])
            for st in states:
                frames[st][g] = _concat_rows(sel[st])
            del rd, sel
            log(f"{g} pass done, peak {peak_rss_gib():.2f} GiB")
    del national_gid
    print(f"object columns normalized: {converted}", flush=True)

    report: dict = {
        "input": path,
        "states": {},
        "structure": structure,
        "object_columns_normalized": converted,
        "pandas": pd.__version__,
        "tables": tables.__version__,
        "numpy": np.__version__,
        "infer_string": bool(using_string_dtype()),
    }
    for st in states:
        out = os.path.join(out_dir, f"{st}.h5")
        sliced = {k: v.reset_index(drop=True) for k, v in frames[st].items()}
        save_single_year(out, sliced, SLICE_TIME_PERIOD)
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

    # Coverage, as build_slices checks it: every national household is in
    # exactly one state's slice (counted for all 51 states, written or not).
    total_hh = sum(fips_counts.values())
    report["coverage"] = {
        "households_national": n_households,
        "households_in_51_states": total_hh,
        "by_state": fips_counts,
    }
    report["persons_national"] = n_persons
    report["seconds"] = round(time.perf_counter() - t0, 1)
    report["peak_rss_gib"] = round(peak_rss_gib(), 3)
    if total_hh != n_households:
        raise ValueError(
            f"Slices do not partition the frame: {total_hh}/{n_households} households"
        )
    return report


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("national", help="national Microcosm .h5 (pandas fixed format)")
    p.add_argument("--states", required=True, help="comma-separated codes, or ALL")
    p.add_argument("--out", required=True, help="output folder for <ST>.h5")
    p.add_argument("--chunk-mb", type=int, default=256, help="numeric rows per read, in MB")
    p.add_argument("--report", help="write the JSON report here too")
    args = p.parse_args(argv)
    if args.states.strip().upper() == "ALL":
        states = list(STATE_FIPS)
    else:
        states = [s.strip().upper() for s in args.states.split(",") if s.strip()]
    unknown = [s for s in states if s not in STATE_FIPS]
    if unknown:
        p.error(f"unknown states: {unknown}")
    report = cut(args.national, states, args.out, args.chunk_mb * 1024 * 1024)
    text = json.dumps(report, indent=1, default=str)
    if args.report:
        Path(args.report).write_text(text)
    print(json.dumps({k: v for k, v in report.items() if k != "structure"}, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
