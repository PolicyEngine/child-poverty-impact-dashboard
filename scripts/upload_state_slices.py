"""Copy the state slices from a slice-microcosm.yml run to the Modal Volume.

    python scripts/upload_state_slices.py RUN_ID SLICE_TAG

For each state: download its artifact, check it against the run's manifest,
upload it to /SLICE_TAG/<ST>.h5 on the cpid-populace-slices Volume, read it
back and check it again, then delete the local copy. Only one state is on
disk at a time, and nothing runs on Modal.

SLICE_TAG names a new folder for each release, never one that a deployed
backend reads. An existing file is never overwritten. It is checked against
the manifest, so an interrupted run can be repeated. manifest.json goes up
last, so a folder that has one is complete. Such a folder is only checked:
nothing is added to it.

Needs the gh and modal command-line tools, signed in.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = "PolicyEngine/child-poverty-impact-dashboard"
VOLUME = "cpid-populace-slices"
STATES = (
    "AK AL AR AZ CA CO CT DC DE FL GA HI IA ID IL IN KS KY LA MA MD ME MI MN MO MS MT "
    "NC ND NE NH NJ NM NV NY OH OK OR PA RI SC SD TN TX UT VA VT WA WI WV WY"
).split()


def run(*args: str) -> str:
    done = subprocess.run(args, capture_output=True, text=True)
    if done.returncode:
        raise RuntimeError(f"{' '.join(args)} failed: {done.stderr or done.stdout}")
    return done.stdout


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(8 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def download_artifact(run_id: str, name: str, folder: Path) -> None:
    run("gh", "run", "download", run_id, "--repo", REPO, "-n", name, "-D", str(folder))


def files_on_volume(tag: str) -> set[str]:
    top = json.loads(run("modal", "volume", "ls", VOLUME, "/", "--json"))
    kind = {entry["Filename"].strip("/"): entry["Type"] for entry in top}.get(tag)
    if kind is None:
        return set()
    if kind != "dir":
        raise RuntimeError(f"/{tag} on the Volume is a {kind}, not a folder")
    entries = json.loads(run("modal", "volume", "ls", VOLUME, f"/{tag}", "--json"))
    odd = [entry["Filename"] for entry in entries if entry["Type"] != "file"]
    if odd:
        raise RuntimeError(f"/{tag} on the Volume holds something other than files: {odd}")
    return {Path(entry["Filename"]).name for entry in entries}


def check_on_volume(tag: str, file: str, want: str, folder: Path) -> None:
    copy = folder / f"from-volume-{file}"
    run("modal", "volume", "get", VOLUME, f"/{tag}/{file}", str(copy))
    got = sha256(copy)
    copy.unlink()
    if got != want:
        raise RuntimeError(f"/{tag}/{file} on the Volume has sha256 {got}, not {want}")


def check_tag_names_source(tag: str, source: dict) -> None:
    """15dab735d-1219 must hold the build ...-15dab735d-20261219T..., so a
    mistyped run id can't fill it with another release's slices."""
    build, day = tag.split("-")
    name = f"{source['revision']}/{source['file_path']}"
    print(f"/{tag} is to hold slices of {name}", flush=True)
    # The path decides when it names a build; the revision is often a bare commit.
    names_build = re.search(r"-[0-9a-f]{7,}-\d{8}T", source["file_path"])
    where = source["file_path"] if names_build else source["revision"]
    if not re.search(rf"-{build}-\d{{4}}{day}T", where):
        raise RuntimeError(f"/{tag} does not name the file that was sliced: {name}")


def upload(run_id: str, tag: str) -> None:
    with tempfile.TemporaryDirectory(prefix="state-slices-") as tmp:
        folder = Path(tmp)
        download_artifact(run_id, "slice-manifest", folder)
        manifest_path = folder / "manifest.json"
        manifest = json.loads(manifest_path.read_text())
        check_tag_names_source(tag, manifest["source_file"])
        slices = manifest["slices"]
        if sorted(slices) != STATES:
            odd = sorted(set(slices) ^ set(STATES))
            raise RuntimeError(f"the manifest does not list the 51 states: {odd}")
        present = files_on_volume(tag)
        complete = "manifest.json" in present
        if complete:
            check_on_volume(tag, "manifest.json", sha256(manifest_path), folder)
            missing = [s for s in STATES if f"{s}.h5" not in present]
            if missing:
                raise RuntimeError(f"/{tag} is marked complete but lacks {missing}")
        # Every slice already there first, so a folder another run began is
        # refused before anything is added to it.
        there = [s for s in STATES if f"{s}.h5" in present]
        for state in there:
            check_on_volume(tag, f"{state}.h5", slices[state]["sha256"], folder)
            print(f"{state}: already there, ok", flush=True)
        for state in (s for s in STATES if s not in there):
            want, file = slices[state]["sha256"], f"{state}.h5"
            download_artifact(run_id, f"slice-{state}", folder)
            local = folder / file
            if sha256(local) != want:
                raise RuntimeError(f"{file} does not match the run's manifest")
            run("modal", "volume", "put", VOLUME, str(local), f"/{tag}/{file}")
            local.unlink()
            check_on_volume(tag, file, want, folder)
            print(f"{state}: ok", flush=True)
        if not complete:
            run("modal", "volume", "put", VOLUME, str(manifest_path), f"/{tag}/manifest.json")
            check_on_volume(tag, "manifest.json", sha256(manifest_path), folder)
    print(f"/{tag} on {VOLUME} holds all {len(STATES)} slices from run {run_id}")


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("run_id", help="the slice-microcosm.yml run")
    p.add_argument("slice_tag", help="new folder on the Volume, such as 15dab735d-1219")
    args = p.parse_args(argv)
    if not re.fullmatch(r"[0-9a-f]{7,}-\d{4}", args.slice_tag):
        p.error("SLICE_TAG should be the build hash and its date, such as 15dab735d-1219")
    upload(args.run_id, args.slice_tag)
    return 0


if __name__ == "__main__":
    sys.exit(main())
