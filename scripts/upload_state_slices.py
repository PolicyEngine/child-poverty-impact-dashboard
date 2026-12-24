"""Copy the state slices from a slice-microcosm.yml run to the Modal Volume.

    python scripts/upload_state_slices.py RUN_ID SLICE_TAG

For each state: download its artifact, check it against the run's manifest,
upload it to /SLICE_TAG/<ST>.h5 on the cpid-populace-slices Volume, read it
back and check it again, then delete the local copy. Only one state is on
disk at a time, and nothing runs on Modal.

SLICE_TAG names a new folder for each release, never one that a deployed
backend reads. An existing file is never overwritten. It is checked against
the manifest, so an interrupted run can be repeated. manifest.json goes up
last, so a folder that has one is complete.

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
N_STATES = 51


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
    folders = json.loads(run("modal", "volume", "ls", VOLUME, "/", "--json"))
    if tag not in {entry["Filename"].strip("/") for entry in folders}:
        return set()
    entries = json.loads(run("modal", "volume", "ls", VOLUME, f"/{tag}", "--json"))
    return {Path(entry["Filename"]).name for entry in entries}


def check_on_volume(tag: str, file: str, want: str, folder: Path) -> None:
    copy = folder / f"from-volume-{file}"
    run("modal", "volume", "get", VOLUME, f"/{tag}/{file}", str(copy))
    got = sha256(copy)
    copy.unlink()
    if got != want:
        raise RuntimeError(f"/{tag}/{file} on the Volume has sha256 {got}, not {want}")


def upload(run_id: str, tag: str) -> None:
    with tempfile.TemporaryDirectory(prefix="state-slices-") as tmp:
        folder = Path(tmp)
        download_artifact(run_id, "slice-manifest", folder)
        manifest_path = folder / "manifest.json"
        slices = json.loads(manifest_path.read_text())["slices"]
        if len(slices) != N_STATES:
            raise RuntimeError(f"the manifest lists {len(slices)} states, not {N_STATES}")
        present = files_on_volume(tag)
        for state, entry in sorted(slices.items()):
            file = f"{state}.h5"
            if file not in present:
                download_artifact(run_id, f"slice-{state}", folder)
                local = folder / file
                if sha256(local) != entry["sha256"]:
                    raise RuntimeError(f"{file} does not match the run's manifest")
                run("modal", "volume", "put", VOLUME, str(local), f"/{tag}/{file}")
                local.unlink()
            check_on_volume(tag, file, entry["sha256"], folder)
            print(f"{state}: {'already there, ' if file in present else ''}ok", flush=True)
        if "manifest.json" in present:
            check_on_volume(tag, "manifest.json", sha256(manifest_path), folder)
        else:
            run("modal", "volume", "put", VOLUME, str(manifest_path), f"/{tag}/manifest.json")
    print(f"/{tag} on {VOLUME} holds all {N_STATES} slices from run {run_id}")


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
