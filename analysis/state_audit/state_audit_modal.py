"""Historical metric definitions for the retired split-file audit.

The original run computed these metrics for all 50 states and DC:

  * population counts: total, under-1, under-5, under-6, under-18
  * SPM poverty rates: all-ages, child (<18), young child (<6), under-1,
    and deep child poverty
  * state EITC / CTC program cost (weighted sum of the credit = the static
    budgetary impact of repealing it — PolicyEngine scores reforms with no
    behavioral response, so the program total IS the repeal cost)

The original output is archived as output/state_audit_raw.json.
See README.md for audits using slices of the national file.
"""

from __future__ import annotations

import logging

logger = logging.getLogger(__name__)


def audit_state(sim, state_code: str, year: int) -> dict:
    import numpy as np

    state_code = state_code.upper()

    age = np.array(sim.calculate("age", period=year))
    person_weight = np.array(sim.calculate("person_weight", period=year))

    def _pop(mask) -> float:
        return float(person_weight[mask].sum())

    all_mask = np.ones_like(age, dtype=bool)
    under_1 = age < 1
    under_5 = age < 5
    under_6 = age < 6
    under_18 = age < 18

    # SPM poverty (in_poverty is the SPM measure; map to person).
    pov = np.array(
        sim.calculate("in_poverty", period=year, map_to="person")
    ).astype(bool)
    try:
        deep = np.array(
            sim.calculate("in_deep_poverty", period=year, map_to="person")
        ).astype(bool)
    except Exception:
        logger.exception("Deep poverty unavailable for %s", state_code)
        deep = np.zeros_like(pov)

    def _rate(arr, mask) -> float:
        w = person_weight[mask]
        tot = float(w.sum())
        if tot == 0:
            return 0.0
        return float((arr[mask] * w).sum() / tot * 100)

    # State credit cost = weighted household sum of the credit variable.
    household_weight = np.array(
        sim.calculate("household_weight", period=year)
    )

    def _hh_sum(name: str) -> float:
        try:
            arr = np.array(
                sim.calculate(name, period=year, map_to="household")
            )
            return float((arr * household_weight).sum())
        except Exception:
            logger.exception("Credit unavailable for %s: %s", state_code, name)
            return 0.0

    # The state_eitc / state_ctc aggregates `adds` EVERY state's credit
    # variables, so on a single state's reweighted dataset they sum credits
    # that don't belong to this state (and some taxsim components fire
    # universally). Sum only THIS state's own credit variables, taken from
    # the year's state_eitcs / state_ctcs lists.
    date = f"{year}-01-01"
    st = state_code.lower()

    def _own_vars(param_path: str) -> list:
        try:
            node = sim.tax_benefit_system.parameters
            for part in param_path.split("."):
                node = getattr(node, part)
            names = list(node(date))
        except Exception:
            logger.exception("Credit list unavailable for %s: %s", state_code, param_path)
            return []
        return [
            v for v in names
            if v.startswith((f"{st}_", f"taxsim_{st}_"))
        ]

    eitc_vars = _own_vars("gov.states.household.state_eitcs")
    ctc_vars = _own_vars("gov.states.household.state_ctcs")
    eitc_cost = sum(_hh_sum(v) for v in eitc_vars)
    ctc_cost = sum(_hh_sum(v) for v in ctc_vars)

    return {
        "state": state_code,
        "year": year,
        "pop_total": _pop(all_mask),
        "pop_under_1": _pop(under_1),
        "pop_under_5": _pop(under_5),
        "pop_under_6": _pop(under_6),
        "pop_under_18": _pop(under_18),
        "poverty_all": _rate(pov, all_mask),
        "poverty_child": _rate(pov, under_18),
        "poverty_young_child": _rate(pov, under_6),
        "poverty_under_1": _rate(pov, under_1),
        "poverty_deep_child": _rate(deep, under_18),
        "has_eitc": eitc_cost > 1_000,
        "eitc_cost": eitc_cost,
        "has_ctc": ctc_cost > 1_000,
        "ctc_cost": ctc_cost,
        "eitc_vars": eitc_vars,
        "ctc_vars": ctc_vars,
    }
