"""Test-only (branches us-read-*, never merged): write
.github/workflows/us-read-dec-audit.yml. Standard library only.

    python3 .github/us-read-audit/gen_workflow.py

The workflow has 51 upload steps per slicing job and a 51-row matrix, so it
is generated rather than written by hand. Slicing passes are planned here
from each state's household count in the national file (the coverage counts
the feasibility test's slicer reported, runs 51476546849 and 51479445917),
at 2.6 persons per household, which is above every state's ratio seen so far
(California 2.50, Wyoming 2.43, national 2.30 in December), so a planned pass
of at most 1,000,000 persons should hold fewer in fact. The real persons and
peak memory of each pass are recorded by the run.
"""

from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / ".github" / "workflows" / "us-read-dec-audit.yml"

# Household counts by state in each national file (slicer coverage report).
DEC_HH = {"AL": 32311, "AK": 6780, "AZ": 39684, "AR": 21041, "CA": 191959, "CO": 33454, "CT": 21264, "DE": 8281, "DC": 9754, "FL": 115220, "GA": 56827, "HI": 11400, "ID": 14453, "IL": 66883, "IN": 37229, "IA": 20129, "KS": 18512, "KY": 25516, "LA": 29218, "ME": 10071, "MD": 31575, "MA": 42426, "MI": 54275, "MN": 31548, "MS": 20192, "MO": 35042, "MT": 10804, "NE": 13579, "NV": 18547, "NH": 10619, "NJ": 46059, "NM": 16479, "NY": 109631, "NC": 62345, "ND": 8729, "OH": 64523, "OK": 23006, "OR": 25962, "PA": 72103, "RI": 8104, "SC": 32659, "SD": 8094, "TN": 39983, "TX": 146092, "UT": 18803, "VT": 7581, "VA": 46764, "WA": 43479, "WV": 15381, "WI": 34030, "WY": 7210}  # noqa: E501
OCT_HH = {"AL": 26511, "AK": 3899, "AZ": 35022, "AR": 15887, "CA": 162907, "CO": 30033, "CT": 18356, "DE": 5587, "DC": 4221, "FL": 99746, "GA": 50222, "HI": 6787, "ID": 9670, "IL": 59543, "IN": 33205, "IA": 17103, "KS": 15107, "KY": 22675, "LA": 22440, "ME": 8205, "MD": 28394, "MA": 36491, "MI": 48666, "MN": 28293, "MS": 14888, "MO": 31207, "MT": 6039, "NE": 10177, "NV": 14334, "NH": 7603, "NJ": 40989, "NM": 10436, "NY": 98348, "NC": 55284, "ND": 4718, "OH": 57871, "OK": 18618, "OR": 21722, "PA": 64981, "RI": 5812, "SC": 27573, "SD": 5270, "TN": 34709, "TX": 125775, "UT": 14524, "VT": 3888, "VA": 41704, "WA": 37934, "WV": 9612, "WI": 30565, "WY": 3357}  # noqa: E501
PERSONS_PER_HH = 2.6
MAX_PASS_PERSONS = 1_000_000

# Per-state jobs. Swap: the concentration step holds up to three simulations
# at once (the slice's own, then the reweighted baseline and reform), which
# the feasibility test never measured, so every job gets a swapfile and the
# six largest get large ones on a freed disk.
BIG_SWAP = {"CA": 80, "TX": 64, "FL": 48, "NY": 48, "PA": 40, "IL": 40}
OTHER_SWAP = 24
CORE_CHECK = {"WY", "IN", "NJ", "MT", "WA", "WV", "NM", "NH"}
PLAIN_CHECK = {"WY", "IN"}

OCT_TAG = "766b7c7-gh"
DEC_TAG = "15dab735d-gh"
LABEL = "gh_dec21473"

PINS = {
    # The live backend (scripts/modal_cpid_endpoint.py image), each at the
    # version the feasibility test resolved (and the Indiana anchor matched).
    "2147": (
        "policyengine-us==2.147.3 policyengine-core==3.49.19 spm-calculator==1.1.0 "
        "numpy==2.4.6 pandas==3.1.2 tables==3.11.1 microdf-python==1.5.12 "
        "huggingface_hub==2.8.0 fastapi==0.168.4 pydantic==2.14.4 certifi==2026.11.20"
    ),
    # The December release's engine: policyengine-us 2.180.7 needs
    # policyengine-core>=3.40.0 and spm-calculator>=1.1.0,<1.2 (wheel
    # metadata); the release was built with core 3.43.0 (release_manifest.json).
    "2180": (
        "policyengine-us==2.180.7 policyengine-core==3.43.0 spm-calculator==1.1.0 "
        "numpy==2.4.6 pandas==3.1.2 tables==3.11.1 microdf-python==1.5.12"
    ),
    # Core check: the same with the live backend's core.
    "2180c": (
        "policyengine-us==2.180.7 policyengine-core==3.49.19 spm-calculator==1.1.0 "
        "numpy==2.4.6 pandas==3.1.2 tables==3.11.1 microdf-python==1.5.12"
    ),
    # scripts/build_populace_state_slices.py image (policyengine-us 2.2.1 and
    # unpinned friends), at the versions the feasibility test resolved.
    "221": (
        "policyengine-us==2.2.1 policyengine-core==3.49.49 spm-calculator==1.0.0.post1 "
        "numpy==2.4.6 pandas==3.1.2 tables==3.11.1 microdf-python==1.5.12 "
        "huggingface_hub==2.8.0 certifi==2026.11.20 hf-xet==1.8.2"
    ),
}

ORDER = [
    "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL",
    "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME",
    "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH",
    "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
    "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]


def plan(hh: dict) -> list:
    """First-fit decreasing bins of states, at most MAX_PASS_PERSONS planned
    persons each."""
    bins: list = []
    for st in sorted(hh, key=lambda s: -hh[s]):
        est = hh[st] * PERSONS_PER_HH
        for b in bins:
            if b["est"] + est <= MAX_PASS_PERSONS:
                b["states"].append(st)
                b["est"] += est
                break
        else:
            bins.append({"states": [st], "est": est})
    return bins


def slicing_job(kind: str, path_var: str, sha_var: str, hh: dict, manifest: bool) -> str:
    bins = plan(hh)
    specs = " ".join(f'"{i + 1}:{",".join(b["states"])}"' for i, b in enumerate(bins))
    planned = "; ".join(f"pass {i + 1}: {len(b['states'])} states, ~{b['est']:,.0f} persons" for i, b in enumerate(bins))
    manifest_arg = " measure/acs_local_766b7c7_slices.json" if manifest else ""
    fetch = (
        '          curl -L --fail -s -o measure/acs_local_766b7c7_slices.json "$MANIFEST_URL"\n' if manifest else ""
    )
    lines = [
        f"  {kind}-slice:",
        "    runs-on: ubuntu-24.04",
        "    timeout-minutes: 170",
        "    steps:",
        "      - uses: actions/checkout@v4",
        "      - uses: actions/setup-python@v5",
        "        with:",
        '          python-version: "3.11"',
        "      - name: Machine",
        "        run: |",
        "          mkdir -p measure",
        "          { date -u; nproc; free -g; swapon --show; df -h / /mnt; echo \"systemd-oomd: $(systemctl is-active systemd-oomd 2>&1)\"; } | tee measure/machine.txt",
        "          command -v /usr/bin/time || (sudo apt-get update -q && sudo apt-get install -y -q time)",
        "      - name: Install slicer pins",
        "        run: |",
        "          pip install -q $PINS_221",
        "          pip freeze > measure/pip-freeze-slicer.txt",
        '          grep -i -E "^(pandas|tables|numpy|policyengine-us|h5py)==" measure/pip-freeze-slicer.txt',
        f"      - name: Download the {kind} national file to /mnt",
        "        run: |",
        "          sudo mkdir -p /mnt/data /mnt/slices && sudo chown \"$USER\" /mnt/data /mnt/slices",
        f"          bash .github/us-read-audit/run_measured.sh {kind}-download \\",
        "            curl -L --fail --silent --show-error --retry 5 --retry-delay 15 \\",
        f'            -o /mnt/data/national.h5 "$HF_BASE/${path_var}"',
        "          ls -l /mnt/data/national.h5",
        f"          bash .github/us-read-audit/run_measured.sh {kind}-sha256 sha256sum /mnt/data/national.h5",
        f'          echo "${sha_var}  /mnt/data/national.h5" | sha256sum -c -',
        "          df -h /mnt",
        f"      - name: Cut all 51 states in {len(bins)} passes",
        f"        # Planned: {planned}.",
        "        run: |",
        "          fail=0",
        f"          for spec in {specs}; do",
        '            k="${spec%%:*}"; states="${spec#*:}"',
        f'            bash .github/us-read-audit/run_measured.sh "{kind}-pass-$k" \\',
        "              python scripts/slice_states_streaming.py /mnt/data/national.h5 \\",
        f'              --states "$states" --out /mnt/slices --report "measure/{kind}-pass-$k.json" || fail=1',
        "          done",
        "          ls -l /mnt/slices | tee measure/slices-ls.txt",
        fetch.rstrip("\n") if fetch else None,
        f"          python .github/us-read-audit/passes_report.py measure {kind}{manifest_arg} | tee -a measure/summary.txt || fail=1",
        '          exit "$fail"',
        "      - name: Summary",
        "        if: always()",
        '        run: cat measure/summary.txt | tee -a "$GITHUB_STEP_SUMMARY"',
    ]
    lines = [x for x in lines if x is not None]
    for st in ORDER:
        lines += [
            "      - uses: actions/upload-artifact@v4",
            "        if: always()",
            "        with:",
            f"          name: {kind}-slice-{st}",
            f"          path: /mnt/slices/{st}.h5",
            "          retention-days: 3",
            "          compression-level: 1",
            "          if-no-files-found: warn",
        ]
    lines += [
        "      - uses: actions/upload-artifact@v4",
        "        if: always()",
        "        with:",
        f"          name: {kind}-slice-measure",
        "          path: measure/",
        "          retention-days: 3",
    ]
    return "\n".join(lines)


def matrix() -> str:
    rows = []
    for st in sorted(DEC_HH, key=lambda s: -DEC_HH[s]):
        big = st in BIG_SWAP
        timeout = 355 if big else (240 if DEC_HH[st] >= 40000 else 180)
        rows.append(
            f"          - {{state: {st}, swap_gb: {BIG_SWAP.get(st, OTHER_SWAP)}, free_disk: {str(big).lower()}, "
            f"timeout: {timeout}, core_check: {str(st in CORE_CHECK).lower()}, plain_check: {str(st in PLAIN_CHECK).lower()}}}"
        )
    return "\n".join(rows)


def measured(label: str, python: str, args: str) -> list:
    return [
        "        run: |",
        f"          bash .github/us-read-audit/run_measured.sh {label} \\",
        f"            {python} .github/us-read-audit/audit_state.py {args}",
    ]


def state_job() -> str:
    oct_slice = f"/slices/{OCT_TAG}/$ST.h5"
    dec_slice = f"/slices/{DEC_TAG}/$ST.h5"
    steps = [
        ("a_oct_2147", "A: October 2026 under 2.147.3 (endpoint code)", None,
         measured("a-oct-2147", "/mnt/venvs/2147/bin/python", f"endpoint {oct_slice} $ST 2026 results/a_oct_2147.json")),
        ("a_dec_2147", "A and B: December 2026 under 2.147.3 (endpoint code)", None,
         measured("a-dec-2147", "/mnt/venvs/2147/bin/python", f"endpoint {dec_slice} $ST 2026 results/a_dec_2147.json")),
        ("b_dec_2180", "B: December 2026 under 2.180.7 (endpoint code, plain if it fails)", None,
         measured("b-dec-2180", "/mnt/venvs/2180/bin/python", f"endpoint {dec_slice} $ST 2026 results/b_dec_2180.json --fallback-plain")),
        ("b_dec_2180_core34919", "B core check: 2.180.7 with policyengine-core 3.49.19", "matrix.core_check",
         measured("b-dec-2180c", "/mnt/venvs/2180c/bin/python", f"endpoint {dec_slice} $ST 2026 results/b_dec_2180_core34919.json --fallback-plain")),
        ("plain_dec_2147", "B method check: plain Microsimulation, December, 2.147.3", "matrix.plain_check",
         measured("plain-dec-2147", "/mnt/venvs/2147/bin/python", f"plain {dec_slice} $ST 2026 results/plain_dec_2147.json")),
        ("e_verify", "E: verify_slice, December, the slice builder's pins", None,
         measured("e-verify", "/mnt/venvs/221/bin/python", f"verify $ST {DEC_TAG} results/e_verify.json")),
        ("c_sweep_2024", "C: adoption sweep audit_state, December 2024, 2.147.3", None,
         measured("c-sweep-2024", "/mnt/venvs/2147/bin/python", f"sweep $ST 2024 {DEC_TAG} results/c_sweep_2024.json")),
        ("d_sweep_2026", "D reference: adoption sweep audit_state, December 2026, 2.147.3", None,
         measured("d-sweep-2026", "/mnt/venvs/2147/bin/python", f"sweep $ST 2026 {DEC_TAG} results/d_sweep_2026.json")),
        ("d_concentration", "D: concentration_state, December, 2.147.3", None,
         measured("d-concentration", "/mnt/venvs/2147/bin/python", f"concentration $ST {DEC_TAG} results/d_concentration.json")),
    ]
    lines = [
        "  state-audit:",
        "    needs: [october-slice, december-slice]",
        "    if: ${{ !cancelled() }}",
        "    runs-on: ubuntu-24.04",
        "    timeout-minutes: ${{ matrix.timeout }}",
        "    strategy:",
        "      fail-fast: false",
        "      max-parallel: 10",
        "      matrix:",
        "        include:",
        matrix(),
        "    env:",
        "      ST: ${{ matrix.state }}",
        '      SWAP_RETRY_GB: "16"',
        "    steps:",
        "      - uses: actions/checkout@v4",
        "      - uses: actions/setup-python@v5",
        "        with:",
        '          python-version: "3.11"',
        "      - name: Machine",
        "        run: |",
        "          mkdir -p measure results out",
        "          sudo mkdir -p /mnt/venvs && sudo chown \"$USER\" /mnt/venvs",
        "          { date -u; nproc; free -g; swapon --show; df -h / /mnt; echo \"systemd-oomd: $(systemctl is-active systemd-oomd 2>&1)\"; } | tee measure/machine.txt",
        "          command -v /usr/bin/time || (sudo apt-get update -q && sudo apt-get install -y -q time)",
        "      - name: Free disk for a large swapfile",
        "        if: matrix.free_disk",
        "        run: |",
        "          sudo rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /usr/local/.ghcup /opt/hostedtoolcache/CodeQL /usr/local/share/boost /usr/share/swift",
        "          df -h / | tee -a measure/machine.txt",
        "      - name: Add swap",
        "        run: |",
        "          # The planned size, or the free disk less 25 GB for environments and slices, if smaller.",
        "          avail=$(df --output=avail -BG /mnt | tail -1 | tr -dc 0-9)",
        "          size=$(( ${{ matrix.swap_gb }} < avail - 25 ? ${{ matrix.swap_gb }} : avail - 25 ))",
        '          echo "swapfile ${size} GB (planned ${{ matrix.swap_gb }}, free ${avail} GB)" | tee -a measure/machine.txt',
        "          sudo fallocate -l ${size}G /mnt/swapfile-audit",
        "          sudo chmod 600 /mnt/swapfile-audit",
        "          sudo mkswap /mnt/swapfile-audit",
        "          sudo swapon /mnt/swapfile-audit",
        "          { swapon --show; free -g; df -h /mnt; } | tee -a measure/machine.txt",
    ]
    for env, cond in (("2147", None), ("2180", None), ("2180c", "matrix.core_check"), ("221", None)):
        lines += [f"      - name: Environment {env}"]
        if cond:
            lines += [f"        if: {cond}"]
        lines += [
            "        run: |",
            f"          python -m venv /mnt/venvs/{env}",
            f"          /mnt/venvs/{env}/bin/pip install -q $PINS_{env}",
            f"          /mnt/venvs/{env}/bin/pip freeze > measure/pip-freeze-{env}.txt",
            f'          grep -i -E "^(policyengine-us|policyengine-core|spm-calculator|numpy|pandas|tables)==" measure/pip-freeze-{env}.txt',
        ]
    lines += [
        "      - name: Slice folders",
        "        run: sudo mkdir -p /slices && sudo chown \"$USER\" /slices",
        "      - uses: actions/download-artifact@v4",
        "        with:",
        "          name: october-slice-${{ matrix.state }}",
        f"          path: /slices/{OCT_TAG}",
        "      - uses: actions/download-artifact@v4",
        "        with:",
        "          name: december-slice-${{ matrix.state }}",
        f"          path: /slices/{DEC_TAG}",
        "      - uses: actions/download-artifact@v4",
        "        with:",
        "          name: october-slice-measure",
        "          path: slicer/october",
        "      - uses: actions/download-artifact@v4",
        "        with:",
        "          name: december-slice-measure",
        "          path: slicer/december",
        "      - name: Check the slices against the slicer's sha256",
        "        id: slices",
        "        run: |",
        "          python - <<'EOF'",
        "          import hashlib, json, os",
        "          st = os.environ['ST']",
        "          out = {}",
        f"          for kind, tag in (('october', '{OCT_TAG}'), ('december', '{DEC_TAG}')):",
        "              path = f'/slices/{tag}/{st}.h5'",
        "              h = hashlib.sha256()",
        "              with open(path, 'rb') as fh:",
        "                  for block in iter(lambda: fh.read(8 << 20), b''):",
        "                      h.update(block)",
        "              rep = json.load(open(f'slicer/{kind}/{kind}-passes.json'))['states'][st]",
        "              out[kind] = {'path': path, 'sha256': h.hexdigest(), 'bytes': os.path.getsize(path),",
        "                           'slicer_sha256': rep['sha256'], 'sha256_match': h.hexdigest() == rep['sha256'],",
        "                           'households': rep['households'], 'persons': rep['persons'], 'pass': rep['pass']}",
        "          json.dump(out, open('results/slices.json', 'w'), indent=1)",
        "          print(json.dumps(out, indent=1))",
        "          assert all(v['sha256_match'] for v in out.values())",
        "          EOF",
    ]
    step_timeout = {"d_concentration": 240, "c_sweep_2024": 120, "d_sweep_2026": 120}
    for sid, name, cond, run in steps:
        lines += [f"      - name: \"{name}\"", f"        id: {sid}", "        continue-on-error: true"]
        lines += [f"        timeout-minutes: {step_timeout.get(sid, 90)}"]
        if cond:
            lines += [f"        if: {cond}"]
        lines += run
    lines += [
        "      - name: Merge this state's results",
        "        if: always()",
        "        env:",
        "          STEPS_JSON: ${{ toJSON(steps) }}",
        "        run: python .github/us-read-audit/merge_state.py \"$ST\" results measure \"out/$ST.json\"",
        "      - name: Summary",
        "        if: always()",
        '        run: cat measure/summary.txt | tee -a "$GITHUB_STEP_SUMMARY"',
        "      - uses: actions/upload-artifact@v4",
        "        if: always()",
        "        with:",
        "          name: audit-json-${{ matrix.state }}",
        "          path: out/${{ matrix.state }}.json",
        "          retention-days: 3",
        "      - uses: actions/upload-artifact@v4",
        "        if: always()",
        "        with:",
        "          name: audit-measure-${{ matrix.state }}",
        "          path: measure/",
        "          retention-days: 3",
    ]
    return "\n".join(lines)


def aggregate_job() -> str:
    return "\n".join([
        "  aggregate:",
        "    needs: state-audit",
        "    if: ${{ !cancelled() }}",
        "    runs-on: ubuntu-24.04",
        "    timeout-minutes: 30",
        "    steps:",
        "      - uses: actions/checkout@v4",
        "      - uses: actions/setup-python@v5",
        "        with:",
        '          python-version: "3.11"',
        "      - uses: actions/download-artifact@v4",
        "        with:",
        "          pattern: audit-json-*",
        "          path: json",
        "          merge-multiple: true",
        "      - name: Assemble the sweep and concentration outputs",
        "        run: |",
        "          mkdir -p bars",
        f"          python .github/us-read-audit/aggregate.py json analysis/state_audit/output {LABEL} | tee bars/aggregate.log",
        "      - name: Bar 2 (census_age_fit.py --year 2024)",
        "        id: census_age_fit",
        "        continue-on-error: true",
        "        run: |",
        f"          python analysis/state_audit/census_age_fit.py --year 2024 {LABEL}=state_audit_{LABEL}_2024_raw.json 2>&1 | tee bars/census_age_fit.log",
        "          cp analysis/state_audit/output/census_age_fit_2024.csv bars/",
        "      - name: Bar 3 (weight_concentration_summary.py, checked against the 2026 sweep)",
        "        id: weight_concentration",
        "        continue-on-error: true",
        "        run: |",
        f"          python analysis/state_audit/weight_concentration_summary.py {LABEL} --audit-label {LABEL} 2>&1 | tee bars/weight_concentration.log",
        f"          cp analysis/state_audit/output/weight_concentration_{LABEL}_summary.md analysis/state_audit/output/weight_concentration_{LABEL}_by_state.csv bars/",
        "      - name: Keep the assembled inputs",
        "        if: always()",
        "        run: |",
        f"          cp analysis/state_audit/output/state_audit_{LABEL}_2024_raw.json analysis/state_audit/output/state_audit_{LABEL}_2026_raw.json analysis/state_audit/output/weight_concentration_{LABEL}.json bars/ || true",
        '          echo "census_age_fit: ${{ steps.census_age_fit.outcome }}; weight_concentration: ${{ steps.weight_concentration.outcome }}" | tee bars/outcomes.txt',
        "      - uses: actions/upload-artifact@v4",
        "        if: always()",
        "        with:",
        "          name: audit-bars",
        "          path: bars/",
        "          retention-days: 3",
    ])


def main() -> None:
    header = f"""# Test-only: branches us-read-*, never merged
#
# Full audit of the dashboard's switch from the October ACS-local file to the
# December county file, on GitHub's free hosted runners. Public data only; no
# secrets, no Modal (stub/modal.py stands in for the package so the repo's
# Modal scripts import), nothing written anywhere but this run's artifacts
# (kept 3 days). Generated by .github/us-read-audit/gen_workflow.py.
#
# Jobs: two slicing jobs (one national download each, all 51 states in
# passes of at most about 1.0M planned persons), then one job per state
# (max-parallel 10) for questions A-E, then one job that runs the dashboard's
# census_age_fit.py and weight_concentration_summary.py on the results.
name: us-read December audit

on:
  push:
    branches: ["us-read-*"]

permissions:
  contents: read

defaults:
  run:
    shell: bash

env:
  HF_BASE: https://huggingface.co/datasets/policyengine/populace-us/resolve
  # October file (live), at its release tag.
  OCT_PATH: populace-us-2024-buildo-acs-local-766b7c7-20261017T030317Z/populace_us_2024_acs_local.h5
  OCT_SHA256: 3ce781c440a7f933b1d952ff4e9d9f65f4698c64b94d2fad165af0c662838d6c
  # December county file (no tag), at its Hugging Face commit.
  DEC_PATH: 5d986da457223e7546cdee72e6d53ebf2aba4167/releases/microcosm-us-2024-local/populace-us-2024-buildo-acs-local-15dab735d-20261219T042828Z/microcosm_us_2024_acs_local.h5
  DEC_SHA256: 27d7f9ce6ce1d9896cb68ad19b6f8a7462d0b297ef549f33b0a006d81f43f2ec
  # The tracker's sha256 manifest of the live October slices.
  MANIFEST_URL: https://raw.githubusercontent.com/PolicyEngine/state-legislative-tracker/cdaec13574229cf405050e840a73c04d238c024f/scripts/data/acs_local_766b7c7_slices.json
  PINS_2147: >-
    {PINS['2147']}
  PINS_2180: >-
    {PINS['2180']}
  PINS_2180c: >-
    {PINS['2180c']}
  PINS_221: >-
    {PINS['221']}

jobs:
"""
    body = "\n\n".join([
        slicing_job("october", "OCT_PATH", "OCT_SHA256", OCT_HH, manifest=True),
        slicing_job("december", "DEC_PATH", "DEC_SHA256", DEC_HH, manifest=False),
        state_job(),
        aggregate_job(),
    ])
    OUT.write_text(header + body + "\n")
    for kind, hh in (("october", OCT_HH), ("december", DEC_HH)):
        for i, b in enumerate(plan(hh)):
            print(f"{kind} pass {i + 1}: {len(b['states'])} states, ~{b['est']:,.0f} planned persons: {','.join(b['states'])}")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
