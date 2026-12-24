"""The streaming slicer writes what a plain whole-file cut would.

Builds a small national file in the format Microcosm releases use (pandas
"fixed" frames) and compares every slice with the same selection made on the
frames in memory.
"""

from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "slice_states_streaming.py"
spec = importlib.util.spec_from_file_location("slice_states_streaming", SCRIPT)
slicer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(slicer)

GROUPS = slicer.GROUP_ENTITIES


def national_frames(households_per_state: int = 7, seed: int = 0) -> dict:
    """Every state, shuffled, with two people and one of each group per
    household, and the column types the releases hold."""
    rng = np.random.default_rng(seed)
    fips = np.repeat(list(slicer.STATE_FIPS.values()), households_per_state)
    rng.shuffle(fips)
    n = len(fips)
    hh_ids = rng.permutation(np.arange(1000, 1000 + n))
    household = pd.DataFrame({
        "household_id": hh_ids,
        "state_fips": fips.astype("int64"),
        "household_weight": rng.random(n) * 100,
        "bedrooms": rng.integers(0, 6, n).astype("int16"),
        "source_id": pd.Series([b"b%d" % i if i % 2 else f"s{i}" for i in range(n)], dtype=object),
    })
    person_hh = rng.permutation(np.repeat(hh_ids, 2))
    m = len(person_hh)
    flags = pd.Series(rng.choice([True, False], m), dtype=object)
    partly_missing = flags.copy()
    partly_missing[rng.random(m) < 0.3] = np.nan
    person = pd.DataFrame({
        "person_id": np.arange(m),
        "person_household_id": person_hh,
        "age": rng.integers(0, 90, m).astype("float64"),
        "is_female": rng.choice([True, False], m),
        "complete_flag": flags,
        "partly_missing_flag": partly_missing,
        **{f"person_{g}_id": person_hh * 10 + k for k, g in enumerate(GROUPS)},
    })
    frames = {"household": household, "person": person}
    for k, g in enumerate(GROUPS):
        frames[g] = pd.DataFrame({
            f"{g}_id": rng.permutation(hh_ids) * 10 + k,
            f"{g}_value": rng.random(n),
        })
    return frames


def write_national(path: Path, frames: dict) -> str:
    with pd.HDFStore(path, "w") as store:
        for name, df in frames.items():
            store.put(name, df, format="fixed")
    return str(path)


def expected_slice(frames: dict, state: str) -> dict:
    hh = frames["household"]
    hh = hh[hh["state_fips"] == slicer.STATE_FIPS[state]]
    person = frames["person"]
    person = person[person["person_household_id"].isin(hh["household_id"])]
    out = {"household": hh, "person": person}
    for g in GROUPS:
        out[g] = frames[g][frames[g][f"{g}_id"].isin(person[f"person_{g}_id"])]
    return {k: v.reset_index(drop=True) for k, v in out.items()}


@pytest.fixture(scope="module")
def cut_all(tmp_path_factory):
    folder = tmp_path_factory.mktemp("slices")
    frames = national_frames()
    national = write_national(folder / "national.h5", frames)
    report_path = folder / "manifest.json"
    # From the command line, as the workflow runs it: each pass starts a fresh
    # process. A low cap forces several passes.
    subprocess.run(
        [sys.executable, str(SCRIPT), national, "--states", "ALL",
         "--out", str(folder / "out"), "--max-households", "100",
         "--report", str(report_path)],
        check=True,
    )
    return frames, folder / "out", json.loads(report_path.read_text())


@pytest.mark.parametrize("state", ["CA", "WY", "DC"])
def test_slice_equals_a_whole_file_selection(cut_all, state):
    frames, out, _ = cut_all
    expected = expected_slice(frames, state)
    with pd.HDFStore(out / f"{state}.h5", "r") as store:
        for name, want in expected.items():
            got = store[name]
            assert list(got.columns) == list(want.columns)
            assert len(got) == len(want) > 0
            for col in want.columns.difference(
                ["source_id", "complete_flag", "partly_missing_flag"]
            ):
                pd.testing.assert_series_equal(got[col], want[col])
        assert store["_time_period"].iloc[0] == 2024
        person = store["person"]
        source = store["household"]["source_id"]
    want = expected["person"]
    assert person["complete_flag"].dtype == bool
    assert (person["complete_flag"] == want["complete_flag"].astype(bool)).all()
    # Missing stays missing; it is never stored as True.
    assert want["partly_missing_flag"].isna().any()
    pd.testing.assert_series_equal(
        person["partly_missing_flag"], want["partly_missing_flag"].astype(float)
    )
    decoded = expected["household"]["source_id"].map(
        lambda v: v.decode() if isinstance(v, bytes) else v
    )
    assert list(source) == list(decoded)


def test_chunk_size_does_not_change_a_slice(tmp_path):
    national = write_national(tmp_path / "national.h5", national_frames(seed=1))
    small = slicer.cut(national, ["TX"], str(tmp_path / "small"), chunk_bytes=400)
    whole = slicer.cut(national, ["TX"], str(tmp_path / "whole"), chunk_bytes=10**9)
    assert small["states"]["TX"]["persons"] == whole["states"]["TX"]["persons"]
    for name in slicer.ENTITIES:
        pd.testing.assert_frame_equal(
            pd.read_hdf(tmp_path / "small" / "TX.h5", name),
            pd.read_hdf(tmp_path / "whole" / "TX.h5", name),
        )


def test_same_input_gives_the_same_sha256(tmp_path):
    national = write_national(tmp_path / "national.h5", national_frames(seed=4))
    first = slicer.cut(national, ["VT"], str(tmp_path / "a"), chunk_bytes=10**9)
    time.sleep(1.1)  # HDF5 timestamps have one-second resolution
    second = slicer.cut(national, ["VT"], str(tmp_path / "b"), chunk_bytes=10**9)
    assert first["states"]["VT"]["sha256"] == second["states"]["VT"]["sha256"]


def test_report_covers_every_household_and_person(cut_all):
    frames, out, report = cut_all
    assert set(report["slices"]) == set(slicer.STATE_FIPS)
    assert len(report["passes"]) > 1
    assert sum(s["households"] for s in report["slices"].values()) == len(frames["household"])
    assert sum(s["persons"] for s in report["slices"].values()) == len(frames["person"])
    for state, entry in report["slices"].items():
        assert (out / f"{state}.h5").stat().st_size == entry["bytes"]
        assert len(entry["sha256"]) == 64


def test_household_outside_the_51_states_is_an_error(tmp_path):
    frames = national_frames(seed=2)
    frames["household"].loc[0, "state_fips"] = 72
    national = write_national(tmp_path / "national.h5", frames)
    with pytest.raises(ValueError, match="do not partition"):
        slicer.cut(national, ["WY"], str(tmp_path / "out"), chunk_bytes=10**9)


def test_group_across_a_state_line_is_an_error(tmp_path):
    frames = national_frames(seed=3)
    person, hh = frames["person"], frames["household"]
    fips = person["person_household_id"].map(hh.set_index("household_id")["state_fips"])
    in_wy = person.index[fips == slicer.STATE_FIPS["WY"]][0]
    in_ca = person.index[fips == slicer.STATE_FIPS["CA"]][0]
    person.loc[in_ca, "person_tax_unit_id"] = person.loc[in_wy, "person_tax_unit_id"]
    national = write_national(tmp_path / "national.h5", frames)
    with pytest.raises(ValueError, match="tax_unit straddles"):
        slicer.cut(national, ["WY"], str(tmp_path / "out"), chunk_bytes=10**9)


def _wy_ids(frames):
    hh = frames["household"]
    return hh.loc[hh["state_fips"] == slicer.STATE_FIPS["WY"], "household_id"]


def _no_wy_households(frames):
    hh = frames["household"]
    hh.loc[hh["state_fips"] == slicer.STATE_FIPS["WY"], "state_fips"] = slicer.STATE_FIPS["CO"]


def _repeated_household_id(frames):
    hh = frames["household"]
    ca = hh.loc[hh["state_fips"] == slicer.STATE_FIPS["CA"], "household_id"].iloc[0]
    hh.loc[_wy_ids(frames).index[0], "household_id"] = ca


def _orphan_person(frames):
    frames["person"].loc[0, "person_household_id"] = -1


def _no_wy_tax_units(frames):
    person, units = frames["person"], frames["tax_unit"]
    ids = person.loc[person["person_household_id"].isin(_wy_ids(frames)), "person_tax_unit_id"]
    frames["tax_unit"] = units[~units["tax_unit_id"].isin(ids)].reset_index(drop=True)


def _repeated_tax_unit_id(frames):
    frames["tax_unit"].loc[0, "tax_unit_id"] = frames["tax_unit"].loc[1, "tax_unit_id"]


def _no_person_id(frames):
    del frames["person"]["person_id"]


def _repeated_person_id(frames):
    frames["person"].loc[0, "person_id"] = frames["person"].loc[1, "person_id"]


def _missing_tax_unit_ids(frames):
    person, units = frames["person"], frames["tax_unit"]
    gone = person.loc[person["person_household_id"].isin(_wy_ids(frames)), "person_tax_unit_id"]
    units["tax_unit_id"] = units["tax_unit_id"].where(~units["tax_unit_id"].isin(gone))
    person["person_tax_unit_id"] = person["person_tax_unit_id"].where(
        ~person["person_tax_unit_id"].isin(gone)
    )


def _missing_household_id(frames):
    hh, person = frames["household"], frames["person"]
    gone = _wy_ids(frames).iloc[0]
    hh["household_id"] = hh["household_id"].where(hh["household_id"] != gone)
    person["person_household_id"] = person["person_household_id"].where(
        person["person_household_id"] != gone
    )


def _name_in_two_tables(frames):
    frames["person"]["source_id"] = 1


@pytest.mark.parametrize(
    "break_file, message",
    [
        (_no_wy_households, "WY has no rows in"),
        (_repeated_household_id, "household_id repeats"),
        (_orphan_person, "belong to no household"),
        (_no_wy_tax_units, "tax_unit that is not in the file"),
        (_repeated_tax_unit_id, "tax_unit_id repeats"),
        (_no_person_id, "no person_id"),
        (_repeated_person_id, "person_id repeats"),
        (_missing_tax_unit_ids, "tax_unit_id is missing"),
        (_missing_household_id, "household_id is missing"),
        (_name_in_two_tables, "source_id is in both household and person"),
    ],
)
def test_a_broken_national_file_is_an_error(tmp_path, break_file, message):
    frames = national_frames(seed=5)
    break_file(frames)
    national = write_national(tmp_path / "national.h5", frames)
    with pytest.raises(ValueError, match=message):
        slicer.cut(national, ["WY"], str(tmp_path / "out"), chunk_bytes=10**9)
    assert not (tmp_path / "out" / "WY.h5").exists()


@pytest.mark.parametrize("year, fails", [(2024, False), (2025, True)])
def test_the_source_year_must_match(tmp_path, year, fails):
    national = write_national(tmp_path / "national.h5", national_frames(seed=6))
    with pd.HDFStore(national, "a") as store:
        store.put("_time_period", pd.Series([year]), format="table")
    if fails:
        with pytest.raises(ValueError, match="the file is for 2025"):
            slicer.cut(national, ["WY"], str(tmp_path / "out"), chunk_bytes=10**9)
    else:
        slicer.cut(national, ["WY"], str(tmp_path / "out"), chunk_bytes=10**9)


def _alaska_people(frames):
    hh, person = frames["household"], frames["person"]
    ak = hh.loc[hh["state_fips"] == slicer.STATE_FIPS["AK"], "household_id"]
    return person.index[person["person_household_id"].isin(ak)]


def test_ids_that_would_merge_when_saved_are_an_error(tmp_path):
    frames = national_frames(seed=7)
    first, second = _alaska_people(frames)[:2]
    ids = frames["person"]["person_id"].astype(str).astype(object)
    ids[first], ids[second] = "999999", "999999\0"
    frames["person"]["person_id"] = ids
    national = write_national(tmp_path / "national.h5", frames)
    with pytest.raises(ValueError, match="person.person_id changed when saved"):
        slicer.cut(national, ["AK"], str(tmp_path / "out"), chunk_bytes=10**9)
    assert not (tmp_path / "out" / "AK.h5").exists()


def test_text_that_looks_missing_stays_text(tmp_path):
    frames = national_frames(seed=8)
    label = pd.Series(["x"] * len(frames["person"]), dtype=object)
    text, empty, missing = _alaska_people(frames)[:3]
    label[text], label[empty], label[missing] = "nan", "", None
    frames["person"]["label"] = label
    national = write_national(tmp_path / "national.h5", frames)
    slicer.cut(national, ["AK"], str(tmp_path / "out"), chunk_bytes=10**9)
    got = pd.read_hdf(tmp_path / "out" / "AK.h5", "person")["label"]
    assert got.isna().sum() == 1
    assert sorted(got.dropna())[:2] == ["", "nan"]


def test_check_saved_sees_one_changed_value(tmp_path):
    frames = {n: pd.DataFrame({f"{n}_id": range(7), f"{n}_x": np.arange(7) / 3})
              for n in slicer.TABLE_NAMES}
    frames["person"].loc[3, "person_x"] = np.nan
    path = str(tmp_path / "WY.h5")
    slicer.save_single_year(path, frames, 2024)
    slicer.check_saved(path, frames, rows=2)
    for value in (0.0, 1.0000000001):
        changed = {**frames, "person": frames["person"].copy()}
        changed["person"].loc[3 if value == 0.0 else 6, "person_x"] = value
        with pytest.raises(ValueError, match="person.person_x changed"):
            slicer.check_saved(path, changed, rows=2)


@pytest.mark.parametrize(
    "change, message",
    [
        (lambda p: p.iloc[:4], "person lost or gained rows"),
        (lambda p: p.rename(columns={"person_x": "x"}), "person columns changed"),
        (lambda p: p[["person_id"]], "person columns changed"),
        (lambda p: p.assign(person_x=p["person_x"].where(p.index != 5)), "person_x changed"),
        (lambda p: p.assign(person_x=p["person_x"].astype("float32")), "person_x changed"),
        (lambda p: p.assign(person_id=p["person_id"].astype("int32")), "person_id changed"),
    ],
)
def test_check_saved_sees_other_changes(tmp_path, change, message):
    # Whole multiples of the piece size, so only the row count shows a lost end.
    frames = {n: pd.DataFrame({f"{n}_id": range(6), f"{n}_x": np.arange(6) / 4})
              for n in slicer.TABLE_NAMES}
    path = str(tmp_path / "WY.h5")
    slicer.save_single_year(path, frames, 2024)
    with pytest.raises(ValueError, match=message):
        slicer.check_saved(path, {**frames, "person": change(frames["person"])}, rows=2)


def test_a_killed_worker_is_an_error():
    assert slicer.in_fresh_process(len, "abc") == 3
    with pytest.raises(RuntimeError, match="a worker was killed"):
        slicer.in_fresh_process(os._exit, 9)


def test_a_failed_run_leaves_no_slice_from_an_earlier_file(tmp_path):
    def run(national):
        return subprocess.run(
            [sys.executable, str(SCRIPT), national, "--states", "WY,AK",
             "--out", str(tmp_path / "out")],
            capture_output=True, text=True,
        )

    assert run(write_national(tmp_path / "good.h5", national_frames(seed=9))).returncode == 0
    assert len(list((tmp_path / "out").glob("*.h5"))) == 2
    frames = national_frames(seed=10)
    _orphan_person(frames)
    failed = run(write_national(tmp_path / "bad.h5", frames))
    assert failed.returncode != 0
    assert "belong to no household" in failed.stderr
    assert list((tmp_path / "out").glob("*.h5")) == []


def test_a_mistyped_input_costs_no_earlier_slice(tmp_path):
    earlier = tmp_path / "VT.h5"
    earlier.write_text("an earlier slice")
    with pytest.raises(Exception):
        slicer.cut_in_passes(str(tmp_path / "no-such-file.h5"), ["VT"], str(tmp_path),
                             1 << 20, 1_000)
    assert earlier.read_text() == "an earlier slice"


def test_the_input_is_never_one_of_the_outputs(tmp_path):
    national = tmp_path / "DC.h5"
    national.write_text("the national file")
    with pytest.raises(RuntimeError, match="would replace"):
        slicer.cut_in_passes(str(national), ["DC"], str(tmp_path), 1 << 20, 1_000)
    assert national.read_text() == "the national file"


def test_codes_zero_and_one_are_not_booleans():
    df = pd.DataFrame({
        "code": pd.Series([0, 1, 1, 0], dtype=object),
        "code_missing": pd.Series([0, None, 1, 0], dtype=object),
        "mixed": pd.Series([True, 1, False, True], dtype=object),
        "flag": pd.Series([True, False, None, np.bool_(True)], dtype=object),
    })
    slicer.normalize_object_columns(df)
    # Numbers, not bool and not text: policyengine-us refuses the text "0.0"
    # for a True/False input, and numpy reads any text as True.
    assert set(df.dtypes) == {np.dtype(float)}
    assert df["code"].tolist() == [0, 1, 1, 0]
    assert df["code_missing"].isna().tolist() == [False, True, False, False]
    assert df["code_missing"].dropna().tolist() == [0, 1, 0]
    assert df["mixed"].tolist() == [1, 1, 0, 1]
    assert df["flag"].isna().tolist() == [False, False, True, False]


def test_missing_object_values_stay_missing():
    df = pd.DataFrame({
        "flag": pd.Series([True, pd.NA, False, None], dtype=object),
        "all_missing": pd.Series([np.nan, None, pd.NA, np.nan], dtype=object),
        "text": pd.Series([b"a", None, "b", np.nan], dtype=object),
        "whole_flag": pd.Series([True, False, True, True], dtype=object),
    })
    slicer.normalize_object_columns(df)
    assert df["flag"].dtype == df["all_missing"].dtype == float
    assert df["flag"].tolist()[::2] == [1.0, 0.0]
    assert df["flag"].isna().tolist() == [False, True, False, True]
    assert df["all_missing"].isna().all()
    assert df["text"].isna().tolist() == [False, True, False, True]
    assert df["text"].tolist()[::2] == ["a", "b"]
    assert df["whole_flag"].dtype == bool


def test_plan_passes_respects_the_cap():
    counts = {"CA": 90, "TX": 60, "NY": 50, "WY": 5, "VT": 5}
    passes = slicer.plan_passes(counts, list(counts), 100)
    assert sorted(st for group in passes for st in group) == sorted(counts)
    assert all(sum(counts[s] for s in group) <= 100 for group in passes)
    # A state above the cap still gets a pass, on its own.
    assert ["CA"] in slicer.plan_passes(counts, list(counts), 80)
