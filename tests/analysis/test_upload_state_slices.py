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

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "upload_state_slices.py"
spec = importlib.util.spec_from_file_location("upload_state_slices", SCRIPT)
uploader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(uploader)

STATES = [f"S{i:02d}" for i in range(51)]
TAG = "abc1234-0101"


class Fake:
    def __init__(self):
        self.slices = {f"{s}.h5": s.encode() * 10 for s in STATES}
        self.volume = {"/766b7c7/S00.h5": b"live"}
        self.puts = []
        self.most_local_slices = 0
        self.corrupt_upload = None
        self.manifest = json.dumps({"slices": {
            s: {"sha256": hashlib.sha256(self.slices[f"{s}.h5"]).hexdigest()} for s in STATES
        }}).encode()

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
            names = {k[len(prefix):].split("/")[0] for k in self.volume if k.startswith(prefix)}
            return json.dumps([{"Filename": (prefix + n).strip("/")} for n in names])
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
    assert fake.volume["/766b7c7/S00.h5"] == b"live"
    assert fake.most_local_slices == 1


def test_a_repeat_uploads_only_what_is_missing(fake):
    fake.volume[f"/{TAG}/S03.h5"] = fake.slices["S03.h5"]
    uploader.upload("1", TAG)
    assert f"/{TAG}/S03.h5" not in fake.puts
    fake.puts.clear()
    uploader.upload("1", TAG)
    assert fake.puts == []


def test_a_different_file_already_there_stops_the_run(fake):
    fake.volume[f"/{TAG}/S00.h5"] = b"something else"
    with pytest.raises(RuntimeError, match="on the Volume has sha256"):
        uploader.upload("1", TAG)
    assert fake.volume[f"/{TAG}/S00.h5"] == b"something else"


def test_a_bad_download_is_never_uploaded(fake):
    fake.slices["S00.h5"] = b"truncated"
    with pytest.raises(RuntimeError, match="does not match the run's manifest"):
        uploader.upload("1", TAG)
    assert fake.puts == []


def test_a_bad_upload_stops_before_the_manifest(fake):
    fake.corrupt_upload = "S50.h5"
    with pytest.raises(RuntimeError, match="on the Volume has sha256"):
        uploader.upload("1", TAG)
    assert f"/{TAG}/manifest.json" not in fake.volume


@pytest.mark.parametrize("tag", ["766b7c7", "592ae5d6", "/", "../x", "15dab735d"])
def test_a_bare_hash_is_refused(tag):
    with pytest.raises(SystemExit):
        uploader.main(["1", tag])
