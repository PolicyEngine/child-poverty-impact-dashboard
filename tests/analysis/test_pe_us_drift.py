"""The weekly policyengine-us drift check: its report parsing, its one issue,
and the workflow that runs it. Nothing here calls GitHub: ``sync_issue``
gets a fake ``gh``."""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path
from typing import Any

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "pe-us-drift.yml"

_spec = importlib.util.spec_from_file_location("pe_us_drift_issue", REPO_ROOT / "scripts" / "pe_us_drift_issue.py")
drift = importlib.util.module_from_spec(_spec)
assert _spec.loader is not None
sys.modules[_spec.name] = drift  # dataclasses look their module up here
_spec.loader.exec_module(drift)

# Shaped like pytest's JUnit output: the message attribute carries a
# truncated repr (which must be ignored); the traceback text carries the
# report lines with pytest's "E" prefix.
JUNIT = """<?xml version="1.0" encoding="utf-8"?>
<testsuites><testsuite name="pytest">
<testcase classname="tests.calculations.test_default_anchors" name="test_defaults_match_current_law[2026]">
<failure message="AssertionError: &#10;  CO:co_fac.amount (Base): UI default → 3273 but 2026 law = 0  [gov.x...te (Match rate): UI default → 1 but 2026 law = 0.85  [gov.y]">def test_defaults_match_current_law(year):
E       AssertionError:
E         1 anchored path(s) missing from pinned PE-US:
E           TX:tx_ctc.amount → gov.states.tx.gone
E         2 stale default(s) for 2026:
E           CO:co_fac.amount (Base amount per child (under 6)): UI default → 3273 but 2026 law = 0  [gov.states.co.tax.income.credits.family_affordability.amount]
E           NM:nm_ctc.tier1 (Tier 1 amount (lowest AGI)): UI default → 651 but 2026 law = 656  [gov.states.nm.tax.income.credits.ctc.amount[0].amount]
E       assert not (['CO:co_fac.amount ...', ...])</failure>
</testcase>
<testcase classname="tests.calculations.test_reform_computes" name="test_reform_path_resolves[single:tx_ctc]">
<failure message="AssertionError: single:tx_ctc emits parameter path(s) absent from the pinned policyengine-us: ['gov.states.tx.gone']. Fix it.">E   AssertionError: single:tx_ctc emits parameter path(s) absent from the pinned policyengine-us: ['gov.states.tx.gone']. Fix the registry/builder path.</failure>
</testcase>
<testcase classname="tests.calculations.test_reform_computes" name="test_reform_path_resolves[single:ok]"/>
<testcase classname="tests.calculations.test_reform_computes" name="">
<error message="collection failure">ImportError: cannot import name 'system' from 'policyengine_us'</error>
</testcase>
</testsuite></testsuites>
"""

CLEAN_JUNIT = """<?xml version="1.0" encoding="utf-8"?>
<testsuites><testsuite name="pytest">
<testcase classname="tests.calculations.test_default_anchors" name="test_defaults_match_current_law[2026]"/>
</testsuite></testsuites>
"""


def test_reads_stale_defaults_missing_paths_and_other_failures() -> None:
    findings = drift.read_findings(JUNIT)

    assert findings.stale == (
        drift.StaleDefault(
            state="CO",
            setting="co_fac.amount",
            label="Base amount per child (under 6)",
            year=2026,
            shown="3273",
            law="0",
            path="gov.states.co.tax.income.credits.family_affordability.amount",
        ),
        drift.StaleDefault(
            state="NM",
            setting="nm_ctc.tier1",
            label="Tier 1 amount (lowest AGI)",
            year=2026,
            shown="651",
            law="656",
            path="gov.states.nm.tax.income.credits.ctc.amount[0].amount",
        ),
    )
    assert findings.missing_anchor_paths == ("TX:tx_ctc.amount → gov.states.tx.gone",)
    assert findings.missing_reform_paths == ("single:tx_ctc: ['gov.states.tx.gone']",)
    assert findings.other == ("tests.calculations.test_reform_computes: ImportError: cannot import name 'system' from 'policyengine_us'",)
    assert not findings.clean


def test_a_passing_report_is_clean() -> None:
    assert drift.read_findings(CLEAN_JUNIT).clean


def test_the_issue_names_the_release_and_lists_every_finding() -> None:
    findings = drift.read_findings(JUNIT)

    assert drift.issue_title("2.165.5", findings) == (
        "policyengine-us 2.165.5: 2 defaults differ from current law, 2 parameter paths missing, checks fail to run"
    )
    body = drift.issue_body("2.165.5", findings, "https://github.com/o/r/actions/runs/1")
    assert "policyengine-us **2.165.5**" in body
    assert (
        "| CO | Base amount per child (under 6) (`co_fac.amount`) | 2026 | 3273 | 0 | "
        "`gov.states.co.tax.income.credits.family_affordability.amount` |"
    ) in body
    assert "`gov.states.nm.tax.income.credits.ctc.amount[0].amount`" in body
    assert "- `TX:tx_ctc.amount → gov.states.tx.gone`" in body
    assert "- single:tx_ctc: ['gov.states.tx.gone']" in body
    assert "ImportError" in body
    assert body.rstrip().endswith("Workflow run: https://github.com/o/r/actions/runs/1")


class FakeGh:
    def __init__(self, open_issues: list[dict[str, Any]]):
        self.open_issues = open_issues
        self.calls: list[list[str]] = []

    def __call__(self, args):
        args = list(args)
        self.calls.append(args)
        if args[:2] == ["issue", "list"]:
            return json.dumps(self.open_issues)
        return ""

    def commands(self) -> list[list[str]]:
        return [c[:2] for c in self.calls if c[:2] != ["issue", "list"]]


def test_opens_one_labeled_issue_when_none_is_open() -> None:
    gh = FakeGh([])
    assert drift.sync_issue("2.165.5", drift.read_findings(JUNIT), None, gh) == "opened"
    assert gh.commands() == [["label", "create"], ["issue", "create"]]
    create = gh.calls[-1]
    assert create[create.index("--label") + 1] == drift.LABEL
    assert gh.calls[0][gh.calls[0].index("--label") + 1] == drift.LABEL


def test_rewrites_the_open_issue_only_when_the_findings_change() -> None:
    findings = drift.read_findings(JUNIT)
    same = {
        "number": 7,
        "title": drift.issue_title("2.165.5", findings),
        "body": drift.issue_body("2.165.5", findings, "https://github.com/o/r/actions/runs/1"),
    }
    gh = FakeGh([same])
    # A new week's run URL alone is no change.
    assert drift.sync_issue("2.165.5", findings, "https://github.com/o/r/actions/runs/2", gh) == "#7 unchanged"
    assert gh.commands() == []

    gh = FakeGh([same])
    assert drift.sync_issue("2.166.0", findings, None, gh) == "updated #7"
    assert gh.commands() == [["issue", "edit"]]


def test_closes_the_issue_once_the_latest_release_matches() -> None:
    gh = FakeGh([{"number": 7, "title": "t", "body": "b"}])
    assert drift.sync_issue("2.170.0", drift.read_findings(CLEAN_JUNIT), None, gh) == "closed #7"
    assert gh.commands() == [["issue", "close"]]

    gh = FakeGh([])
    assert drift.sync_issue("2.170.0", drift.read_findings(CLEAN_JUNIT), None, gh) == "clean; no open issue"
    assert gh.commands() == []


def _workflow() -> dict[str, Any]:
    return yaml.safe_load(WORKFLOW_PATH.read_text(encoding="utf-8"))


def test_workflow_runs_weekly_and_may_only_write_issues() -> None:
    workflow = _workflow()
    # PyYAML reads the "on" key as True.
    triggers = workflow.get("on", workflow.get(True))
    assert triggers["schedule"] == [{"cron": "0 6 * * 1"}]
    assert "workflow_dispatch" in triggers
    assert workflow["permissions"] == {"contents": "read", "issues": "write"}


def test_workflow_checks_the_latest_release_and_always_reports() -> None:
    steps = {s.get("name"): s for s in _workflow()["jobs"]["drift"]["steps"]}
    install = steps["Install the latest policyengine-us"]["run"]
    assert "--upgrade policyengine-us" in install and "==" not in install and "@" not in install

    check = steps["Run the current-law checks against it"]
    assert check["continue-on-error"] is True
    assert "test_default_anchors.py" in check["run"] and "test_reform_computes.py" in check["run"]
    assert "--junitxml=drift.xml" in check["run"]
    assert "npm run manifest && npm run anchors" in steps["Generate reform manifest + default anchors"]["run"]

    report = steps["Open, update or close the drift issue"]
    assert report["run"] == "python scripts/pe_us_drift_issue.py drift.xml"
    assert report["env"]["GH_TOKEN"] == "${{ github.token }}"
