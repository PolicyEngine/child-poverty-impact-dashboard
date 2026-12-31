"""upload_state_slices.py checks every copy and never overwrites one.

gh and modal are replaced by a fake that keeps the artifacts and the Volume
in dictionaries, so nothing is sent anywhere.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"


def load(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


uploader = load("upload_state_slices")
STATES = uploader.STATES
TAG = "abc1234-0101"


class Fake:
    def __init__(self):
        self.slices = {f"{s}.h5": s.encode() * 10 for s in STATES}
        self.volume = {"/766b7c7/AK.h5": b"live"}
        self.puts = []
        self.most_local_slices = 0
        self.corrupt_upload = None
        self.manifest = json.dumps({
            "source_file": {
                "revision": "0" * 40,
                "file_path": "releases/x/x-acs-local-abc1234-20270101T010203Z/x.h5",
            },
            "slices": {
                s: {"sha256": hashlib.sha256(self.slices[f"{s}.h5"]).hexdigest()} for s in STATES
            },
        }).encode()

    def __call__(self, *args):
        if args[:3] == ("gh", "run", "download"):
            name, folder = args[args.index("-n") + 1], Path(args[args.index("-D") + 1])
            if name == "slice-manifest":
                (folder / "manifest.json").write_bytes(self.manifest)
            else:
                file = name.removeprefix("slice-") + ".h5"
                (folder / file).write_bytes(self.slices[file])
                self.most_local_slices = max(
                    self.most_local_slices, len(list(folder.glob("*.h5")))
                )
            return ""
        assert args[:2] == ("modal", "volume"), args
        action, volume = args[2], args[3]
        assert volume == "cpid-populace-slices"
        if action == "ls":
            prefix = args[4].rstrip("/") + "/"
            inside = [k[len(prefix):] for k in self.volume if k.startswith(prefix)]
            kinds = {k.split("/")[0]: "dir" if "/" in k else "file" for k in inside}
            return json.dumps([
                {"Filename": (prefix + name).strip("/"), "Type": kind,
                 "Created/Modified": "2026-12-24 00:00 EST", "Size": "1 B"}
                for name, kind in kinds.items()
            ])
        if action == "put":
            assert "--force" not in args and "-f" not in args
            local, remote = args[4], args[5]
            if remote in self.volume:
                raise RuntimeError("file exists")
            data = Path(local).read_bytes()
            self.volume[remote] = b"bad" if remote.endswith(str(self.corrupt_upload)) else data
            self.puts.append(remote)
            return ""
        if action == "get":
            Path(args[5]).write_bytes(self.volume[args[4]])
            return ""
        raise AssertionError(args)


@pytest.fixture
def fake(monkeypatch):
    f = Fake()
    monkeypatch.setattr(uploader, "run", f)
    return f


def test_uploads_every_slice_then_the_manifest(fake):
    uploader.upload("1", TAG)
    assert {k for k in fake.volume if k.startswith(f"/{TAG}/")} == {
        f"/{TAG}/{s}.h5" for s in STATES
    } | {f"/{TAG}/manifest.json"}
    assert fake.puts[-1] == f"/{TAG}/manifest.json"
    assert fake.volume["/766b7c7/AK.h5"] == b"live"
    assert fake.most_local_slices == 1


def test_a_repeat_uploads_only_what_is_missing(fake):
    fake.volume[f"/{TAG}/CA.h5"] = fake.slices["CA.h5"]
    uploader.upload("1", TAG)
    assert f"/{TAG}/CA.h5" not in fake.puts
    fake.puts.clear()
    uploader.upload("1", TAG)
    assert fake.puts == []


@pytest.mark.parametrize("state", ["AK", "CA", "WY"])
def test_a_folder_another_run_began_is_left_alone(fake, state):
    fake.volume[f"/{TAG}/{state}.h5"] = b"something else"
    with pytest.raises(RuntimeError, match="on the Volume has sha256"):
        uploader.upload("1", TAG)
    assert fake.volume[f"/{TAG}/{state}.h5"] == b"something else"
    assert fake.puts == []


def test_a_folder_named_like_a_slice_is_refused(fake):
    fake.volume[f"/{TAG}/AK.h5/AK.h5"] = fake.slices["AK.h5"]
    with pytest.raises(RuntimeError, match="something other than files"):
        uploader.upload("1", TAG)
    assert fake.puts == []


def test_a_file_named_like_the_folder_is_refused(fake):
    fake.volume[f"/{TAG}"] = b"x"
    with pytest.raises(RuntimeError, match="is a file, not a folder"):
        uploader.upload("1", TAG)


def test_a_damaged_manifest_upload_is_reported(fake):
    fake.corrupt_upload = "manifest.json"
    with pytest.raises(RuntimeError, match="manifest.json on the Volume has sha256"):
        uploader.upload("1", TAG)


def test_a_bad_download_is_never_uploaded(fake):
    fake.slices["AK.h5"] = b"truncated"
    with pytest.raises(RuntimeError, match="does not match the run's manifest"):
        uploader.upload("1", TAG)
    assert fake.puts == []


def test_a_bad_upload_stops_before_the_manifest(fake):
    fake.corrupt_upload = "WY.h5"
    with pytest.raises(RuntimeError, match="on the Volume has sha256"):
        uploader.upload("1", TAG)
    assert f"/{TAG}/manifest.json" not in fake.volume


def test_the_state_list_matches_the_slicer():
    assert STATES == sorted(load("slice_states_streaming").STATE_FIPS)


def test_a_manifest_without_every_state_is_refused(fake):
    manifest = json.loads(fake.manifest)
    manifest["slices"]["XX"] = manifest["slices"].pop("WY")
    fake.manifest = json.dumps(manifest).encode()
    with pytest.raises(RuntimeError, match="does not list the 51 states"):
        uploader.upload("1", TAG)
    assert fake.puts == []


@pytest.mark.parametrize("tag", ["abc1234-0102", "abc1235-0101", "0000000-0101"])
def test_a_folder_named_for_another_release_is_refused(fake, tag):
    with pytest.raises(RuntimeError, match="does not name the file that was sliced"):
        uploader.upload("1", tag)
    assert fake.puts == []


def test_a_release_tag_can_name_the_source():
    uploader.check_tag_names_source("766b7c7-1017", {
        "revision": "populace-us-2024-buildo-acs-local-766b7c7-20261017T030317Z",
        "file_path": "populace_us_2024_acs_local.h5",
    })


def test_the_path_decides_when_it_names_a_build():
    with pytest.raises(RuntimeError, match="does not name the file"):
        uploader.check_tag_names_source("15dab735d-1219", {
            "revision": "populace-us-2024-buildo-acs-local-15dab735d-20261219T042828Z",
            "file_path": "releases/us/populace-us-2024-buildo-acs-local-15dab735d-"
                         "20261218T153440Z/microcosm_us_2024_acs_local.h5",
        })


def test_a_complete_folder_is_never_added_to(fake):
    uploader.upload("1", TAG)
    del fake.volume[f"/{TAG}/AK.h5"]
    fake.puts.clear()
    with pytest.raises(RuntimeError, match="marked complete but lacks"):
        uploader.upload("1", TAG)
    # Nor does another run's manifest get anything into it.
    fake.manifest += b" "
    with pytest.raises(RuntimeError, match="manifest.json on the Volume has sha256"):
        uploader.upload("2", TAG)
    assert fake.puts == []


@pytest.mark.parametrize("tag", ["766b7c7", "592ae5d6", "/", "../x", "15dab735d"])
def test_a_bare_hash_is_refused(tag):
    with pytest.raises(SystemExit):
        uploader.main(["1", tag])
