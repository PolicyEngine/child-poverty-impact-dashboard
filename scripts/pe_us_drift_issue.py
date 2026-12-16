"""Turn the weekly policyengine-us drift check into one GitHub issue.

CI checks CPID against the policyengine-us version it pins, so its checks
stay green while PolicyEngine's model moves on: a repealed credit or a new
inflation adjustment reaches CPID only when someone bumps the pin. The
"policyengine-us drift" workflow runs the same checks against the latest
release every week and passes their JUnit report here:

- the default-anchor audit (tests/calculations/test_default_anchors.py):
  every value CPID shows as current law, against the latest release;
- the parameter-path check (test_reform_path_resolves in
  tests/calculations/test_reform_computes.py): every parameter a reform
  option sets still exists.

This script keeps one open issue, labeled ``LABEL``, up to date with what
differs. It opens the issue, rewrites its body when the findings change,
and closes it once the latest release matches.

Usage: python scripts/pe_us_drift_issue.py <junit.xml> [--dry-run]
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from importlib.metadata import PackageNotFoundError, version
from typing import Callable, Sequence

LABEL = "policyengine-us drift"
LABEL_COLOR = "FBCA04"
LABEL_DESCRIPTION = "CPID differs from the latest policyengine-us release"

# Report lines from the test's assertion message, as pytest prints them in
# the traceback ("E" + indent). The JUnit ``message`` attribute holds a
# truncated repr of the same list, so only the traceback text is read.
STALE_LINE = re.compile(
    r"^(?:E\s+)?\s*(?P<state>[A-Z]{2}):(?P<key>\S+) \((?P<label>.*)\): UI default → "
    r"(?P<shown>\S+) but (?P<year>\d{4}) law = (?P<law>\S+)\s+\[(?P<path>.+)\]\s*$"
)
MISSING_LINE = re.compile(r"^(?:E\s+)?\s*(?P<state>[A-Z]{2}):(?P<key>\S+) → (?P<path>\S+)\s*$")


@dataclass(frozen=True)
class StaleDefault:
    state: str
    setting: str
    label: str
    year: int
    shown: str
    law: str
    path: str


@dataclass(frozen=True)
class Findings:
    stale: tuple[StaleDefault, ...]
    missing_anchor_paths: tuple[str, ...]
    missing_reform_paths: tuple[str, ...]
    # Failures this script can't read as either kind: an import error
    # under the new release, a test that stopped collecting, and so on.
    other: tuple[str, ...]

    @property
    def clean(self) -> bool:
        return not (self.stale or self.missing_anchor_paths or self.missing_reform_paths or self.other)


def read_findings(junit_xml: str) -> Findings:
    """Sort a pytest JUnit report's failures and errors into findings."""
    root = ET.fromstring(junit_xml)
    stale: list[StaleDefault] = []
    missing_anchor: list[str] = []
    missing_reform: list[str] = []
    other: list[str] = []
    for case in root.iter("testcase"):
        for problem in list(case.findall("failure")) + list(case.findall("error")):
            text = problem.text or problem.get("message") or ""
            name = case.get("name", "")
            if name.startswith("test_defaults_match_current_law"):
                found = False
                for line in text.splitlines():
                    m = STALE_LINE.match(line)
                    if m:
                        stale.append(
                            StaleDefault(
                                state=m["state"],
                                setting=m["key"],
                                label=m["label"],
                                year=int(m["year"]),
                                shown=m["shown"],
                                law=m["law"],
                                path=m["path"],
                            )
                        )
                        found = True
                        continue
                    m = MISSING_LINE.match(line)
                    if m:
                        missing_anchor.append(f"{m['state']}:{m['key']} → {m['path']}")
                        found = True
                if not found:
                    other.append(f"{name}: {_first_line(text)}")
            elif name.startswith("test_reform_path_resolves"):
                m = re.search(r"absent from the pinned policyengine-us: (\[[^\]]*\])", text)
                if m:
                    case_id = name[name.find("[") + 1 : -1] if "[" in name else name
                    missing_reform.append(f"{case_id}: {m.group(1)}")
                else:
                    other.append(f"{name}: {_first_line(text)}")
            else:
                other.append(f"{name or case.get('classname', '?')}: {_first_line(text)}")
    return Findings(
        stale=tuple(sorted(set(stale), key=lambda s: (s.state, s.setting, s.year, s.path))),
        missing_anchor_paths=tuple(sorted(set(missing_anchor))),
        missing_reform_paths=tuple(sorted(set(missing_reform))),
        other=tuple(other),
    )


def _first_line(text: str) -> str:
    for line in text.splitlines():
        if line.strip():
            return line.strip()[:300]
    return "(no message)"


def issue_title(pe_us_version: str, findings: Findings) -> str:
    parts = []
    if findings.stale:
        n = len({(s.state, s.setting) for s in findings.stale})
        parts.append(f"{n} default{'s' if n != 1 else ''} differ from current law")
    missing = len(findings.missing_anchor_paths) + len(findings.missing_reform_paths)
    if missing:
        parts.append(f"{missing} parameter path{'s' if missing != 1 else ''} missing")
    if findings.other:
        parts.append("checks fail to run")
    return f"policyengine-us {pe_us_version}: " + ", ".join(parts)


def issue_body(pe_us_version: str, findings: Findings, run_url: str | None) -> str:
    lines = [
        f"The weekly drift check ran CPID's current-law checks against policyengine-us "
        f"**{pe_us_version}**, the latest release. CI runs the same checks against the "
        "version CPID pins, so it doesn't see these.",
        "",
        "Each row is a value CPID shows, and simulates, as current law that the latest "
        "release no longer has. To take the changes: check them against the law, bump "
        "the policyengine-us pin, regenerate `frontend/data/current-law-defaults.json` "
        "(`cd frontend && npm run anchors`, then `python scripts/generate_current_law_defaults.py`), "
        "and run the reform cost sweep and scorecard on the new backend.",
        "",
    ]
    if findings.stale:
        lines += [
            "## Defaults that differ from current law",
            "",
            "| State | Setting | Year | CPID shows | Latest release | Parameter |",
            "|---|---|---|---|---|---|",
        ]
        for s in findings.stale:
            lines.append(
                f"| {s.state} | {s.label} (`{s.setting}`) | {s.year} | {s.shown} | {s.law} | `{s.path}` |"
            )
        lines.append("")
    if findings.missing_anchor_paths or findings.missing_reform_paths:
        lines += [
            "## Parameters the latest release doesn't have",
            "",
            "A reform option or default reads these paths. Bumping the pin as is would break them.",
            "",
        ]
        lines += [f"- `{p}`" for p in findings.missing_anchor_paths]
        lines += [f"- {p}" for p in findings.missing_reform_paths]
        lines.append("")
    if findings.other:
        lines += ["## Checks that failed to run", ""]
        lines += [f"- {o}" for o in findings.other]
        lines.append("")
    if run_url:
        lines.append(f"Workflow run: {run_url}")
    return "\n".join(lines).rstrip() + "\n"


Runner = Callable[[Sequence[str]], str]


def _gh(args: Sequence[str]) -> str:
    return subprocess.run(["gh", *args], check=True, capture_output=True, text=True).stdout


def sync_issue(pe_us_version: str, findings: Findings, run_url: str | None, gh: Runner = _gh) -> str:
    """Open, update or close the drift issue. Returns what it did."""
    found = json.loads(
        gh(["issue", "list", "--label", LABEL, "--state", "open", "--json", "number,title,body", "--limit", "1"])
        or "[]"
    )
    existing = found[0] if found else None
    if findings.clean:
        if existing is None:
            return "clean; no open issue"
        gh(
            [
                "issue",
                "close",
                str(existing["number"]),
                "--comment",
                f"policyengine-us {pe_us_version} matches every value CPID shows as current law, "
                "and every parameter path CPID uses exists.",
            ]
        )
        return f"closed #{existing['number']}"

    title = issue_title(pe_us_version, findings)
    body = issue_body(pe_us_version, findings, run_url)
    with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False) as f:
        f.write(body)
        body_file = f.name
    if existing is None:
        gh(["label", "create", LABEL, "--color", LABEL_COLOR, "--description", LABEL_DESCRIPTION, "--force"])
        gh(["issue", "create", "--title", title, "--body-file", body_file, "--label", LABEL])
        return "opened"
    # The run URL changes every week; only rewrite when the findings did.
    if existing.get("title") == title and _strip_run(existing.get("body", "")) == _strip_run(body):
        return f"#{existing['number']} unchanged"
    gh(["issue", "edit", str(existing["number"]), "--title", title, "--body-file", body_file])
    return f"updated #{existing['number']}"


def _strip_run(body: str) -> str:
    return "\n".join(line for line in body.strip().splitlines() if not line.startswith("Workflow run: "))


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("junit", help="pytest --junitxml report from the drift checks")
    parser.add_argument("--dry-run", action="store_true", help="print the issue instead of syncing it")
    args = parser.parse_args(argv)

    try:
        pe_us_version = version("policyengine-us")
    except PackageNotFoundError:
        pe_us_version = "(not installed)"
    try:
        with open(args.junit, encoding="utf-8") as f:
            findings = read_findings(f.read())
    except (OSError, ET.ParseError) as exc:
        findings = Findings((), (), (), (f"no readable JUnit report at {args.junit}: {exc}",))

    run_url = None
    if os.environ.get("GITHUB_RUN_ID"):
        run_url = (
            f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/"
            f"{os.environ.get('GITHUB_REPOSITORY', '')}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
        )

    if args.dry_run:
        print(issue_title(pe_us_version, findings) if not findings.clean else "clean")
        if not findings.clean:
            print(issue_body(pe_us_version, findings, run_url))
        return 0
    print(sync_issue(pe_us_version, findings, run_url))
    return 0


if __name__ == "__main__":
    sys.exit(main())
