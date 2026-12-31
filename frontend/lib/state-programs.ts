/**
 * State programs and reform-options registry. Originally ported from the
 * retired Python backend's state-programs and state-aware reform modules;
 * the frontend serves them itself (Vercel has no Python runtime in front of
 * this app).
 *
 * Source of truth for the rate tables is frontend/data/state-programs.json:
 * edit it directly when those values change.
 */

import { customFederalOption } from './federal-credits';
import statePrograms from '@/data/state-programs.json';
import eitcReforms from '@/data/eitc-reforms.json';
import dependentExemptionReforms from '@/data/dependent-exemption-reforms.json';
import {
  currentLawDefault,
  currentLawExact,
  emitAnchoredParams,
  fillCurrentLawText,
} from './current-law-defaults';

export interface StateEITCRecord {
  name: string;
  match_rate: number;
  refundable: boolean;
  has_childless_credit?: boolean;
  age_min?: number | null;
  age_max?: number | null;
  notes?: string;
  pe_variable?: string;
}

export interface StateCTCRecord {
  name: string;
  max_amount: number;
  amount_young?: number | null;
  amount_older?: number | null;
  age_limit: number;
  young_child_age?: number;
  refundable: boolean;
  income_limit?: number | null;
  phaseout_start?: number | null;
  phaseout_rate?: number | null;
  notes?: string;
  pe_variable?: string;
}

export interface StateProgramRecord {
  state_code: string;
  state_name: string;
  has_income_tax: boolean;
  ctc: StateCTCRecord | null;
  /** Shown when ctc is null but the state has a near-miss program (e.g.
   *  Nebraska's care-enrollment-gated Child Care Tax Credit). */
  ctc_note?: string;
  eitc: StateEITCRecord | null;
  exemption: {
    personal_amount: number;
    dependent_amount: number;
  } | null;
  cdcc: {
    name: string;
    max_percent: number;
    max_expenses: number;
    refundable: boolean;
  } | null;
}

type EitcReformEntry =
  | null
  | {
      type: 'existing' | 'contrib';
      match: string;
      in_effect?: string;
      current_rate: number;
      /** Parameter path for a per-filer EITC cap (SC's $200 max). Adjustable
       *  and removable from the dashboard; a plain baseline lever with no
       *  upstream-reform dependency. */
      cap?: string;
      /** True once the upstream PE-US "make refundable" contrib reform for
       *  this state is fixed and released. While false, the refundability
       *  checkbox/slider stay greyed (the reform would crash or pay $0). */
      refundable_ready?: boolean;
      /** True for contrib states with no baseline EITC: the contrib
       *  ``in_effect`` flag is the on-switch that creates the (already
       *  refundable) credit, so it must be emitted whenever the option is
       *  applied — not gated behind a make-refundable toggle, which these
       *  from-scratch options never expose. Without it the match slider sets a
       *  rate on a credit that's still switched off, so the reform pays $0. */
      creates_credit?: boolean;
      /** Grey the option out (skipped by the coverage sweep and the selector)
       *  while its upstream reform is broken — e.g. the create-state EITCs that
       *  delete baseline refundable credits (policyengine-us#8775). */
      in_development?: boolean;
      /** 'adjustment_factor': the lever scales the state's OWN credit
       *  schedule (e.g. CalEITC's statutory 85% factor) rather than
       *  matching a percentage of the federal EITC — label it honestly. */
      kind?: 'adjustment_factor';
      note?: string;
    };

const STATE_PROGRAMS = statePrograms as Record<string, StateProgramRecord>;
const EITC_REFORMS = eitcReforms as unknown as Record<
  string,
  EitcReformEntry | string
>;

export function getStateProgram(stateCode: string): StateProgramRecord | null {
  return STATE_PROGRAMS[stateCode.toUpperCase()] ?? null;
}

export function allStateCodes(): string[] {
  return Object.keys(STATE_PROGRAMS);
}

export function eitcConfigurable(stateCode: string): boolean {
  const entry = EITC_REFORMS[stateCode.toUpperCase()];
  return entry !== null && typeof entry !== 'string';
}

/** Cap (per-filer EITC max) value used to "eliminate" a cap — effectively
 *  unlimited. SC's baseline cap is $200 from 2026. */
export const EITC_CAP_ELIMINATED = 1_000_000_000;

/** SC's current-law per-filer EITC cap (dollars) from 2026 — the default
 *  shown in the adjustable cap input. */
export const SC_EITC_CAP_DEFAULT = 200;

export interface StateEitcReformOpts {
  /** Match as a fraction of the federal EITC. Defaults to the state's
   *  current-law rate (a no-op) when omitted. */
  matchRate?: number;
  /** Apply the contributed reform that converts a nonrefundable EITC to
   *  refundable (flips the contrib ``in_effect`` flag). Only honoured for
   *  ``type:'contrib'`` states that expose an ``in_effect`` path. */
  makeRefundable?: boolean;
  /** Override a state's EITC cap (per-filer max), in dollars. */
  eitcCap?: number;
  /** Remove the cap entirely (sets it to {@link EITC_CAP_ELIMINATED}). Takes
   *  precedence over ``eitcCap``. */
  eliminateCap?: boolean;
}

/** PolicyEngine-US reform dict for a state EITC. Returns scalar values —
 *  Modal's policyengine.py wrapper defaults the effective date to
 *  ``{simulation_year}-01-01``.
 *
 *  Refundability is opt-in: for an existing nonrefundable credit the contrib
 *  ``in_effect`` flag is emitted only when ``makeRefundable`` is set, so the
 *  match slider alone leaves it nonrefundable. For a ``creates_credit`` state
 *  (no baseline EITC) ``in_effect`` is the on-switch and is always emitted, so
 *  the match slider actually produces a credit. The cap lever (SC) is
 *  independent of refundability. */
export function buildStateEitcReform(
  stateCode: string,
  opts: StateEitcReformOpts,
  year = 2026,
): Record<string, number | boolean> {
  const code = stateCode.toUpperCase();
  const entry = EITC_REFORMS[code];
  if (!entry || typeof entry === 'string') return {};
  const reform: Record<string, number | boolean> = {};
  // A created credit only exists once a positive match rate is set — with
  // no rate the selection is a no-op, matching the wizard's no-change
  // banner and run gate.
  if (entry.creates_credit && !((opts.matchRate ?? 0) > 0)) {
    return {};
  }
  if (
    entry.type === 'contrib' &&
    entry.in_effect &&
    (opts.makeRefundable || entry.creates_credit)
  ) {
    reform[entry.in_effect] = true;
  }
  // Default to the current-law rate (a no-op) so adjusting only the cap or
  // refundability doesn't silently move the match off baseline. Year-aware:
  // a scheduled rate change (e.g. HI's 40%→20% in 2028) must not be
  // overridden by a stale registry constant.
  const currentRate =
    currentLawDefault(
      `${code.toLowerCase()}_eitc`,
      'match_rate',
      year,
      entry.current_rate * 100,
    ) / 100;
  reform[entry.match] = opts.matchRate ?? currentRate;
  if (entry.cap) {
    if (opts.eliminateCap) reform[entry.cap] = EITC_CAP_ELIMINATED;
    else if (opts.eitcCap !== undefined) reform[entry.cap] = opts.eitcCap;
  }
  return reform;
}

// ---- Structured (non-match) state EITCs ----------------------------------
// Minnesota and Washington don't run a percentage-of-federal EITC: MN's
// Working Family Credit phases in on earnings with a per-child add-on, and
// WA's Working Families Tax Credit is a standalone refundable rebate (WA has
// no income tax). Both are wired here with their own parameters instead of a
// single match-rate slider. Reuses the CtcParam shape (path + default + range).
//
// Defaults are the latest published (2025) figures; PE uprates the dollar
// amounts to the analysis year. As with the CTC, buildStructuredEitcReform
// emits ONLY params the user changed, so an untouched slider is a no-op and
// the true (uprated) baseline is used. The non-uprated rates (MN's 4% phase-in
// and 12% phase-out) are exact.
interface StructuredEitcEntry {
  name: string;
  description: string;
  /** 'wfc' = a Working Family (Tax) Credit, not a percentage of the federal
   *  EITC (MN, WA) — labelled "State WFC". 'match' = a real federal-EITC match
   *  that just has more than one rate (WI by child count, OR by young-child
   *  status) — still labelled "State EITC". */
  kind: 'wfc' | 'match';
  /** WA's WFTC is a rebate with no income tax; skip the has_income_tax gate
   *  that blocks ordinary state-EITC options. The others keep it (true). */
  requires_income_tax: boolean;
  params: CtcParam[];
}

const STRUCTURED_EITC: Record<string, StructuredEitcEntry> = {
  MN: {
    name: 'Minnesota Working Family Credit',
    description:
      "Minnesota's Working Family Credit, the state's EITC equivalent. It phases in on earned income, adds an amount per qualifying child over 18, and phases out with income (the phase-out is shared with the state Child Tax Credit).",
    kind: 'wfc',
    requires_income_tax: true,
    params: [
      {
        name: 'phase_in_rate',
        label: 'Phase-in rate',
        path: 'gov.states.mn.tax.income.credits.cwfc.wfc.phase_in[0].rate',
        default_value: 4,
        min_value: 0,
        max_value: 20,
        step: 1,
        unit: '%',
        divide_by: 100,
        description:
          'Credit as a share of earned income during phase-in. {current}.',
      },
      {
        name: 'additional_1_child',
        label: 'Additional amount (1 child)',
        path: 'gov.states.mn.tax.income.credits.cwfc.wfc.additional.amount[1].amount',
        default_value: 1000,
        min_value: 0,
        max_value: 5000,
        step: 50,
        unit: '$',
        description:
          'Extra credit for one qualifying child over 18. {current}.',
      },
      {
        name: 'additional_2_children',
        label: 'Additional amount (2 children)',
        path: 'gov.states.mn.tax.income.credits.cwfc.wfc.additional.amount[2].amount',
        default_value: 2270,
        min_value: 0,
        max_value: 7000,
        step: 50,
        unit: '$',
        description:
          'Extra credit for two qualifying children over 18. {current}.',
      },
      {
        name: 'additional_3_children',
        label: 'Additional amount (3+ children)',
        path: 'gov.states.mn.tax.income.credits.cwfc.wfc.additional.amount[3].amount',
        default_value: 2710,
        min_value: 0,
        max_value: 8000,
        step: 50,
        unit: '$',
        description:
          'Extra credit for three or more qualifying children over 18. {current}.',
      },
      {
        name: 'phase_out_rate',
        label: 'Phase-out rate',
        path: 'gov.states.mn.tax.income.credits.cwfc.phase_out.rate.main',
        default_value: 12,
        min_value: 0,
        max_value: 30,
        step: 1,
        unit: '%',
        divide_by: 100,
        description:
          'Rate at which the credit phases out above the income threshold (shared with the MN Child Tax Credit). {current}.',
      },
    ],
  },
  WA: {
    name: 'Washington Working Families Tax Credit',
    description:
      "Washington's Working Families Tax Credit, a refundable EITC-style credit (Washington has no income tax). The maximum amount rises with the number of qualifying children.",
    kind: 'wfc',
    requires_income_tax: false,
    params: [
      {
        name: 'amount_0_children',
        label: 'Max amount (no children)',
        path: 'gov.states.wa.tax.income.credits.working_families_tax_credit.amount[0].amount',
        default_value: 335,
        min_value: 0,
        max_value: 3000,
        step: 5,
        unit: '$',
        description:
          'Maximum credit for a filer with no qualifying children. {current}.',
      },
      {
        name: 'amount_1_child',
        label: 'Max amount (1 child)',
        path: 'gov.states.wa.tax.income.credits.working_families_tax_credit.amount[1].amount',
        default_value: 660,
        min_value: 0,
        max_value: 4000,
        step: 5,
        unit: '$',
        description:
          'Maximum credit with one qualifying child. {current}.',
      },
      {
        name: 'amount_2_children',
        label: 'Max amount (2 children)',
        path: 'gov.states.wa.tax.income.credits.working_families_tax_credit.amount[2].amount',
        default_value: 995,
        min_value: 0,
        max_value: 5000,
        step: 5,
        unit: '$',
        description:
          'Maximum credit with two qualifying children. {current}.',
      },
      {
        name: 'amount_3_children',
        label: 'Max amount (3+ children)',
        path: 'gov.states.wa.tax.income.credits.working_families_tax_credit.amount[3].amount',
        default_value: 1330,
        min_value: 0,
        max_value: 6000,
        step: 5,
        unit: '$',
        description:
          'Maximum credit with three or more qualifying children. {current}.',
      },
      {
        name: 'min_amount',
        label: 'Minimum amount',
        path: 'gov.states.wa.tax.income.credits.working_families_tax_credit.min_amount',
        default_value: 50,
        min_value: 0,
        max_value: 500,
        step: 5,
        unit: '$',
        description:
          'Minimum credit for an eligible filer with a nonzero benefit. {current}.',
      },
      {
        name: 'phaseout_start_below_none',
        label: 'Phase-out margin (no children)',
        path: 'gov.states.wa.tax.income.credits.working_families_tax_credit.phase_out.start_below_eitc[0].amount',
        default_value: 2500,
        min_value: 0,
        max_value: 30000,
        step: 500,
        unit: '$',
        description:
          'The credit starts phasing out this far below the federal EITC income limit for filers with no qualifying children. {current}. A larger margin starts the phase-out at lower incomes.',
      },
      {
        name: 'phaseout_start_below_children',
        label: 'Phase-out margin (with children)',
        path: 'gov.states.wa.tax.income.credits.working_families_tax_credit.phase_out.start_below_eitc[1].amount',
        default_value: 5000,
        min_value: 0,
        max_value: 30000,
        step: 500,
        unit: '$',
        description:
          'The credit starts phasing out this far below the federal EITC income limit for filers with qualifying children. {current}.',
      },
    ],
  },
  WI: {
    name: 'Wisconsin Earned Income Credit',
    description:
      "Wisconsin's earned income credit is a percentage of the federal EITC that rises with the number of qualifying children. Set the match rate for each family size.",
    kind: 'match',
    requires_income_tax: true,
    params: [
      {
        name: 'match_1_child',
        label: 'Match rate (1 child)',
        path: 'gov.states.wi.tax.income.credits.earned_income.fraction[1].amount',
        default_value: 4,
        min_value: 0,
        max_value: 100,
        step: 1,
        unit: '%',
        divide_by: 100,
        description: 'Percentage of the federal EITC with one qualifying child. {current}.',
      },
      {
        name: 'match_2_children',
        label: 'Match rate (2 children)',
        path: 'gov.states.wi.tax.income.credits.earned_income.fraction[2].amount',
        default_value: 11,
        min_value: 0,
        max_value: 100,
        step: 1,
        unit: '%',
        divide_by: 100,
        description: 'Percentage of the federal EITC with two qualifying children. {current}.',
      },
      {
        name: 'match_3_children',
        label: 'Match rate (3+ children)',
        path: 'gov.states.wi.tax.income.credits.earned_income.fraction[3].amount',
        default_value: 34,
        min_value: 0,
        max_value: 100,
        step: 1,
        unit: '%',
        divide_by: 100,
        description: 'Percentage of the federal EITC with three or more qualifying children. {current}.',
      },
    ],
  },
  OR: {
    name: 'Oregon earned income credit',
    description:
      "Oregon's earned income credit is a percentage of the federal EITC, with a higher rate for filers who have a young child (under 3). Set each rate.",
    kind: 'match',
    requires_income_tax: true,
    params: [
      {
        name: 'match_young_child',
        label: 'Match rate (with young child)',
        path: 'gov.states.or.tax.income.credits.eitc.match.has_young_child',
        default_value: 17,
        min_value: 0,
        max_value: 100,
        step: 1,
        unit: '%',
        divide_by: 100,
        description:
          'Percentage of the federal EITC for filers with a child under 3. {current} (raised from 12% by SB 1507 for tax year 2026).',
      },
      {
        name: 'match_no_young_child',
        label: 'Match rate (no young child)',
        path: 'gov.states.or.tax.income.credits.eitc.match.no_young_child',
        default_value: 14,
        min_value: 0,
        max_value: 100,
        step: 1,
        unit: '%',
        divide_by: 100,
        description:
          'Percentage of the federal EITC for filers with no child under 3. {current} (raised from 9% by SB 1507 for tax year 2026).',
      },
    ],
  },
  CT: {
    name: 'Connecticut EITC',
    description:
      "Connecticut's earned income credit is a percentage of the federal EITC, plus a flat bonus for filers with at least one qualifying child. Set the match rate and the per-filer child bonus.",
    kind: 'match',
    requires_income_tax: true,
    params: [
      {
        name: 'match_rate',
        label: 'Match rate',
        path: 'gov.states.ct.tax.income.credits.eitc.match',
        default_value: 40,
        min_value: 0,
        max_value: 100,
        step: 1,
        unit: '%',
        divide_by: 100,
        description: 'Percentage of the federal EITC. {current}.',
      },
      {
        name: 'child_bonus',
        label: 'Qualifying-child bonus',
        path: 'gov.states.ct.tax.income.credits.eitc.qualifying_child_bonus.amount',
        default_value: 250,
        min_value: 0,
        max_value: 2000,
        step: 25,
        unit: '$',
        description:
          'Flat additional credit for filers with at least one qualifying child (stacks on the match). {current}.',
      },
    ],
  },
  DE: {
    name: 'Delaware EITC',
    description:
      "Delaware offers two EITCs and filers claim whichever is larger: a refundable credit worth {param:refundable_match} of the federal EITC, or a nonrefundable one worth {param:nonrefundable_match}. Set each rate.",
    kind: 'match',
    requires_income_tax: true,
    params: [
      {
        name: 'refundable_match',
        label: 'Refundable match rate',
        path: 'gov.states.de.tax.income.credits.eitc.refundable',
        default_value: 4.5,
        min_value: 0,
        max_value: 100,
        step: 0.5,
        unit: '%',
        divide_by: 100,
        description:
          'Refundable percentage of the federal EITC. {current}. Filers claim the larger of the refundable or nonrefundable credit.',
      },
      {
        name: 'nonrefundable_match',
        label: 'Nonrefundable match rate',
        path: 'gov.states.de.tax.income.credits.eitc.non_refundable',
        default_value: 20,
        min_value: 0,
        max_value: 100,
        step: 1,
        unit: '%',
        divide_by: 100,
        description:
          'Nonrefundable percentage of the federal EITC. {current}. Only offsets tax owed, so low-income filers usually do better with the refundable credit.',
      },
    ],
  },
  MD: {
    name: 'Maryland EITC',
    description:
      "Maryland lets filers who are married or have a qualifying child claim either a refundable EITC ({param:refundable_match} of the federal credit) or a larger nonrefundable one ({param:nonrefundable_match}). Set each rate. (The separate nonrefundable credit for filers without children is unchanged.)",
    kind: 'match',
    requires_income_tax: true,
    params: [
      {
        name: 'refundable_match',
        label: 'Refundable match rate',
        path: 'gov.states.md.tax.income.credits.eitc.refundable.married_or_has_child.match',
        default_value: 45,
        min_value: 0,
        max_value: 150,
        step: 1,
        unit: '%',
        divide_by: 100,
        description:
          'Refundable percentage of the federal EITC for filers married or with a qualifying child. {current}.',
      },
      {
        name: 'nonrefundable_match',
        label: 'Nonrefundable match rate',
        path: 'gov.states.md.tax.income.credits.eitc.non_refundable.married_or_has_child.match',
        default_value: 50,
        min_value: 0,
        max_value: 150,
        step: 1,
        unit: '%',
        divide_by: 100,
        description:
          'Nonrefundable percentage of the federal EITC for the same filers; the credit paid is whichever of the two is larger. {current}.',
      },
    ],
  },
};

export function eitcStructured(stateCode: string): boolean {
  return stateCode.toUpperCase() in STRUCTURED_EITC;
}

/** True when the state's EITC lever is an adjustment factor scaling its
 *  own credit schedule (CalEITC), not a percentage of the federal EITC. */
export function eitcIsAdjustmentFactor(stateCode: string): boolean {
  const entry = EITC_REFORMS[stateCode.toUpperCase()];
  return (
    !!entry && typeof entry !== 'string' && entry.kind === 'adjustment_factor'
  );
}

/** True only for Working Family (Tax) Credit states (MN, WA) — not for
 *  multi-rate federal-EITC matches (WI, OR), which stay labelled "EITC". */
export function eitcIsWfc(stateCode: string): boolean {
  return STRUCTURED_EITC[stateCode.toUpperCase()]?.kind === 'wfc';
}

/** PolicyEngine-US reform dict for a structured (non-match) state EITC — MN's
 *  Working Family Credit or WA's Working Families Tax Credit. Emits ONLY the
 *  parameters the user changed from current law (same no-op contract as
 *  buildStateCtcReform), so an unmodified selection produces no reform. */
export function buildStructuredEitcReform(
  stateCode: string,
  paramValues?: Record<string, number>,
  year = 2026,
): Record<string, number> {
  const code = stateCode.toUpperCase();
  const entry = STRUCTURED_EITC[code];
  if (!entry) return {};
  return emitAnchoredParams(
    `${code.toLowerCase()}_eitc`,
    entry.params,
    paramValues,
    year,
  );
}

// ---- Reform options registry --------------------------------------------

export type ReformCategory =
  | 'state_ctc'
  | 'state_eitc'
  | 'state_dependent_exemption'
  | 'federal_ctc'
  | 'federal_eitc'
  | 'snap'
  | 'child_allowance'
  | 'basic_income'
  | 'state_grocery_credit';

export interface AdjustableParameter {
  name: string;
  label: string;
  min_value: number;
  max_value: number;
  default_value: number;
  step: number;
  unit: string;
  description: string;
  /** Control type. 'number' (default) renders a number input + slider;
   *  'toggle' renders a checkbox (stored as 0/1). */
  control?: 'number' | 'toggle';
  /** Only render this parameter when the named sibling param is truthy
   *  (>0). Used to reveal phase-out inputs behind their enable toggle. */
  depends_on?: string;
  /** Only render this parameter when the named sibling param is falsy (0). */
  depends_on_off?: string;
}

export interface ReformOption {
  id: string;
  name: string;
  description: string;
  category: ReformCategory;
  is_configurable?: boolean;
  estimated_household_impact?: number;
  adjustable_params?: AdjustableParameter[];
  /** IDs that cannot be selected at the same time as this option. Used by
   *  the selector to deselect conflicting reforms. */
  exclusive_with?: string[];
  /** When true the option is shown greyed-out and cannot be selected — it
   *  is surfaced so users can see it's planned, but isn't wired to a PE-US
   *  lever yet. */
  in_development?: boolean;
  /** The option CREATES a program that doesn't exist in current law (e.g.
   *  the child allowance): its param defaults are editor suggestions, not
   *  current-law anchors, so summaries show the entered value alone rather
   *  than a "default → value" change. */
  creates_program?: boolean;
}

export interface StateReformOptions {
  state_code: string;
  state_name: string;
  has_income_tax: boolean;
  existing_programs: Record<string, boolean>;
  ctc_options: ReformOption[];
  eitc_options: ReformOption[];
  dependent_exemption_options: ReformOption[];
  grocery_credit_options: ReformOption[];
  snap_options: ReformOption[];
  child_allowance_options: ReformOption[];
  basic_income_options: ReformOption[];
  federal_options: ReformOption[];
}

function describeEitcAction(programs: StateProgramRecord): {
  action: string;
  current_rate: number;
  description: string;
} {
  const has_existing = programs.eitc !== null;
  const is_nonrefundable =
    has_existing && programs.eitc?.refundable === false;
  const current_rate = programs.eitc?.match_rate
    ? Math.round(programs.eitc.match_rate * 100)
    : 0;

  if (is_nonrefundable) {
    return {
      action: 'convert',
      current_rate,
      description: `Convert ${programs.state_name}'s nonrefundable EITC to refundable and adjust the match rate. Current law in {year}: {param:match_rate} (nonrefundable).`,
    };
  }
  if (has_existing && eitcIsAdjustmentFactor(programs.state_code)) {
    return {
      action: 'adjust',
      current_rate,
      description:
        `${programs.state_name}'s credit has its own schedule (CalEITC), ` +
        `scaled by a statutory adjustment ` +
        `factor rather than matching the federal EITC. Raise or lower the ` +
        `factor to scale every credit amount proportionally; 100% pays the ` +
        `full schedule. Current law in {year}: {param:match_rate}.`,
    };
  }
  if (has_existing) {
    return {
      action: 'adjust',
      current_rate,
      description: `Adjust ${programs.state_name}'s state EITC as a percentage of the federal EITC. Current law in {year}: {param:match_rate}.`,
    };
  }
  return {
    action: 'create',
    current_rate: 0,
    description: `Create a refundable ${programs.state_name} EITC as a percentage of the federal EITC.`,
  };
}

function buildEitcOptions(
  programs: StateProgramRecord,
  year = 2026,
): ReformOption[] {
  const eitcId = `${programs.state_code.toLowerCase()}_eitc`;
  // MN / WA: structured Working Family (Tax) Credit, not a federal match.
  const struct = STRUCTURED_EITC[programs.state_code.toUpperCase()];
  if (struct) {
    if (struct.requires_income_tax && !programs.has_income_tax) return [];
    return [
      {
        id: eitcId,
        name: struct.name,
        description: struct.description,
        category: 'state_eitc',
        is_configurable: true,
        adjustable_params: struct.params.map((p) => ({
          name: p.name,
          label: p.label,
          min_value: p.min_value,
          max_value: p.max_value,
          default_value: currentLawDefault(
            eitcId,
            p.name,
            year,
            p.default_value,
          ),
          step: p.step,
          unit: p.unit,
          description: p.description,
          ...(p.control ? { control: p.control } : {}),
          ...(p.depends_on ? { depends_on: p.depends_on } : {}),
        })),
      },
    ];
  }
  if (!programs.has_income_tax) return [];
  if (!eitcConfigurable(programs.state_code)) return [];
  const { current_rate: registryRate, description } =
    describeEitcAction(programs);
  const current_rate = currentLawDefault(
    eitcId,
    'match_rate',
    year,
    registryRate,
  );
  const nonrefundable = programs.eitc?.refundable === false;
  const entryRaw = EITC_REFORMS[programs.state_code.toUpperCase()];
  const entry = entryRaw && typeof entryRaw !== 'string' ? entryRaw : null;

  // Refundable / new EITCs keep the simple single match-rate slider.
  if (!nonrefundable) {
    return [
      {
        id: `${programs.state_code.toLowerCase()}_eitc`,
        name: eitcIsAdjustmentFactor(programs.state_code)
          ? `${programs.state_name} EITC adjustment factor`
          : `${programs.state_name} EITC`,
        description,
        category: 'state_eitc',
        is_configurable: true,
        estimated_household_impact: 500,
        // Some create-state contrib EITC reforms delete the state's baseline
        // refundable credits upstream (policyengine-us#8775), producing
        // negative-cost results; grey them out until a fixed PE-US ships.
        ...(entry?.in_development ? { in_development: true } : {}),
        adjustable_params: [
          eitcIsAdjustmentFactor(programs.state_code)
            ? {
                // Keeps the `match_rate` plumbing key (share links, the
                // reform builder, and current-law defaults key on it) but
                // presents the lever as what it is: CalEITC's statutory
                // factor scaling the state's own credit schedule.
                name: 'match_rate',
                label: 'Adjustment factor',
                min_value: 0,
                max_value: 150,
                default_value: current_rate,
                step: 1,
                unit: '%',
                description:
                  `Scales every amount in the state's own credit schedule; ` +
                  'not a percentage of the federal EITC. {current}.',
              }
            : {
                name: 'match_rate',
                label: 'Match rate',
                min_value: 0,
                // Above-100% matches exist in law (South Carolina's EITC
                // is 125% of federal), so leave headroom.
                max_value: 150,
                // A state without an EITC has a current-law rate of 0 — the
                // credit only exists once the user sets a percentage, so the
                // no-change banner and the builder agree at the default.
                default_value: entry?.creates_credit ? 0 : current_rate,
                step: 1,
                unit: '%',
                description: entry?.creates_credit
                  ? 'Percentage of the federal EITC. Set a rate to create the credit.'
                  : 'Percentage of the federal EITC. {current}.',
              },
        ],
      },
    ];
  }

  // Nonrefundable state EITCs (SC, MO, OH, UT). Two independent levers:
  //   1. A "Make refundable" checkbox that applies the contributed PE-US
  //      reform, gated behind `refundable_ready` (the upstream reform is
  //      broken/unreleased — see the policyengine-us issue). When ready, the
  //      match slider rides on top of the now-refundable credit.
  //   2. A cap control (SC only) — a plain baseline lever with no upstream
  //      dependency, so it ships live: adjust the per-filer cap or remove it.
  const refundableReady = entry?.refundable_ready === true;
  const isContrib = entry?.type === 'contrib' && !!entry.in_effect;
  const hasCap = !!entry?.cap;
  const params: AdjustableParameter[] = [];

  if (isContrib) {
    if (refundableReady) {
      params.push({
        name: 'make_refundable',
        label: 'Make refundable',
        control: 'toggle',
        min_value: 0,
        max_value: 1,
        default_value: 0,
        step: 1,
        unit: '',
        description: `Make ${programs.state_name}'s EITC fully refundable.`,
      });
    }
    // The match path is a baseline state parameter, so the slider works on
    // its own: adjusting it alone changes the NONREFUNDABLE credit, and the
    // toggle above layers refundability on top. Never gate the slider
    // behind the toggle.
    params.push({
      name: 'match_rate',
      label: 'Match rate',
      min_value: 0,
      max_value: 150,
      default_value: current_rate,
      step: 1,
      unit: '%',
      description: 'Percentage of the federal EITC. {current}. Adjusting the rate alone keeps the credit non-refundable.',
    });
  }

  if (hasCap) {
    params.push({
      name: 'eliminate_cap',
      label: 'Eliminate the cap',
      control: 'toggle',
      min_value: 0,
      max_value: 1,
      default_value: 0,
      step: 1,
      unit: '',
      description: `Remove ${programs.state_name}'s EITC cap (raise it to $1 billion).`,
    });
    params.push({
      name: 'eitc_cap',
      label: 'EITC cap',
      min_value: 0,
      max_value: 5000,
      default_value: SC_EITC_CAP_DEFAULT,
      step: 50,
      unit: '$',
      depends_on_off: 'eliminate_cap',
      description: `Maximum ${programs.state_name} EITC per filer. {current}.`,
    });
  }

  // Grey the option only when it has no live lever (refundability not ready
  // and no cap to adjust) — i.e. MO/OH/UT today. SC stays selectable for the
  // cap controls.
  const greyed = params.length === 0 || (!refundableReady && !hasCap);
  const refundabilityLive = isContrib && refundableReady;
  let optionDescription: string;
  if (greyed) {
    optionDescription = `${programs.state_name}'s EITC is nonrefundable; a refundability reform is pending PolicyEngine-US fixes (see the linked issue).`;
  } else if (hasCap && !refundabilityLive) {
    // SC today: only the cap lever is live.
    optionDescription = `Adjust ${programs.state_name}'s EITC cap (currently $${SC_EITC_CAP_DEFAULT}/filer, 2026) or remove it. Refundability conversion is pending a PolicyEngine-US contrib reform (see the linked issue).`;
  } else {
    optionDescription = description;
  }

  return [
    {
      id: `${programs.state_code.toLowerCase()}_eitc`,
      name: `${programs.state_name} EITC`,
      description: optionDescription,
      category: 'state_eitc',
      is_configurable: !greyed,
      ...(greyed ? { in_development: true } : {}),
      estimated_household_impact: 500,
      adjustable_params: params,
    },
  ];
}

// ---- State dependent exemption / credit conversion -----------------------
//
// Lets users shrink, eliminate, or partially repeal a state's per-dependent
// exemption/credit (then optionally replace it with a state EITC or child
// allowance by also selecting those options). Three mechanisms, keyed in
// data/dependent-exemption-reforms.json:
//   - 'baseline': a clean scalar per-dependent parameter — set it directly
//     (a lower value partially repeals; 0 eliminates).
//   - 'contrib' (RI/DE/OR/VA): a contributed reform that separates the
//     dependent portion of a bundled personal exemption — flip its in_effect
//     flag and set its amount (0 eliminates).
//   - 'repeal' (bundled/bracketed states): the broad
//     gov.contrib.repeal_state_dependent_exemptions flag — eliminate-only.
interface DependentExtraParam {
  name: string;
  label: string;
  /** One or more parameter paths this input writes (an array fans the same
   *  value out — e.g. MD's per-filing-status brackets share one schedule). */
  path: string | string[];
  current_amount: number;
  /** Display unit / control: '$' (default) for dollar amounts and AGI
   *  thresholds, 'years' for an age threshold. */
  unit?: string;
  /** Input step (default 50). */
  step?: number;
  /** Max value override (default ~2x the current amount). */
  max?: number;
  /** A bracket threshold rather than an amount: it is NOT zeroed when the
   *  user eliminates the exemption (only the amounts are), and is emitted
   *  only when the user actually changes it. */
  is_threshold?: boolean;
  /** A separate piece the contrib's age limit doesn't reach (IN's $1,500
   *  additional exemption, which has its own age rules). Eliminate zeroes it
   *  even with the age toggle on, and an edit applies to everyone who gets
   *  it. */
  outside_age_limit?: boolean;
}

interface DependentExemptionEntry {
  mechanism: 'baseline' | 'contrib' | 'repeal';
  amount_path?: string | string[];
  in_effect?: string;
  amount?: string;
  repeal_flag?: string;
  current_amount?: number;
  amount_editable: boolean;
  /** Optional label override for the main amount input (e.g. to name the
   *  bracket the primary amount applies to, like AL's "AGI under $50k" tier). */
  amount_label?: string;
  kind: 'exemption' | 'credit' | 'deduction';
  /** Additional per-dependent scalar params for states with more than one
   *  dependent exemption (e.g. NJ's college dependents) or more than one tier
   *  (e.g. AL's AGI brackets, AZ's age brackets). Each gets its own editable
   *  input; "eliminate" zeroes them all. */
  extra_params?: DependentExtraParam[];
  /** Optional age cap (us#8696/us#8816 contrib `age_limit`). Activating it
   *  turns on the contrib reform (which reads any edited baseline brackets),
   *  and the amount set above, or Eliminate, then applies only to dependents
   *  under the chosen age. What happens to dependents at or above the age
   *  depends on the state's contrib; see `older_dependents`. */
  age_limit?: {
    /** contrib `…age_limit.in_effect` flag. */
    in_effect: string;
    /** contrib `…age_limit.threshold`. Every contrib compares `age <
     *  threshold`, so 18 means dependents under 18. */
    threshold: string;
    /** Default age limit (18). */
    default: number;
    /** The contrib reform's main in_effect flag to activate. */
    reform_in_effect: string;
    /** The contrib per-dependent amount param (eliminate -> 0). */
    reform_amount: string;
    /** What the contrib does to dependents at or above the age:
     *  'keep' — they keep the current-law exemption/credit, so the toggle
     *  limits the change to younger dependents (MI, CA, MN, ...);
     *  'lose' — they no longer receive it at all, even with no other change
     *  (AL, AR, AZ, GA, IL, KS, MS, NY). Checked against the pinned model by
     *  tests/calculations/test_dependent_age_limit.py. */
    older_dependents: 'keep' | 'lose';
    /** The contrib amount means the same as this option's `amount` (one
     *  per-dependent value), so with the toggle on and the amount untouched
     *  the reform sends the exact current-law amount. Without it, younger
     *  dependents get the contrib's own default, which can drift from current
     *  law. Unset where the contrib amount means something else: AL, AZ, MD
     *  and OH default to -1 (keep current law's brackets). */
    send_current_amount?: boolean;
    /** Full toggle description for states with a separate exemption. */
    note?: string;
  };
  note?: string;
}

const DEPENDENT_EXEMPTION_REFORMS = dependentExemptionReforms as unknown as Record<
  string,
  DependentExemptionEntry
>;

export function dependentExemptionEntry(
  stateCode: string,
): DependentExemptionEntry | null {
  const entry = DEPENDENT_EXEMPTION_REFORMS[stateCode.toUpperCase()];
  return entry && typeof entry === 'object' && 'mechanism' in entry
    ? entry
    : null;
}

/** The age toggle's label, by what the state does to older dependents. */
export const AGE_LIMIT_TOGGLE_LABELS = {
  keep: 'Apply only to dependents under a certain age',
  lose: 'Only dependents under a certain age',
} as const;

/** The report's summary of an active age toggle, e.g. "Applies only to
 *  dependents under 18" where older dependents keep current law, or "Only
 *  dependents under 18" where they lose the exemption/credit. */
export function ageLimitSummary(toggleLabel: string, age: number, optionId?: string): string {
  if (optionId === 'in_dependent_exemption') {
    return `Changes to the $1,000 exemption apply only under age ${age}. Changes to the additional exemption apply to all qualifying children.`;
  }
  return toggleLabel === AGE_LIMIT_TOGGLE_LABELS.keep
    ? `Applies only to dependents under ${age}`
    : `Only dependents under ${age}`;
}

/** PolicyEngine-US reform dict for a state's dependent exemption/credit.
 *  `eliminate` zeroes it (or flips the broad repeal flag for bundled states);
 *  otherwise an edited `amount` is applied. An untouched amount on a
 *  non-eliminated baseline/contrib lever is a no-op (nothing emitted), except
 *  contrib levers must flip their in_effect flag whenever active. */
export function buildDependentExemptionReform(
  stateCode: string,
  pv?: Record<string, number>,
  year = 2026,
): Record<string, number | boolean> {
  const entry = dependentExemptionEntry(stateCode);
  if (!entry) return {};
  const oid = `${stateCode.toLowerCase()}_dependent_exemption`;
  // Year-aware anchors: a stale registry constant must not mis-anchor the
  // no-op checks (RI's exemption is $5,250 in 2026, not the 2025 $5,200).
  const currentAmount =
    entry.current_amount !== undefined
      ? currentLawDefault(oid, 'amount', year, entry.current_amount)
      : undefined;
  const extraCurrent = (extra: { name: string; current_amount: number }) =>
    currentLawDefault(oid, extra.name, year, extra.current_amount);
  const reform: Record<string, number | boolean> = {};
  const eliminate = !!pv?.eliminate;
  const editedAmount =
    entry.amount_editable && pv?.amount !== undefined ? pv.amount : undefined;

  const emitTo = (path: string | string[], value: number) => {
    for (const p of Array.isArray(path) ? path : [path]) reform[p] = value;
  };

  // Age cap: restrict the exemption/credit to dependents under a chosen age
  // (older dependents no longer qualify). Routes through the contrib reform,
  // which reads any edited baseline brackets, so per-bracket edits still
  // compose.
  if (pv?.age_limit_enabled && entry.age_limit) {
    const al = entry.age_limit;
    reform[al.reform_in_effect] = true;
    reform[al.in_effect] = true;
    reform[al.threshold] = pv?.age_limit_age ?? al.default;
    if (eliminate) {
      reform[al.reform_amount] = 0;
    } else if (editedAmount !== undefined && editedAmount !== currentAmount) {
      reform[al.reform_amount] = editedAmount;
    } else if (al.send_current_amount) {
      // The contrib's own default can drift from current law (its uprating
      // rounds differently: MI's is $5,950 in 2026 where the law says
      // $5,900), so pin it to the exact current-law amount.
      const exact = currentLawExact(oid, 'amount', year);
      if (exact !== null) reform[al.reform_amount] = exact;
    }
    // Baseline per-bracket threshold/amount edits compose (read by the
    // contrib). A piece outside the age limit is zeroed by Eliminate too.
    for (const extra of entry.extra_params ?? []) {
      if (eliminate && extra.outside_age_limit) {
        emitTo(extra.path, 0);
      } else if (pv?.[extra.name] !== undefined && pv[extra.name] !== extraCurrent(extra)) {
        emitTo(extra.path, pv[extra.name]);
      }
    }
    return reform;
  }

  if (entry.mechanism === 'repeal') {
    if (eliminate && entry.repeal_flag) reform[entry.repeal_flag] = true;
    return reform;
  }

  if (entry.mechanism === 'contrib') {
    // The contributed reform must be active to separate (and re-price) the
    // dependent portion. Only emit it when the user actually changes things.
    if (eliminate) {
      if (entry.in_effect) reform[entry.in_effect] = true;
      if (entry.amount) reform[entry.amount] = 0;
    } else if (editedAmount !== undefined && editedAmount !== currentAmount) {
      if (entry.in_effect) reform[entry.in_effect] = true;
      if (entry.amount) reform[entry.amount] = editedAmount;
    }
    // Baseline pieces alongside the contrib (IN's additional exemption):
    // Eliminate zeroes the amounts; an edit is applied.
    for (const extra of entry.extra_params ?? []) {
      if (eliminate && !extra.is_threshold) {
        emitTo(extra.path, 0);
      } else if (pv?.[extra.name] !== undefined && pv[extra.name] !== extraCurrent(extra)) {
        emitTo(extra.path, pv[extra.name]);
      }
    }
    return reform;
  }

  // baseline: set the scalar param(s) directly. A path can fan out to several
  // params (e.g. MD's per-filing-status brackets share one schedule).
  const emit = (path: string | string[], value: number) => {
    for (const p of Array.isArray(path) ? path : [path]) reform[p] = value;
  };
  if (entry.amount_path) {
    if (eliminate) emit(entry.amount_path, 0);
    else if (editedAmount !== undefined && editedAmount !== currentAmount)
      emit(entry.amount_path, editedAmount);
  }
  // Additional per-bracket amounts (AL/AZ tiers, NJ college dependents) and
  // bracket thresholds. Eliminate zeroes the amounts (not the thresholds);
  // any param the user edits is applied.
  for (const extra of entry.extra_params ?? []) {
    if (eliminate && !extra.is_threshold) {
      emit(extra.path, 0);
    } else if (
      pv?.[extra.name] !== undefined &&
      pv[extra.name] !== extraCurrent(extra)
    ) {
      emit(extra.path, pv[extra.name]);
    }
  }
  return reform;
}

function buildDependentExemptionOptions(
  programs: StateProgramRecord,
  year = 2026,
): ReformOption[] {
  const rawEntry = dependentExemptionEntry(programs.state_code);
  if (!rawEntry) return [];
  if (!programs.has_income_tax) return [];
  // Year-aware view of the registry: current_amount and extras anchored to
  // the pinned engine at the analysis year (falls back to the constants).
  const oid = `${programs.state_code.toLowerCase()}_dependent_exemption`;
  const entry = {
    ...rawEntry,
    current_amount:
      rawEntry.current_amount !== undefined
        ? currentLawDefault(oid, 'amount', year, rawEntry.current_amount)
        : undefined,
    extra_params: rawEntry.extra_params?.map((extra) => ({
      ...extra,
      current_amount: currentLawDefault(
        oid,
        extra.name,
        year,
        extra.current_amount,
      ),
    })),
  };

  const kindLabel =
    entry.kind === 'credit'
      ? 'dependent credit'
      : entry.kind === 'deduction'
        ? 'dependent deduction'
        : 'dependent exemption';
  const params: AdjustableParameter[] = [
    {
      name: 'eliminate',
      label: `Eliminate the ${kindLabel}`,
      control: 'toggle',
      min_value: 0,
      max_value: 1,
      default_value: 0,
      step: 1,
      unit: '',
      description: programs.state_code === 'IN'
        ? 'Remove both exemptions. With an age limit, older dependents keep the $1,000 exemption but lose any additional exemption.'
        : `Repeal ${programs.state_name}'s ${kindLabel} entirely (set it to $0).`,
    },
  ];
  if (entry.amount_editable && entry.current_amount !== undefined) {
    params.push({
      name: 'amount',
      label: entry.amount_label ?? 'Amount per dependent',
      min_value: 0,
      max_value: Math.max(10000, Math.ceil((entry.current_amount * 2) / 100) * 100),
      default_value: entry.current_amount,
      step: 50,
      unit: '$',
      depends_on_off: 'eliminate',
      description: `Per-dependent ${kindLabel} amount. {current}. Lower it to partially repeal.`,
    });
    for (const extra of entry.extra_params ?? []) {
      const unit = extra.unit ?? '$';
      params.push({
        name: extra.name,
        label: extra.label,
        min_value: 0,
        max_value:
          extra.max ??
          Math.max(10000, Math.ceil((extra.current_amount * 2) / 100) * 100),
        default_value: extra.current_amount,
        step: extra.step ?? 50,
        unit,
        depends_on_off: 'eliminate',
        description: extra.is_threshold
          ? 'Income/age threshold where this bracket applies. {current}.'
          : `{current}. Set to 0 to drop just this piece, or use Eliminate to remove all of ${programs.state_name}'s ${kindLabel}.`,
      });
    }
  }

  // Age cap (states with the us#8696/us#8816 contrib age_limit). The wording
  // follows what the state's contrib does to dependents at or above the age:
  // in most states they keep current law, so the toggle limits the change to
  // younger dependents; in the rest they lose the exemption/credit outright.
  if (entry.age_limit) {
    const olderKeep = entry.age_limit.older_dependents === 'keep';
    const amountSentence = entry.amount_editable
      ? ` Combine with the amount above to change the amount for younger dependents.`
      : '';
    params.push({
      name: 'age_limit_enabled',
      label: olderKeep
        ? AGE_LIMIT_TOGGLE_LABELS.keep
        : AGE_LIMIT_TOGGLE_LABELS.lose,
      control: 'toggle',
      min_value: 0,
      max_value: 1,
      default_value: 0,
      step: 1,
      unit: '',
      description: entry.age_limit.note ??
        (olderKeep
          ? `Apply the change above only to dependents under the age below. Dependents that age or older keep the current-law ${kindLabel}. For example, turn on Eliminate and set the age to 18 to repeal the ${kindLabel} for children only.`
          : `Limit the ${kindLabel} to dependents under the age below. Dependents that age or older no longer receive it, even if nothing else changes. With Eliminate on, no dependent receives it.${amountSentence}`),
    });
    params.push({
      name: 'age_limit_age',
      label: 'Age limit',
      min_value: 1,
      max_value: 24,
      default_value: entry.age_limit.default,
      step: 1,
      unit: 'years',
      depends_on: 'age_limit_enabled',
      description: programs.state_code === 'IN'
        ? 'Dependents this age or older keep the $1,000 exemption. Changes to the additional exemption still apply to all qualifying children.'
        : olderKeep
          ? `The change applies only to dependents under this age; dependents this age or older keep the current-law ${kindLabel}.`
          : `Only dependents under this age receive the ${kindLabel}; dependents this age or older get none.`,
    });
  }

  const capitalizedKind = kindLabel.charAt(0).toUpperCase() + kindLabel.slice(1);
  return [
    {
      id: `${programs.state_code.toLowerCase()}_dependent_exemption`,
      name: `${programs.state_name} ${capitalizedKind}`,
      description:
        (entry.amount_editable
          ? `Adjust, partially repeal, or eliminate ${programs.state_name}'s ${kindLabel}. Pair it with a state EITC or child allowance to model a swap.`
          : `Eliminate ${programs.state_name}'s ${kindLabel}. (Its per-dependent value varies by income/age/filing status, so only full repeal is offered.) Pair it with a state EITC or child allowance to model a swap.`) +
        (entry.note ? ` ${entry.note}` : ''),
      category: 'state_dependent_exemption',
      is_configurable: true,
      adjustable_params: params,
    },
  ];
}

/** The optional AGI phase-out shared by the two options that use the
 *  ubi_center basic-income schedule (child allowance and universal basic
 *  income). See applyBasicIncomePhaseOut in lib/reforms.ts. */
function basicIncomePhaseOutParams(
  toggleDescription: string,
): AdjustableParameter[] {
  return [
    {
      name: 'phaseout_enabled',
      label: 'Phase out by income',
      control: 'toggle',
      min_value: 0,
      max_value: 1,
      default_value: 0,
      step: 1,
      unit: '',
      description: toggleDescription,
    },
    {
      name: 'phaseout_rate',
      label: 'Phase-out rate',
      depends_on: 'phaseout_enabled',
      min_value: 0,
      max_value: 50,
      default_value: 5,
      step: 1,
      unit: '%',
      description: 'Reduction per $1 of AGI above the threshold.',
    },
    {
      name: 'phaseout_threshold_single',
      label: 'Threshold (single)',
      depends_on: 'phaseout_enabled',
      min_value: 0,
      max_value: 1000000,
      default_value: 100000,
      step: 5000,
      unit: '$',
      description: 'AGI where the phase-out begins for single filers.',
    },
    {
      name: 'phaseout_threshold_hoh',
      label: 'Threshold (head of household)',
      depends_on: 'phaseout_enabled',
      min_value: 0,
      max_value: 1000000,
      default_value: 100000,
      step: 5000,
      unit: '$',
      description: 'AGI where the phase-out begins for heads of household.',
    },
    {
      name: 'phaseout_threshold_separate',
      label: 'Threshold (married filing separately)',
      depends_on: 'phaseout_enabled',
      min_value: 0,
      max_value: 1000000,
      default_value: 100000,
      step: 5000,
      unit: '$',
      description:
        'AGI where the phase-out begins for married-filing-separately.',
    },
    {
      name: 'phaseout_threshold_joint',
      label: 'Threshold (married filing jointly)',
      depends_on: 'phaseout_enabled',
      min_value: 0,
      max_value: 1000000,
      default_value: 200000,
      step: 5000,
      unit: '$',
      description: 'AGI where the phase-out begins for joint filers.',
    },
    {
      name: 'phaseout_threshold_surviving_spouse',
      label: 'Threshold (surviving spouse)',
      depends_on: 'phaseout_enabled',
      min_value: 0,
      max_value: 1000000,
      default_value: 200000,
      step: 5000,
      unit: '$',
      description: 'AGI where the phase-out begins for surviving spouses.',
    },
  ];
}

/** Federal, age-tiered unconditional child allowance, implemented through
 *  the ubi_center basic-income schedule (see lib/reforms.ts). Four tiers
 *  (under 1, ages 1–3, ages 4–5, ages 6 to an adjustable cutoff) that all
 *  compose — set them equal for a flat allowance, or zero out a tier to
 *  exclude it. Under 1 + ages 1–3 together cover the prenatal-to-3 band. */
function buildChildAllowanceOptions(): ReformOption[] {
  return [
    {
      id: 'child_allowance',
      name: 'Child allowance',
      description:
        'Annual cash payment per child, by age tier (under 1, 1–3, 4–5, 6+). Set all four amounts equal for a flat allowance, or any to $0 to drop that tier. Optionally income-test it (AGI phase-out) to act as a Child Tax Credit. Works in every state, including those with no state CTC.',
      category: 'child_allowance',
      is_configurable: true,
      creates_program: true,
      exclusive_with: ['universal_basic_income'],
      adjustable_params: [
        {
          name: 'infant_amount',
          label: 'Under 1',
          min_value: 0,
          max_value: 12000,
          default_value: 1000,
          step: 100,
          unit: '$',
          description: 'Annual amount per child under age 1.',
        },
        {
          name: 'toddler_amount',
          label: 'Ages 1–3',
          min_value: 0,
          max_value: 12000,
          default_value: 1000,
          step: 100,
          unit: '$',
          description: 'Annual amount per child age 1 through 3.',
        },
        {
          name: 'preschool_amount',
          label: 'Ages 4–5',
          min_value: 0,
          max_value: 12000,
          default_value: 1000,
          step: 100,
          unit: '$',
          description: 'Annual amount per child age 4 through 5.',
        },
        {
          name: 'older_child_amount',
          label: 'Ages 6+ (to cutoff)',
          min_value: 0,
          max_value: 12000,
          default_value: 1000,
          step: 100,
          unit: '$',
          description: 'Annual amount per child age 6 up to the cutoff age.',
        },
        {
          name: 'cutoff_age',
          label: 'Top age cutoff',
          min_value: 7,
          max_value: 150,
          default_value: 18,
          step: 1,
          unit: 'yr',
          description:
            'People under this age are eligible (18 = children under 18). The oldest band runs from age 6 up to this cutoff.',
        },
        ...basicIncomePhaseOutParams(
          'Income-test the allowance (turns it into a CTC-style credit). Phases out against adjusted gross income (AGI) above the thresholds below.',
        ),
      ],
    },
  ];
}

/** Universal basic income: a payment to every person, adults included, through
 *  the same ubi_center basic-income schedule as the child allowance. It keeps
 *  the schedule's own age bands (under 18, 18-64, 65 and over), and the two
 *  options exclude each other because they write the same parameters. */
function buildBasicIncomeOptions(): ReformOption[] {
  return [
    {
      id: 'universal_basic_income',
      name: 'Universal basic income',
      description:
        'Annual cash payment to every person, including adults without children. Set the three amounts equal to pay everyone the same, or vary them by age. Payments to adults can lower child poverty by raising the income of the families children live in. The poverty results still cover children only.',
      category: 'basic_income',
      is_configurable: true,
      creates_program: true,
      exclusive_with: ['child_allowance'],
      adjustable_params: [
        {
          name: 'child_amount',
          label: 'Under 18',
          min_value: 0,
          max_value: 24000,
          default_value: 1000,
          step: 100,
          unit: '$',
          description: 'Annual amount per person under age 18.',
        },
        {
          name: 'adult_amount',
          label: 'Ages 18–64',
          min_value: 0,
          max_value: 24000,
          default_value: 1000,
          step: 100,
          unit: '$',
          description: 'Annual amount per person age 18 through 64.',
        },
        {
          name: 'senior_amount',
          label: 'Ages 65+',
          min_value: 0,
          max_value: 24000,
          default_value: 1000,
          step: 100,
          unit: '$',
          description: 'Annual amount per person age 65 or older.',
        },
        ...basicIncomePhaseOutParams(
          'Income-test the payment. Phases out against adjusted gross income (AGI) above the thresholds below. Leave this off for a universal payment.',
        ),
      ],
    },
  ];
}

/** SNAP reform. PolicyEngine-US has no single "scale all SNAP benefits by X%"
 *  lever, so instead of a fake percentage we expose the real SNAP parameters:
 *  eligibility / income basis (gross income limit, net income test) and
 *  generosity / amount (minimum benefit floor, earned-income deduction). Each
 *  defaults to current law, so an untouched selection is a no-op.
 *
 *  These are FEDERAL SNAP rules applied uniformly across states. The dashboard
 *  runs per state, so PE-US still applies each state's own benefit BASELINE —
 *  max allotment (AK/HI higher), the regional standard deduction, and the
 *  DC/MD/NJ minimum-allotment overrides — and these levers overlay on top of it.
 *
 *  Caveats: (1) The gross-limit lever raises the FEDERAL floor
 *  (gov.usda.snap.income.limit.gross, 130% FPG). PE-US ≥1.82x also models
 *  per-state BBCE (gov.hhs.tanf.non_cash.income_limit.gross), and
 *  BBCE-eligible units bypass the federal gross AND net tests via
 *  meets_snap_categorical_eligibility. Binding map (latest dated values):
 *  8 non-BBCE states (AR KS MO MS SD TN UT WY) where both levers fully
 *  bind; 8 BBCE states whose gross limit is still 130% (AL GA ID IN OH OK
 *  SC, plus NY's no-earnings tier — NY is tiered 130/150/200) where the
 *  levers bind through the federal pathway; and the rest at 160-200%
 *  (TX 165) where a lever binds only above the state's BBCE limit — a TX
 *  report at a 150% gross limit is legitimately ~$0 (r=38). The toggle
 *  removes only the FEDERAL net test; six BBCE states (CA HI IN LA ND RI)
 *  run a separate BBCE-path net screen (meets_tanf_non_cash_net_income_
 *  test) the toggle does not touch.
 *  (2) "Remove the net income test" sets gov.contrib.snap.abolish_net_income_test
 *  .in_effect, a structural reform PE-US derives from the parameter — read at
 *  the fixed 2024-01-01 detection instant, hence the date-stamped emission in
 *  reforms.ts. (3) A literal "% benefit increase" would need a new PE-US
 *  max-allotment multiplier (follow-up). */
/** Effective SNAP gross income limit by state (% of FPG, from the pinned
 *  PE-US gov.hhs.tanf.non_cash.income_limit.gross). BBCE states waive the
 *  federal 130% test up to this limit; states not listed are non-BBCE (or
 *  BBCE keeping the 130% cut-off) and sit at the federal 130%. NY is
 *  tiered (130% no earnings / 150% with earnings / 200% with dependent
 *  care or an elderly-disabled member) and gets one slider per tier
 *  (NY_SNAP_TIER_PARAMS); its 150 entry here only anchors legacy
 *  single-slider share links.
 *
 *  Verified against every 2026-2028 instant (the dashboard's analysis
 *  years): one within-window change, AZ 185%→200% on 2026-03-01. Each
 *  seat is the MAX over the year's months — a lower seat would let a
 *  "raise" emit a value below current law for part of the year (an AZ
 *  2026 seat of 185 raised to 190 would cut Mar-Dec from 200) — so AZ is
 *  200 in all three years and the table needs no year dimension. AK's
 *  BBCE adoption (200%) is dated 2025-07-01, before the window. */
export const SNAP_EFFECTIVE_GROSS_LIMIT: Record<string, number> = {
  IA: 160,
  IL: 165,
  NE: 165,
  TX: 165,
  NJ: 185,
  RI: 185,
  VT: 185,
  NY: 150,
  AK: 200, AZ: 200, CA: 200, CO: 200, CT: 200, DC: 200, DE: 200,
  FL: 200, HI: 200, KY: 200, LA: 200, MA: 200, MD: 200, ME: 200,
  MI: 200, MN: 200, MT: 200, NC: 200, ND: 200, NH: 200, NM: 200,
  NV: 200, OR: 200, PA: 200, VA: 200, WA: 200, WI: 200, WV: 200,
};

/** NY's tiered gross limits get one slider per tier. Four legal tiers,
 *  three sliders: dependent care and elderly/disabled are both 200% and
 *  share a single PE-US parameter (income_limit.ny.dependent_care — the
 *  eligibility formula routes both household types through it), so they
 *  cannot move independently. */
const NY_SNAP_TIER_PARAMS: AdjustableParameter[] = [
  {
    name: 'ny_gross_limit_base',
    label: 'Gross limit: no earnings or dependent care (% of poverty line)',
    min_value: 130,
    max_value: 300,
    default_value: 130,
    step: 5,
    unit: '%',
    description:
      'Gross income limit for households without earned income, dependent care expenses, or an elderly-disabled member. {current} (the federal default). Raising it extends NY BBCE to these households.',
  },
  {
    name: 'ny_gross_limit_earned',
    label: 'Gross limit: with earned income',
    min_value: 150,
    max_value: 300,
    default_value: 150,
    step: 5,
    unit: '%',
    description:
      'Gross income limit for households with earned income. {current} under NY BBCE (16-ADM-06). Kept at or above the base tier.',
  },
  {
    name: 'ny_gross_limit_dependent_care',
    label: 'Gross limit: dependent care or elderly-disabled',
    min_value: 200,
    max_value: 300,
    default_value: 200,
    step: 5,
    unit: '%',
    description:
      'Gross income limit for households with out-of-pocket dependent care expenses or an elderly-disabled member. {current} under NY BBCE. Both household types share one limit (also a single parameter in PolicyEngine-US), so they move together. Kept at or above the earned-income tier.',
  },
];

function buildSnapOptions(stateCode?: string): ReformOption[] {
  const st = stateCode?.toUpperCase() ?? '';
  const effectiveLimit = SNAP_EFFECTIVE_GROSS_LIMIT[st] ?? 130;
  const viaBbce = effectiveLimit > 130;
  const grossDescription = viaBbce
    ? `Households with gross monthly income up to this percent of the federal poverty guideline qualify. In {year}, ${st} reaches {param:gross_income_limit} through broad-based categorical eligibility (BBCE), so raising the limit expands eligibility only above that.`
    : `Households with gross monthly income up to this percent of the federal poverty guideline qualify. {current} (the federal limit).`;
  const grossParams: AdjustableParameter[] =
    st === 'NY'
      ? NY_SNAP_TIER_PARAMS
      : [
          {
            name: 'gross_income_limit',
            label: 'Gross income limit (% of poverty line)',
            // Floor at the state's seat: lowering below it would be a silent
            // no-op (BBCE still grants eligibility below the state limit).
            min_value: effectiveLimit,
            max_value: 300,
            default_value: effectiveLimit,
            step: 5,
            unit: '%',
            description: grossDescription,
          },
        ];
  return [
    {
      id: 'snap_reform',
      name: 'SNAP expansion',
      description:
        st === 'NY'
          ? 'Expand SNAP on top of the state baseline: raise the gross income limits (NY sets them by household type — 130% base, 150% with earnings, 200% with dependent care or an elderly-disabled member), drop the net income test, and lift the minimum benefit and earned-income deduction. Each slider starts at the tier’s current value, so untouched sliders change nothing.'
          : "Expand SNAP via federal rules, applied on top of the state's baseline benefits: raise the gross income limit, drop the net income test, and lift the minimum benefit and earned-income deduction. The gross-limit slider starts at the state's current effective limit — the federal 130% or the state's higher BBCE limit — so an untouched slider changes nothing.",
      category: 'snap',
      is_configurable: true,
      adjustable_params: [
        ...grossParams,
        {
          name: 'abolish_net_income_test',
          label: 'Remove the net income test',
          control: 'toggle',
          min_value: 0,
          max_value: 1,
          default_value: 0,
          step: 1,
          unit: '',
          description:
            'Drop the separate net-income eligibility test, so only the gross-income limit applies.',
        },
        {
          name: 'min_benefit',
          label: 'Minimum benefit (% of max allotment)',
          min_value: 0,
          max_value: 100,
          default_value: 8,
          step: 1,
          unit: '%',
          description:
            'Benefit floor for the smallest eligible households, as a share of the maximum allotment. {current}.',
        },
        {
          name: 'earned_income_deduction',
          label: 'Earned-income deduction',
          min_value: 0,
          max_value: 50,
          default_value: 20,
          step: 1,
          unit: '%',
          description:
            'Share of earned income disregarded when computing the benefit (higher = more for working families). {current}.',
        },
      ],
    },
  ];
}

/** Idaho's grocery tax credit: a refundable per-person credit (including
 *  children) offsetting sales tax on groceries, prorated by months the person
 *  is not receiving SNAP and not incarcerated. Only Idaho has one, so every
 *  other state gets no options and no tab. */
function buildGroceryCreditOptions(stateCode: string): ReformOption[] {
  if (stateCode.toUpperCase() !== 'ID') return [];
  return [
    {
      id: 'id_grocery_credit',
      name: 'Idaho Grocery Credit',
      description:
        'Refundable credit per person, including children, offsetting sales tax on groceries ({param:amount} per person in {year}), prorated by months not receiving SNAP. Raise the per-person amount, or restore the seniors (65+) add-on repealed in 2025.',
      category: 'state_grocery_credit',
      is_configurable: true,
      adjustable_params: [
        {
          name: 'amount',
          label: 'Credit per person',
          min_value: 0,
          max_value: 1000,
          default_value: 155,
          step: 5,
          unit: '$',
          description:
            'Annual refundable credit per person, including children. {current}.',
        },
        {
          name: 'restore_aged',
          label: 'Restore the seniors (65+) add-on',
          control: 'toggle',
          min_value: 0,
          max_value: 1,
          default_value: 0,
          step: 1,
          unit: '',
          description:
            'Reinstate the additional amount for filers 65 and over, repealed in 2025 (H.B. 231).',
        },
        {
          name: 'aged_amount',
          label: 'Seniors add-on amount',
          depends_on: 'restore_aged',
          min_value: 0,
          max_value: 500,
          default_value: 20,
          step: 5,
          unit: '$',
          description: 'Additional annual amount per person 65 and over. Was $20 before the 2025 repeal.',
        },
        {
          name: 'aged_age',
          label: 'Seniors add-on age threshold',
          depends_on: 'restore_aged',
          min_value: 50,
          max_value: 80,
          default_value: 65,
          step: 1,
          unit: 'yr',
          description: 'Age at or above which the add-on applies. {current}.',
        },
      ],
    },
  ];
}

function buildFederalOptions(year: number): ReformOption[] {
  return [
    {
      id: 'federal_ctc_expanded',
      name: 'Restore 2021 expanded CTC',
      description:
        '$3,600 for children under 6, $3,000 for ages 6–17, fully refundable.',
      category: 'federal_ctc',
      exclusive_with: ['federal_ctc_custom'],
    },
    {
      id: 'federal_afa',
      name: 'American Family Act',
      description:
        "Sen. Bennet's American Family Act: a fully-refundable CTC of $3,600/child (1.2× for under-6), with a baby bonus in the first month and income phase-out.",
      category: 'federal_ctc',
      exclusive_with: ['federal_ctc_custom'],
    },
    customFederalOption('federal_ctc_custom', year),
    {
      // ID must not end in `_eitc` (that routes to the state-EITC builder).
      id: 'federal_tax_cuts_for_workers',
      name: 'Tax Cuts for Workers Act',
      description:
        'EITC expansion for workers without qualifying children: roughly doubles the maximum credit (to ~$1,500), raises the phase-in and phase-out rates to 15.3%, and broadens age eligibility to 19+ with no upper limit.',
      category: 'federal_eitc',
      exclusive_with: ['federal_eitc_custom'],
    },
    {
      id: 'federal_working_parents_tax_relief',
      name: 'Working Parents Tax Relief Act',
      description:
        "McDonald-Rivet's Working Parents Tax Relief Act boosts the EITC for parents of children under 4, with a higher credit percentage per young child and a larger phase-out threshold.",
      category: 'federal_eitc',
      exclusive_with: ['federal_eitc_custom'],
    },
    customFederalOption('federal_eitc_custom', year),
  ];
}

// ---- Current-law state CTC registry ------------------------------------
//
// Each entry maps a state's existing Child Tax Credit to the PolicyEngine-US
// parameters a user can modify (amount, age, phase-out). `default_value` is
// the current-law value in UI units; `path` is the reform-dict key;
// `divide_by` converts a UI percent to PE-US's /1 rate. Income measures for
// phase-outs are noted per state (AGI / earned income / state taxable income).
//
// IMPORTANT: buildStateCtcReform only emits params the user *changed* from
// `default_value`, so an unchanged selection is a no-op and a slightly stale
// default can never silently create a phantom reform.

interface CtcParam {
  name: string;
  label: string;
  path?: string; // single target path
  paths?: string[]; // multiple target paths set to the same value (e.g. CO's 5 filing statuses)
  default_value: number;
  min_value: number;
  max_value: number;
  step: number;
  unit: string;
  description: string;
  divide_by?: number; // UI percent -> /1 rate when set to 100
  control?: 'toggle'; // render as a checkbox (stored 0/1)
  depends_on?: string; // only render when the named sibling param is truthy
  /** Param belongs to a proposed reform with no current-law counterpart —
   *  report chips show the entered value alone, not a "default → value"
   *  change (e.g. UT's refundable portion: $800 is the proposal's number,
   *  not something current law moves FROM). */
  reform_only?: boolean;
}

interface CtcRegistryEntry {
  name: string;
  description: string;
  params: CtcParam[];
  /** Surface the option greyed-out / non-selectable — wired in PE-US but the
   *  current modelling is too rough to expose as a reform (e.g. NE's Child
   *  Care Tax Credit, whose licensed-care gate PE only approximates). */
  in_development?: boolean;
  /** Selection alone changes policy (e.g. ID's revive flips a contrib
   *  in_effect flag) — never a no-op, chip shows defaults. */
  creates_program?: boolean;
}

const AMT = (
  path: string,
  def: number,
  max = 5000,
): CtcParam => ({
  name: 'amount',
  label: 'Credit amount',
  path,
  default_value: def,
  min_value: 0,
  max_value: max,
  step: 50,
  unit: '$',
  description: 'Maximum credit per eligible child.',
});

const AGE = (
  path: string,
  def: number,
  label = 'Eligible if under age',
  name = 'age',
): CtcParam => ({
  name,
  label,
  path,
  default_value: def,
  // Age 0 would zero out the credit entirely (no child is "under age
  // 0") — a footgun, not an adjustment.
  min_value: 1,
  max_value: 19,
  step: 1,
  unit: 'yr',
  description: 'Age limit for an eligible child.',
});

const DOLLAR = (
  name: string,
  label: string,
  path: string,
  def: number,
  description: string,
  max = 500000,
): CtcParam => ({
  name,
  label,
  path,
  default_value: def,
  min_value: 0,
  max_value: max,
  step: 1000,
  unit: '$',
  description,
});

const RATE = (
  name: string,
  label: string,
  path: string,
  def: number,
  description: string,
): CtcParam => ({
  name,
  label,
  path,
  default_value: def,
  min_value: 0,
  max_value: 100,
  step: 1,
  unit: '%',
  description,
  divide_by: 100,
});

const CTC_REFORMS: Record<string, CtcRegistryEntry> = {
  CA: {
    name: 'California Young Child Tax Credit',
    description:
      'Refundable credit for young children. Phases out against earned income.',
    params: [
      AMT('gov.states.ca.tax.income.credits.young_child.amount', 1189),
      AGE('gov.states.ca.tax.income.credits.young_child.ineligible_age', 6),
      DOLLAR(
        'phaseout_start',
        'Phase-out start (earned income)',
        'gov.states.ca.tax.income.credits.young_child.phase_out.start',
        27425,
        'Earned income at which the credit starts phasing out.',
      ),
      {
        name: 'phaseout_amount',
        label: 'Reduction amount',
        path: 'gov.states.ca.tax.income.credits.young_child.phase_out.amount',
        default_value: 21.71,
        min_value: 0,
        max_value: 100,
        step: 1,
        unit: '$',
        description:
          'Dollars of credit removed per earned-income increment (below) above the phase-out start. {current}.',
      },
      {
        name: 'phaseout_increment',
        label: 'Earned-income increment',
        path: 'gov.states.ca.tax.income.credits.young_child.phase_out.increment',
        default_value: 100,
        min_value: 1,
        max_value: 1000,
        step: 10,
        unit: '$',
        description: 'Earned-income step the reduction applies per. {current}.',
      },
    ],
  },
  DC: {
    name: 'DC Child Tax Credit',
    description:
      'Refundable credit (up to {param:amount} per child in {year}). Phases out against DC taxable income by filing status. The Council repealed the credit and its temporary revival expired in September 2026, so current law pays $0 from 2026; set an amount to model restoring it.',
    params: [
      AMT('gov.states.dc.tax.income.credits.ctc.amount', 1000),
      AGE('gov.states.dc.tax.income.credits.ctc.child.age_threshold', 18),
      DOLLAR('threshold_single', 'Phase-out (single)', 'gov.states.dc.tax.income.credits.ctc.income_threshold.SINGLE', 55000, 'DC taxable income where phase-out begins (single).'),
      DOLLAR('threshold_joint', 'Phase-out (joint)', 'gov.states.dc.tax.income.credits.ctc.income_threshold.JOINT', 70000, 'DC taxable income where phase-out begins (joint).'),
      DOLLAR('threshold_hoh', 'Phase-out (head of household)', 'gov.states.dc.tax.income.credits.ctc.income_threshold.HEAD_OF_HOUSEHOLD', 55000, 'DC taxable income where phase-out begins (HoH).'),
      DOLLAR('threshold_separate', 'Phase-out (separate)', 'gov.states.dc.tax.income.credits.ctc.income_threshold.SEPARATE', 35000, 'DC taxable income where phase-out begins (separate).'),
      DOLLAR('threshold_surviving_spouse', 'Phase-out (surviving spouse)', 'gov.states.dc.tax.income.credits.ctc.income_threshold.SURVIVING_SPOUSE', 55000, 'DC taxable income where phase-out begins (surviving spouse).'),
      {
        name: 'phaseout_amount',
        label: 'Reduction amount',
        path: 'gov.states.dc.tax.income.credits.ctc.phase_out.amount',
        default_value: 50,
        min_value: 0,
        max_value: 500,
        step: 5,
        unit: '$',
        description:
          'Dollars of credit lost per income increment (below) of DC taxable income over the threshold. {current}.',
      },
      {
        name: 'phaseout_increment',
        label: 'Income increment (DC taxable income)',
        path: 'gov.states.dc.tax.income.credits.ctc.phase_out.increment',
        default_value: 1000,
        min_value: 1,
        max_value: 10000,
        step: 100,
        unit: '$',
        description: 'DC taxable income step the reduction applies per. {current}.',
      },
    ],
  },
  GA: {
    name: 'Georgia Child Tax Credit',
    description: 'Non-refundable credit ({param:amount} per child under 6 in {year}). No income phase-out.',
    params: [
      AMT('gov.states.ga.tax.income.credits.ctc.amount', 250, 3000),
      AGE('gov.states.ga.tax.income.credits.ctc.age_threshold', 6),
      {
        name: 'make_refundable',
        label: 'Make the credit refundable',
        control: 'toggle',
        path: '',
        default_value: 0,
        min_value: 0,
        max_value: 1,
        step: 1,
        unit: '',
        description:
          'Pay credit beyond tax owed as a refund, capped per child at the refundable amount below.',
      },
      {
        name: 'refundable_amount',
        label: 'Refundable portion per child',
        path: '',
        default_value: 250,
        min_value: 0,
        max_value: 3000,
        step: 50,
        unit: '$',
        depends_on: 'make_refundable',
        description:
          'Maximum refunded per child beyond tax owed. Defaults to the full current credit ({param:amount}); raise it alongside the credit amount for a fully refundable higher credit.',
      },
    ],
  },
  ID: {
    name: 'Revive the expired Idaho Child Tax Credit',
    // Selection alone re-activates the expired credit (the builder always
    // emits the contrib in_effect flag), so it is effective with every
    // param at its default.
    creates_program: true,
    description:
      "Idaho's $205-per-child nonrefundable credit expired at the end of 2025. Selecting this reform revives it from 2026; optionally adjust the amount or add a refundable portion.",
    params: [
      AMT('gov.states.id.tax.income.credits.ctc.amount', 205, 3000),
      {
        name: 'make_refundable',
        label: 'Make the revived credit refundable',
        control: 'toggle',
        path: '',
        default_value: 0,
        min_value: 0,
        max_value: 1,
        step: 1,
        unit: '',
        description:
          'Pay the full credit amount as a refund when it exceeds tax owed.',
      },
    ],
  },
  RI: {
    name: 'Rhode Island Child Tax Credit',
    description:
      'Refundable credit of $330 per child age 18 or under, enacted for 2027 (R.I. H 7127). It has no effect before 2027, so set the analysis year to 2027 or later to model it. Phases out above AGI thresholds that vary by filing status.',
    params: [
      AMT('gov.states.ri.tax.income.credits.ctc.amount', 330, 3000),
      AGE('gov.states.ri.tax.income.credits.ctc.age_limit', 18, 'Eligible if age or under'),
      DOLLAR('threshold_single', 'Phase-out start (single)', 'gov.states.ri.tax.income.credits.ctc.phase_out.threshold.SINGLE', 88500, 'RI AGI where the credit starts phasing out for single filers (takes effect 2027).', 400000),
      DOLLAR('threshold_joint', 'Phase-out start (joint)', 'gov.states.ri.tax.income.credits.ctc.phase_out.threshold.JOINT', 110640, 'RI AGI where the credit starts phasing out for joint filers (takes effect 2027).', 400000),
      DOLLAR('threshold_hoh', 'Phase-out start (head of household)', 'gov.states.ri.tax.income.credits.ctc.phase_out.threshold.HEAD_OF_HOUSEHOLD', 88500, 'RI AGI where the credit starts phasing out for heads of household (takes effect 2027).', 400000),
      DOLLAR('threshold_separate', 'Phase-out start (separate)', 'gov.states.ri.tax.income.credits.ctc.phase_out.threshold.SEPARATE', 88500, 'RI AGI where the credit starts phasing out for married-filing-separately (takes effect 2027).', 400000),
      DOLLAR('threshold_surviving_spouse', 'Phase-out start (surviving spouse)', 'gov.states.ri.tax.income.credits.ctc.phase_out.threshold.SURVIVING_SPOUSE', 88500, 'RI AGI where the credit starts phasing out for surviving spouses (takes effect 2027).', 400000),
      RATE('phaseout_rate', 'Phase-out rate', 'gov.states.ri.tax.income.credits.ctc.phase_out.rate', 20, 'Share of the credit removed for each income increment above the threshold. {current}.'),
      {
        name: 'phaseout_increment',
        label: 'Phase-out income increment',
        paths: [
          'gov.states.ri.tax.income.credits.ctc.phase_out.increment.SINGLE',
          'gov.states.ri.tax.income.credits.ctc.phase_out.increment.SEPARATE',
          'gov.states.ri.tax.income.credits.ctc.phase_out.increment.HEAD_OF_HOUSEHOLD',
          'gov.states.ri.tax.income.credits.ctc.phase_out.increment.JOINT',
          'gov.states.ri.tax.income.credits.ctc.phase_out.increment.SURVIVING_SPOUSE',
        ],
        default_value: 2875,
        min_value: 500,
        max_value: 20000,
        step: 500,
        unit: '$',
        description:
          'AGI increment the phase-out rate applies per (takes effect 2027). Current law varies by filing status ({param:phaseout_increment} for single filers in {year}); changing this sets the same increment for all statuses.',
      },
    ],
  },
  IL: {
    name: 'Illinois Child Tax Credit',
    description:
      'Refundable credit set as a percentage of the state EITC, for filers with an eligible child.',
    params: [
      RATE('rate', 'Credit (% of state EITC)', 'gov.states.il.tax.income.credits.ctc.rate', 40, 'Credit as a percentage of the Illinois EITC.'),
      AGE('gov.states.il.tax.income.credits.ctc.age_limit', 12),
    ],
  },
  MA: {
    name: 'Massachusetts Child and Family Tax Credit',
    description:
      'Refundable credit per eligible individual (child under 13, dependent 65 or older, disabled dependent, or disabled spouse); no cap on the number of eligible individuals. Married-filing-separately filers cannot claim it.',
    params: [
      {
        name: 'amount',
        label: 'Credit amount per dependent',
        path: 'gov.states.ma.tax.income.credits.child_and_family.amount',
        default_value: 440,
        min_value: 0,
        max_value: 5000,
        step: 10,
        unit: '$',
        description: 'Refundable credit per qualifying dependent. {current}.',
      },
      AGE(
        'gov.states.ma.tax.income.credits.child_and_family.child_age_limit',
        13,
        'Child eligible if under age',
      ),
    ],
  },
  MD: {
    name: 'Maryland Child Tax Credit',
    description:
      'Refundable credit ({param:amount} per child in {year}). Phases out against federal AGI.',
    params: [
      AMT('gov.states.md.tax.income.credits.ctc.amount', 500),
      AGE('gov.states.md.tax.income.credits.ctc.age_threshold.main', 6),
      AGE('gov.states.md.tax.income.credits.ctc.age_threshold.disabled', 17, 'Disabled child age limit', 'age_disabled'),
      DOLLAR('phaseout_threshold', 'Phase-out start (AGI)', 'gov.states.md.tax.income.credits.ctc.phase_out.threshold', 15000, 'Federal AGI where the credit starts phasing out.', 100000),
      {
        name: 'phaseout_rate',
        label: 'Reduction amount',
        path: 'gov.states.md.tax.income.credits.ctc.phase_out.rate',
        default_value: 50,
        min_value: 0,
        max_value: 500,
        step: 5,
        unit: '$',
        description: 'Dollars of credit lost per AGI increment (below) over the threshold.',
      },
      {
        name: 'phaseout_increment',
        label: 'AGI increment',
        path: 'gov.states.md.tax.income.credits.ctc.phase_out.increment',
        default_value: 1000,
        min_value: 1,
        max_value: 10000,
        step: 100,
        unit: '$',
        description: 'AGI step the reduction applies per. {current}.',
      },
      DOLLAR('phaseout_max_agi', 'Phase-out ends (AGI)', 'gov.states.md.tax.income.credits.ctc.phase_out.max_agi', 24001, 'Federal AGI at/above which the phased-out credit reaches $0 (2025+). {current}.', 100000),
    ],
  },
  ME: {
    name: 'Maine Dependent Exemption Tax Credit',
    description:
      "Maine's Child Tax Credit (officially the Dependent Exemption Tax Credit): {param:amount} per dependent in {year} (indexed), and {param:young_child_multiplier} that for children under 6 (young-child boost new in 2025), phasing out above income thresholds that vary by filing status.",
    params: [
      {
        name: 'amount',
        label: 'Credit amount per dependent',
        path: 'gov.states.me.tax.income.credits.dependent_exemption.amount',
        default_value: 305,
        min_value: 0,
        max_value: 3000,
        step: 5,
        unit: '$',
        description: 'Base credit per dependent (before the young-child multiplier). {current}.',
      },
      {
        name: 'young_child_multiplier',
        label: 'Young child multiplier (under 6)',
        path: 'gov.states.me.tax.income.credits.dependent_exemption.multiplier[0].amount',
        default_value: 2,
        min_value: 1,
        max_value: 4,
        step: 1,
        unit: 'x',
        description: 'Multiplier on the credit for children under 6. {current}, new in 2025; set to 1 to remove the young-child boost.',
      },
      AGE('gov.states.me.tax.income.credits.dependent_exemption.multiplier[1].threshold', 6, 'Young-child boost applies under age', 'young_child_age'),
      {
        name: 'phaseout_start',
        label: 'Phase-out start (AGI)',
        paths: [
          'gov.states.me.tax.income.credits.dependent_exemption.phase_out.start.SINGLE',
          'gov.states.me.tax.income.credits.dependent_exemption.phase_out.start.SEPARATE',
          'gov.states.me.tax.income.credits.dependent_exemption.phase_out.start.HEAD_OF_HOUSEHOLD',
          'gov.states.me.tax.income.credits.dependent_exemption.phase_out.start.JOINT',
          'gov.states.me.tax.income.credits.dependent_exemption.phase_out.start.SURVIVING_SPOUSE',
        ],
        default_value: 102266,
        min_value: 0,
        max_value: 400000,
        step: 5000,
        unit: '$',
        description: 'AGI where the credit starts phasing out. Current law varies by filing status ({param:phaseout_start} for single filers in {year}); changing this sets the same threshold for all statuses.',
      },
      {
        name: 'phaseout_step',
        label: 'Reduction amount',
        path: 'gov.states.me.tax.income.credits.dependent_exemption.phase_out.step',
        default_value: 20,
        min_value: 0,
        max_value: 200,
        step: 5,
        unit: '$',
        description: 'Dollars of credit lost per AGI increment (below) above the threshold. {current}.',
      },
      {
        name: 'phaseout_increment',
        label: 'AGI increment',
        path: 'gov.states.me.tax.income.credits.dependent_exemption.phase_out.increment',
        default_value: 500,
        min_value: 1,
        max_value: 5000,
        step: 100,
        unit: '$',
        description: 'AGI step the reduction applies per. {current}.',
      },
    ],
  },
  MN: {
    name: 'Minnesota Child Tax Credit',
    description:
      'Refundable credit ({param:amount} per child in {year}, indexed to inflation). Phases out against the larger of earned income or AGI.',
    params: [
      AMT('gov.states.mn.tax.income.credits.cwfc.ctc.amount', 1750, 6000),
      AGE('gov.states.mn.tax.income.credits.cwfc.ctc.age_limit', 18),
      DOLLAR('threshold_joint', 'Phase-out start (joint)', 'gov.states.mn.tax.income.credits.cwfc.phase_out.threshold.joint', 37910, 'Income where phase-out begins (joint).'),
      DOLLAR('threshold_other', 'Phase-out start (non-joint)', 'gov.states.mn.tax.income.credits.cwfc.phase_out.threshold.other', 31950, 'Income where phase-out begins (non-joint).'),
    ],
  },
  OR: {
    name: 'Oregon Child Tax Credit',
    description:
      'Refundable credit ({param:amount} per child in {year}, ages 0–5 only; Oregon excludes children at or above the age below). Phases out against Oregon AGI.',
    params: [
      AMT('gov.states.or.tax.income.credits.ctc.amount', 1050, 6000),
      AGE('gov.states.or.tax.income.credits.ctc.ineligible_age', 6, 'Ineligible at/above age'),
      {
        name: 'child_limit',
        label: 'Max children',
        path: 'gov.states.or.tax.income.credits.ctc.child_limit',
        default_value: 5,
        min_value: 1,
        max_value: 12,
        step: 1,
        unit: '',
        description: 'Maximum number of children the credit covers.',
      },
      DOLLAR('phaseout_start', 'Phase-out start (OR AGI)', 'gov.states.or.tax.income.credits.ctc.reduction.start', 27250, 'Oregon AGI where the credit starts phasing out (ORS 315.273(5)). {current}.', 200000),
      DOLLAR('phaseout_width', 'Phase-out width', 'gov.states.or.tax.income.credits.ctc.reduction.width', 5000, 'Income range over which the credit phases to $0.', 100000),
    ],
  },
  OK: {
    name: 'Oklahoma Child Tax Credit',
    description:
      'Nonrefundable credit worth a percentage of the greater of the federal Child Tax Credit or the federal Child and Dependent Care Credit, for filers below the state income limit.',
    params: [
      RATE('rate', 'Credit (% of federal CTC/CDCC)', 'gov.states.ok.tax.income.credits.child.ctc_fraction', 5, 'Percentage of the greater of the federal CTC or CDCC. {current}.'),
      {
        name: 'make_refundable',
        label: 'Make the credit refundable',
        control: 'toggle',
        path: '',
        default_value: 0,
        min_value: 0,
        max_value: 1,
        step: 1,
        unit: '',
        description:
          'Pay the full credit as a refund when it exceeds tax owed. Under 68 O.S. § 2357 the credit cannot exceed tax liability, which strands most of its value for low-income families.',
      },
    ],
  },
  UT: {
    name: 'Utah Child Tax Credit',
    description:
      'Non-refundable credit ({param:amount} per child in {year}). Phases out by filing status against state AGI plus tax-exempt interest. (Age eligibility is a fixed band and is not adjustable here.)',
    params: [
      AMT('gov.states.ut.tax.income.credits.ctc.amount', 1000),
      DOLLAR('threshold_single', 'Phase-out (single)', 'gov.states.ut.tax.income.credits.ctc.reduction.start.SINGLE', 43000, 'Income where phase-out begins (single).'),
      DOLLAR('threshold_hoh', 'Phase-out (head of household)', 'gov.states.ut.tax.income.credits.ctc.reduction.start.HEAD_OF_HOUSEHOLD', 43000, 'Income where phase-out begins (HoH).'),
      DOLLAR('threshold_joint', 'Phase-out (joint)', 'gov.states.ut.tax.income.credits.ctc.reduction.start.JOINT', 54000, 'Income where phase-out begins (joint).'),
      DOLLAR('threshold_surviving_spouse', 'Phase-out (surviving spouse)', 'gov.states.ut.tax.income.credits.ctc.reduction.start.SURVIVING_SPOUSE', 54000, 'Income where phase-out begins (surviving spouse).'),
      DOLLAR('threshold_separate', 'Phase-out (separate)', 'gov.states.ut.tax.income.credits.ctc.reduction.start.SEPARATE', 27000, 'Income where phase-out begins (separate).'),
      RATE('phaseout_rate', 'Phase-out rate', 'gov.states.ut.tax.income.credits.ctc.reduction.rate', 10, 'Share of income above the threshold that reduces the credit.'),
      {
        name: 'make_refundable',
        label: 'Make the credit (partially) refundable',
        control: 'toggle',
        path: '',
        default_value: 0,
        min_value: 0,
        max_value: 1,
        step: 1,
        unit: '',
        description:
          "Apply a proposed restructure of Utah Code 59-10-1047 (a proposal, not enacted law): the credit amount above per child with higher phase-out starts (single $49k / joint $98k / separate $30.5k) and a refundable portion per child (below). While on, the reform's own thresholds replace the phase-out inputs above; the phase-out rate still applies.",
      },
      {
        name: 'refundable_amount',
        label: 'Refundable portion per child',
        path: '',
        default_value: 500,
        min_value: 0,
        max_value: 5000,
        step: 50,
        unit: '$',
        depends_on: 'make_refundable',
        reform_only: true,
        description:
          'Maximum refunded per child beyond tax owed ($800 under the 2026 proposal). Set it equal to the credit amount for a fully refundable credit, or 0 for nonrefundable. Raising it above the credit amount raises the credit to match.',
      },
    ],
  },
  VT: {
    name: 'Vermont Child Tax Credit',
    description:
      'Refundable credit ({param:amount} per child in {year}, ages 0–6). Phases out against AGI above {param:phaseout_start}.',
    params: [
      AMT('gov.states.vt.tax.income.credits.ctc.amount', 1000),
      AGE('gov.states.vt.tax.income.credits.ctc.age_limit', 6, 'Eligible if age at most'),
      DOLLAR('phaseout_start', 'Phase-out start (AGI)', 'gov.states.vt.tax.income.credits.ctc.reduction.start', 125000, 'AGI where the credit starts phasing out.'),
      {
        name: 'phaseout_amount',
        label: 'Reduction amount',
        path: 'gov.states.vt.tax.income.credits.ctc.reduction.amount',
        default_value: 20,
        min_value: 0,
        max_value: 500,
        step: 5,
        unit: '$',
        description: 'Dollars of credit lost per AGI increment (below) over the threshold.',
      },
      {
        name: 'phaseout_increment',
        label: 'AGI increment',
        path: 'gov.states.vt.tax.income.credits.ctc.reduction.increment',
        default_value: 1000,
        min_value: 1,
        max_value: 10000,
        step: 100,
        unit: '$',
        description: 'AGI step the reduction applies per. {current}.',
      },
    ],
  },
  // --- Income-bracketed-amount states (amount is a per-income-tier scale).
  // We expose each tier's dollar amount; the income thresholds stay fixed.
  CO: {
    name: 'Colorado Child Tax Credit',
    description:
      'Refundable credit for children under 6, paid as a per-child amount that steps down with federal AGI (same tier amounts across filing statuses; income thresholds differ). Edit each tier amount.',
    params: [
      coTier(0, 1200, 'Tier 1 amount (lowest AGI)'),
      coTier(1, 600, 'Tier 2 amount (middle AGI)'),
      coTier(2, 200, 'Tier 3 amount (upper AGI)'),
      coThreshold(1, 26000, 'Tier 2 income threshold (single filer)'),
      coThreshold(2, 51000, 'Tier 3 income threshold (single filer)'),
      coThreshold(3, 77000, 'Credit ends (single filer income threshold)'),
      AGE('gov.states.co.tax.income.credits.ctc.age_threshold', 6),
    ],
  },
  NJ: {
    name: 'New Jersey Child Tax Credit',
    description:
      'Refundable credit for children under 6, stepping down with NJ taxable income across six brackets. Tier amounts reflect the 25% increase P.L.2026 c.26 enacted for TY2026-2028. Edit each tier amount and the income thresholds between tiers.',
    params: [
      bracketAmt('gov.states.nj.tax.income.credits.ctc.amount', 0, 1250, 'Tier 1 amount (lowest income)'),
      DOLLAR('threshold2', 'Tier 2 income threshold', 'gov.states.nj.tax.income.credits.ctc.amount[1].threshold', 30000, 'NJ taxable income where the credit steps down to the tier-2 amount.', 200000),
      bracketAmt('gov.states.nj.tax.income.credits.ctc.amount', 1, 1000, 'Tier 2 amount'),
      DOLLAR('threshold3', 'Tier 3 income threshold', 'gov.states.nj.tax.income.credits.ctc.amount[2].threshold', 40000, 'NJ taxable income where the credit steps down to the tier-3 amount.', 200000),
      bracketAmt('gov.states.nj.tax.income.credits.ctc.amount', 2, 750, 'Tier 3 amount'),
      DOLLAR('threshold4', 'Tier 4 income threshold', 'gov.states.nj.tax.income.credits.ctc.amount[3].threshold', 50000, 'NJ taxable income where the credit steps down to the tier-4 amount.', 200000),
      bracketAmt('gov.states.nj.tax.income.credits.ctc.amount', 3, 500, 'Tier 4 amount'),
      DOLLAR('threshold5', 'Tier 5 income threshold', 'gov.states.nj.tax.income.credits.ctc.amount[4].threshold', 60000, 'NJ taxable income where the credit steps down to the tier-5 amount.', 200000),
      bracketAmt('gov.states.nj.tax.income.credits.ctc.amount', 4, 250, 'Tier 5 amount'),
      DOLLAR('threshold6', 'Top tier income threshold', 'gov.states.nj.tax.income.credits.ctc.amount[5].threshold', 80000, 'NJ taxable income at/above which the top-tier amount applies.', 200000),
      bracketAmt('gov.states.nj.tax.income.credits.ctc.amount', 5, 0, 'Top tier amount (highest income)'),
      AGE('gov.states.nj.tax.income.credits.ctc.age_limit', 6),
    ],
  },
  NM: {
    name: 'New Mexico Child Income Tax Credit',
    description:
      'Refundable credit for all qualifying children, stepping down with federal AGI (from {param:tier1} per child in {year}, indexed). Edit each tier amount.',
    params: [
      bracketAmt('gov.states.nm.tax.income.credits.ctc.amount', 0, 637, 'Tier 1 amount (lowest AGI)', 2000),
      bracketAmt('gov.states.nm.tax.income.credits.ctc.amount', 1, 424, 'Tier 2 amount', 2000),
      bracketAmt('gov.states.nm.tax.income.credits.ctc.amount', 2, 212, 'Tier 3 amount', 2000),
      bracketAmt('gov.states.nm.tax.income.credits.ctc.amount', 3, 106, 'Tier 4 amount', 2000),
      bracketAmt('gov.states.nm.tax.income.credits.ctc.amount', 4, 79, 'Tier 5 amount', 2000),
      bracketAmt('gov.states.nm.tax.income.credits.ctc.amount', 5, 53, 'Tier 6 amount', 2000),
      bracketAmt('gov.states.nm.tax.income.credits.ctc.amount', 6, 26, 'Tier 7 amount (highest AGI)', 2000),
      DOLLAR('threshold1', 'Tier 2 income threshold', 'gov.states.nm.tax.income.credits.ctc.amount[1].threshold', 25000, 'Federal AGI where the credit steps down to the second tier.', 500000),
      DOLLAR('threshold2', 'Tier 3 income threshold', 'gov.states.nm.tax.income.credits.ctc.amount[2].threshold', 50000, 'Federal AGI where the credit steps down to the third tier.', 500000),
      DOLLAR('threshold3', 'Tier 4 income threshold', 'gov.states.nm.tax.income.credits.ctc.amount[3].threshold', 75001, 'Federal AGI where the credit steps down to the fourth tier.', 500000),
      DOLLAR('threshold4', 'Tier 5 income threshold', 'gov.states.nm.tax.income.credits.ctc.amount[4].threshold', 100000, 'Federal AGI where the credit steps down to the fifth tier.', 500000),
      DOLLAR('threshold5', 'Tier 6 income threshold', 'gov.states.nm.tax.income.credits.ctc.amount[5].threshold', 200000, 'Federal AGI where the credit steps down to the sixth tier.', 500000),
      DOLLAR('threshold6', 'Top tier income threshold', 'gov.states.nm.tax.income.credits.ctc.amount[6].threshold', 350000, 'Federal AGI at/above which the lowest tier applies.', 500000),
    ],
  },
  // --- New York: handled specially (year-aware) by buildNyCtcReform.
  NY: {
    name: 'New York Empire State Child Credit',
    description:
      'Current (2025–2027) structure pays by child age and phases out by filing status. After 2027 it reverts to the regular 33%-of-federal credit unless you extend it below.',
    params: [
      {
        name: 'extend',
        label: 'Extend the 2025–2027 credit beyond 2027',
        control: 'toggle',
        default_value: 0,
        min_value: 0,
        max_value: 1,
        step: 1,
        unit: '',
        description:
          'For analysis years 2028+, keep the current age-based credit in effect instead of reverting to the regular (33% of federal) credit. No effect for 2026–2027.',
      },
      DOLLAR('young_amount', 'Amount (ages 0–3)', '', 1000, 'Credit per child under age 4.', 5000),
      DOLLAR('older_amount', 'Amount (ages 4–16)', '', 500, 'Credit per child age 4–16.', 5000),
      DOLLAR('threshold_single', 'Phase-out (single)', '', 75000, 'Federal AGI where phase-out begins (single).'),
      DOLLAR('threshold_joint', 'Phase-out (joint)', '', 110000, 'Federal AGI where phase-out begins (joint).'),
      DOLLAR('threshold_hoh', 'Phase-out (head of household)', '', 75000, 'Federal AGI where phase-out begins (HoH).'),
      DOLLAR('threshold_separate', 'Phase-out (separate)', '', 55000, 'Federal AGI where phase-out begins (separate).'),
      DOLLAR('threshold_surviving_spouse', 'Phase-out (surviving spouse)', '', 110000, 'Federal AGI where phase-out begins (surviving spouse).'),
      {
        name: 'rate',
        label: 'Phase-out rate',
        default_value: 16.5,
        min_value: 0,
        max_value: 100,
        step: 0.5,
        unit: '%',
        description: 'Percent of each $1,000 of AGI over the threshold that reduces the credit.',
      },
    ],
  },
};

// ---- Colorado Family Affordability Credit (HB24-1311) ---------------------
// A SECOND Colorado credit alongside the CO CTC — and the larger of the two:
// a refundable per-child amount ($3,273 base for children under 6, 75% of
// that for ages 6-16), phased down 6.875% per $5,000 of AGI above a
// filing-status threshold. The credit is paid only when Colorado's revenue
// trigger is met (C.R.S. 39-22-130(6)(f)); it isn't for 2026, and PE-US sets
// the base amount to $0 from 2026 (Legislative Council Staff R26-322 projects
// the trigger unmet in 2027 and 2028 too). Raising the base amount models
// funding the credit. Wired as its own option (`co_fac`) so CO analyses
// don't silently omit the credit in years it pays.
const FAC = 'gov.states.co.tax.income.credits.family_affordability';
const CO_FAC_PARAMS: CtcParam[] = [
  {
    name: 'amount',
    label: 'Base amount per child (under 6)',
    path: `${FAC}.amount`,
    default_value: 3273,
    min_value: 0,
    max_value: 8000,
    step: 50,
    unit: '$',
    description:
      'Per-child base amount for children under 6. {current}. Colorado pays the credit only in years when its revenue trigger is met (C.R.S. 39-22-130(6)); in other years the amount is zero.',
  },
  {
    name: 'older_child_share',
    label: 'Older-child share (ages 6–16)',
    path: `${FAC}.age_multiplier[1].amount`,
    default_value: 75,
    min_value: 0,
    max_value: 100,
    step: 5,
    unit: '%',
    divide_by: 100,
    description:
      'Share of the base amount paid per child aged 6–16. {current}.',
  },
  {
    name: 'young_child_age',
    label: 'Full amount applies under age',
    path: `${FAC}.age_multiplier[1].threshold`,
    default_value: 6,
    min_value: 1,
    max_value: 17,
    step: 1,
    unit: 'years',
    description:
      'Children under this age receive the full base amount; older children get the older-child share.',
  },
  {
    name: 'max_child_age',
    label: 'Credit ends at age',
    path: `${FAC}.age_multiplier[2].threshold`,
    default_value: 17,
    min_value: 6,
    max_value: 19,
    step: 1,
    unit: 'years',
    description: 'Children this age or older receive nothing. {current}.',
  },
  {
    name: 'phaseout_start',
    label: 'Phase-down start (AGI, single filer)',
    paths: [
      `${FAC}.reduction.threshold.SINGLE`,
      `${FAC}.reduction.threshold.SEPARATE`,
      `${FAC}.reduction.threshold.HEAD_OF_HOUSEHOLD`,
      `${FAC}.reduction.threshold.SURVIVING_SPOUSE`,
      `${FAC}.reduction.threshold.JOINT`,
    ],
    default_value: 16000,
    min_value: 0,
    max_value: 150000,
    step: 1000,
    unit: '$',
    description:
      'AGI where the credit starts phasing down (single filer; joint filers keep their statutory $10k-higher threshold).',
  },
  {
    name: 'phaseout_rate',
    label: 'Phase-down rate per increment',
    path: `${FAC}.reduction.rate`,
    default_value: 6.875,
    min_value: 0,
    max_value: 50,
    step: 0.125,
    unit: '%',
    divide_by: 100,
    description:
      'Percent of the credit lost per income increment above the threshold. {current}.',
  },
  {
    name: 'phaseout_increment',
    label: 'Phase-down income increment',
    path: `${FAC}.reduction.increment`,
    default_value: 5000,
    min_value: 500,
    max_value: 25000,
    step: 500,
    unit: '$',
    description:
      'Income step size for the phase-down. {current} of AGI per reduction step.',
  },
];

/** PolicyEngine-US reform dict for the CO Family Affordability Credit.
 *  Same anchored-emission contract as the CTC builders. */
export function buildCoFacReform(
  paramValues?: Record<string, number>,
  year = 2026,
): Record<string, number> {
  return emitAnchoredParams('co_fac', CO_FAC_PARAMS, paramValues, year);
}

// Colorado tier amount, applied to all five filing-status scales at once.
function coTier(idx: number, def: number, label: string): CtcParam {
  const statuses = ['single', 'joint', 'head_of_household', 'separate', 'surviving_spouse'];
  return {
    name: `tier${idx + 1}`,
    label,
    paths: statuses.map(
      (s) => `gov.states.co.tax.income.credits.ctc.amount.${s}[${idx}].amount`,
    ),
    default_value: def,
    min_value: 0,
    max_value: 3000,
    step: 50,
    unit: '$',
    description: 'Per-child credit for this income tier (all filing statuses).',
  };
}

// Colorado tier income threshold (AGI cutoff between tiers), applied to all
// five filing-status scales at once. Current law's cutoffs differ by filing
// status (single shown as the default); editing sets the same cutoff for all.
function coThreshold(idx: number, def: number, label: string): CtcParam {
  const statuses = ['single', 'joint', 'head_of_household', 'separate', 'surviving_spouse'];
  return {
    name: `threshold${idx}`,
    label,
    paths: statuses.map(
      (s) => `gov.states.co.tax.income.credits.ctc.amount.${s}[${idx}].threshold`,
    ),
    default_value: def,
    min_value: 0,
    max_value: 200000,
    step: 1000,
    unit: '$',
    description:
      'Federal AGI where the per-child credit steps down to the next tier. Current law varies by filing status (single shown); editing sets the same cutoff for all statuses.',
  };
}

// A single bracket-scale amount (e.g. ``...amount[2].amount``).
function bracketAmt(
  scalePath: string,
  idx: number,
  def: number,
  label: string,
  max = 3000,
): CtcParam {
  return {
    name: `tier${idx + 1}`,
    label,
    path: `${scalePath}[${idx}].amount`,
    default_value: def,
    min_value: 0,
    max_value: max,
    step: 50,
    unit: '$',
    description: 'Per-child credit for this income tier.',
  };
}

function nyAgeParams(): AdjustableParameter[] {
  return [
    { name: 'young_amount', label: 'Amount (ages 0–3)', min_value: 0, max_value: 5000, default_value: 1000, step: 50, unit: '$', description: 'Credit per child under age 4.' },
    { name: 'older_amount', label: 'Amount (ages 4–16)', min_value: 0, max_value: 5000, default_value: 500, step: 50, unit: '$', description: 'Credit per child age 4–16.' },
    { name: 'split_age', label: 'Older tier starts at age', min_value: 1, max_value: 18, default_value: 4, step: 1, unit: 'yr', description: 'Children under this age get the ages 0–3 amount; from this age up to the eligibility cap they get the ages 4–16 amount.' },
    { name: 'max_age', label: 'Ineligible at age', min_value: 1, max_value: 19, default_value: 17, step: 1, unit: 'yr', description: 'Children this age or older receive no credit.' },
    { name: 'threshold_single', label: 'Phase-out (single)', min_value: 0, max_value: 500000, default_value: 75000, step: 1000, unit: '$', description: 'Federal AGI where phase-out begins (single).' },
    { name: 'threshold_joint', label: 'Phase-out (joint)', min_value: 0, max_value: 500000, default_value: 110000, step: 1000, unit: '$', description: 'Federal AGI where phase-out begins (joint).' },
    { name: 'threshold_hoh', label: 'Phase-out (head of household)', min_value: 0, max_value: 500000, default_value: 75000, step: 1000, unit: '$', description: 'Federal AGI where phase-out begins (HoH).' },
    { name: 'threshold_separate', label: 'Phase-out (separate)', min_value: 0, max_value: 500000, default_value: 55000, step: 1000, unit: '$', description: 'Federal AGI where phase-out begins (separate).' },
    { name: 'threshold_surviving_spouse', label: 'Phase-out (surviving spouse)', min_value: 0, max_value: 500000, default_value: 75000, step: 1000, unit: '$', description: 'Federal AGI where phase-out begins (surviving spouse). The enacted S.3009-C groups surviving spouses with single and head of household filers. {current}.' },
    { name: 'rate', label: 'Reduction per increment', min_value: 0, max_value: 500, default_value: 16.5, step: 0.5, unit: '$', description: 'Dollars of credit lost for each AGI increment over the threshold (increments are rounded up).' },
    { name: 'increment', label: 'AGI increment size', min_value: 1, max_value: 20000, default_value: 1000, step: 100, unit: '$', description: 'Income step the phase-out counts: the credit drops by the reduction amount for each increment of AGI over the threshold.' },
  ];
}

/** NY inputs depend on the analysis year: 2026-2027 shows the age-based
 *  (current-law) format; 2028+ shows the regular 33%-of-federal format by
 *  default, switching to the age-based format when "extend" is on. */
function nyCtcParams(year: number): AdjustableParameter[] {
  const age = nyAgeParams();
  if (year <= 2027) return age;
  const oldFormat: AdjustableParameter[] = [
    { name: 'percent', label: 'Credit (% of federal CTC)', min_value: 0, max_value: 100, default_value: 33, step: 1, unit: '%', description: 'Share of the federal CTC paid as the regular Empire State Child Credit.', depends_on_off: 'extend' },
    { name: 'minimum', label: 'Minimum per child', min_value: 0, max_value: 2000, default_value: 100, step: 25, unit: '$', description: 'Minimum regular credit per qualifying child below the federal phase-out.', depends_on_off: 'extend' },
  ];
  const extended = age.map((p) => ({ ...p, depends_on: 'extend' }));
  return [
    { name: 'extend', label: 'Extend the 2025–2027 credit beyond 2027', control: 'toggle', min_value: 0, max_value: 1, default_value: 0, step: 1, unit: '', description: 'Keep the age-based credit in effect this year instead of reverting to the regular (33% of federal) credit.' },
    ...oldFormat,
    ...extended,
  ];
}

/** Reform options for the selected state's current-law CTC (one card with
 *  its modifiable parameters), or [] if the state has no wired CTC. */
/** Map a registry param list to year-aware adjustable params. */
function anchoredAdjustableParams(
  optionId: string,
  params: readonly CtcParam[],
  year: number,
): AdjustableParameter[] {
  return params.map((p) => ({
    name: p.name,
    label: p.label,
    min_value: p.min_value,
    max_value: p.max_value,
    default_value: currentLawDefault(optionId, p.name, year, p.default_value),
    step: p.step,
    unit: p.unit,
    description: p.description,
    ...(p.control ? { control: p.control } : {}),
    ...(p.depends_on ? { depends_on: p.depends_on } : {}),
    ...(p.reform_only ? { reform_only: true } : {}),
  }));
}

export function buildStateCtcOptions(
  stateCode: string,
  year = 2026,
): ReformOption[] {
  const code = stateCode.toUpperCase();
  const entry = CTC_REFORMS[code];
  if (!entry) return [];
  // RI's CTC begins TY2027 and the editor has no enactment lever, so a 2026
  // amount edit would be structurally inert — offer it for 2027+ only.
  if (code === 'RI' && year < 2027) return [];
  const optionId = `${code.toLowerCase()}_ctc`;
  const adjustable_params: AdjustableParameter[] =
    code === 'NY'
      ? nyCtcParams(year)
      : anchoredAdjustableParams(optionId, entry.params, year);
  const options: ReformOption[] = [
    {
      id: `${stateCode.toLowerCase()}_ctc`,
      name: entry.name,
      description: entry.description,
      category: 'state_ctc',
      is_configurable: !entry.in_development,
      ...(entry.in_development ? { in_development: true } : {}),
      ...(entry.creates_program ? { creates_program: true } : {}),
      adjustable_params,
    },
  ];
  if (code === 'CO') {
    options.push({
      id: 'co_fac',
      name: 'Colorado Family Affordability Credit',
      description:
        "Colorado's second, larger child credit (HB24-1311): a refundable per-child amount for children under 17, paying the full base for children under 6 and 75% of it for ages 6–16, phasing down with AGI. Colorado pays it only when its revenue trigger is met, which it isn't for 2026, so the current-law base amount is $0 from 2026; set a base amount to model funding it.",
      category: 'state_ctc',
      is_configurable: true,
      adjustable_params: anchoredAdjustableParams('co_fac', CO_FAC_PARAMS, year),
    });
  }
  return options;
}

/** PolicyEngine-US reform dict for a state's CTC. Emits ONLY parameters the
 *  user changed from current law, so an unmodified selection is a no-op.
 *  NY is handled specially (year-aware) because its current structure
 *  reverts after 2027. */
export function buildStateCtcReform(
  stateCode: string,
  paramValues?: Record<string, number>,
  year = 2026,
): Record<string, number | boolean> {
  const code = stateCode.toUpperCase();
  if (code === 'NY') return buildNyCtcReform(paramValues, year);
  if (code === 'UT') return buildUtCtcReform(paramValues, year);
  if (code === 'GA') return buildGaCtcReform(paramValues, year);
  if (code === 'ID') return buildIdCtcReform(paramValues, year);
  if (code === 'OK') return buildOkCtcReform(paramValues, year);
  const entry = CTC_REFORMS[code];
  if (!entry) return {};
  return emitAnchoredParams(
    `${code.toLowerCase()}_ctc`,
    entry.params,
    paramValues,
    year,
  );
}

/** New York Empire State Child Credit. The 2025-2027 age-based structure
 *  reverts after 2027, so for analysis years 2028+ the whole post-2024
 *  block (in_effect + amounts + phase-out) must be restored to keep it,
 *  and only if the user opts to "extend". For 2026-2027 it's already
 *  current law, so we emit only the params the user changed. */
function buildNyCtcReform(
  pv: Record<string, number> | undefined,
  year: number,
): Record<string, number | boolean> {
  const P = 'gov.states.ny.tax.income.credits.ctc.post_2024';
  const out: Record<string, number | boolean> = {};
  const reverts = year >= 2028;
  const extend = (pv?.extend ?? 0) > 0;
  const young = pv?.young_amount ?? 1000;
  const older = pv?.older_amount ?? 500;
  const tSingle = pv?.threshold_single ?? 75000;
  const tJoint = pv?.threshold_joint ?? 110000;
  const tHoh = pv?.threshold_hoh ?? 75000;
  const tSep = pv?.threshold_separate ?? 55000;
  const tSurv = pv?.threshold_surviving_spouse ?? 110000;
  const rate = pv?.rate ?? 16.5;
  const increment = pv?.increment ?? 1000;
  const splitAge = pv?.split_age ?? 4;
  const maxAge = pv?.max_age ?? 17;

  if (reverts) {
    // Post-2024 has reverted to $0/off. Without "extend", current law is the
    // regular 33%-of-federal credit — let the user edit that format instead.
    if (!extend) {
      const percent = pv?.percent ?? 33;
      const minimum = pv?.minimum ?? 100;
      if (percent !== 33) out['gov.states.ny.tax.income.credits.ctc.amount.percent'] = percent / 100;
      if (minimum !== 100) out['gov.states.ny.tax.income.credits.ctc.amount.minimum'] = minimum;
      return out;
    }
    // Restore the full block (all $0/false in the 2028 baseline).
    out[`${P}.in_effect`] = true;
    out[`${P}.amount[0].amount`] = young;
    out[`${P}.amount[1].amount`] = older;
    out[`${P}.amount[1].threshold`] = splitAge;
    out[`${P}.amount[2].threshold`] = maxAge;
    out[`${P}.phase_out.threshold.SINGLE`] = tSingle;
    out[`${P}.phase_out.threshold.JOINT`] = tJoint;
    out[`${P}.phase_out.threshold.HEAD_OF_HOUSEHOLD`] = tHoh;
    out[`${P}.phase_out.threshold.SEPARATE`] = tSep;
    out[`${P}.phase_out.threshold.SURVIVING_SPOUSE`] = tSurv;
    out[`${P}.phase_out.rate`] = rate;
    out[`${P}.phase_out.increment`] = increment;
    return out;
  }

  // 2026-2027: post-2024 is current law; emit only changed params.
  const set = (key: string, val: number, def: number) => {
    if (val !== def) out[key] = val;
  };
  set(`${P}.amount[0].amount`, young, 1000);
  set(`${P}.amount[1].amount`, older, 500);
  set(`${P}.amount[1].threshold`, splitAge, 4);
  set(`${P}.amount[2].threshold`, maxAge, 17);
  set(`${P}.phase_out.threshold.SINGLE`, tSingle, 75000);
  set(`${P}.phase_out.threshold.JOINT`, tJoint, 110000);
  set(`${P}.phase_out.threshold.HEAD_OF_HOUSEHOLD`, tHoh, 75000);
  set(`${P}.phase_out.threshold.SEPARATE`, tSep, 55000);
  set(`${P}.phase_out.threshold.SURVIVING_SPOUSE`, tSurv, 110000);
  set(`${P}.phase_out.rate`, rate, 16.5);
  set(`${P}.phase_out.increment`, increment, 1000);
  return out;
}

/** Utah CTC: baseline levers plus the 59-10-1047 restructure (gov.contrib.
 *  states.ut.ctc), which is what makes the credit (partially) refundable. The
 *  reform block only emits when its toggle is on; the reform amounts emit only
 *  when changed from the enacted values, so the toggle alone is the clean
 *  "apply the 2026 restructure" reform. The single credit-amount input drives
 *  both the baseline credit and the restructure's per-child amount — there is
 *  no separate reform amount input. */
const UT_REFORM_PARAM_NAMES = new Set(['make_refundable', 'refundable_amount']);

function buildUtCtcReform(
  pv?: Record<string, number>,
  year = 2026,
): Record<string, number | boolean> {
  const entry = CTC_REFORMS.UT;
  const out: Record<string, number | boolean> = emitAnchoredParams(
    'ut_ctc',
    entry.params,
    pv,
    year,
    UT_REFORM_PARAM_NAMES,
  );
  if (pv?.make_refundable) {
    out['gov.contrib.states.ut.ctc.in_effect'] = true;
    // The credit-amount input sets the restructure's amount too
    // (reform_amount is honored as a fallback for share links minted when it
    // was a separate input). The credit caps its refund, so a refundable
    // portion above the amount raises the amount to match — the editor keeps
    // the two sliders in sync; this guards configs minted before it did
    // (shared links, hand-built payloads).
    const amount = pv?.amount ?? pv?.reform_amount ?? 1000;
    // The dashboard's default refundable portion ($500) differs from the
    // contrib reform's enacted-proposal value ($800), so anything other
    // than $800 must emit explicitly — including the untouched default.
    const refundable = pv?.refundable_amount ?? 500;
    const effective = Math.max(amount, refundable);
    if (effective !== 1000) {
      out['gov.contrib.states.ut.ctc.amount'] = effective;
    }
    if (refundable !== 800) {
      out['gov.contrib.states.ut.ctc.refundable.amount'] = refundable;
    }
  }
  return out;
}

/** Oklahoma CTC: the baseline rate lever plus the us#9394 refundability
 *  conversion (gov.contrib.states.ok.child_poverty_impact_dashboard.ctc).
 *  The flag only emits when its toggle is on; the toggle alone is the clean
 *  "make it refundable" reform — under it the full worksheet credit pays out
 *  past liability instead of being capped by 68 O.S. § 2357. */
const OK_REFORM_PARAM_NAMES = new Set(['make_refundable']);

function buildOkCtcReform(
  pv?: Record<string, number>,
  year = 2026,
): Record<string, number | boolean> {
  const entry = CTC_REFORMS.OK;
  const out: Record<string, number | boolean> = emitAnchoredParams(
    'ok_ctc',
    entry.params,
    pv,
    year,
    OK_REFORM_PARAM_NAMES,
  );
  if (pv?.make_refundable) {
    out['gov.contrib.states.ok.child_poverty_impact_dashboard.ctc.in_effect'] =
      true;
  }
  return out;
}

/** Georgia CTC: baseline levers plus the us#8856 refundable top-up
 *  (gov.contrib.states.ga.ctc.refundable). The refundable block only emits
 *  when its toggle is on; its amount emits only when changed from the enacted
 *  $250, so the toggle alone is the clean "make it refundable" reform. */
const GA_REFORM_PARAM_NAMES = new Set(['make_refundable', 'refundable_amount']);

function buildGaCtcReform(
  pv?: Record<string, number>,
  year = 2026,
): Record<string, number | boolean> {
  const entry = CTC_REFORMS.GA;
  const out: Record<string, number | boolean> = emitAnchoredParams(
    'ga_ctc',
    entry.params,
    pv,
    year,
    GA_REFORM_PARAM_NAMES,
  );
  if (pv?.make_refundable) {
    out['gov.contrib.states.ga.ctc.refundable.in_effect'] = true;
    const refundable = pv?.refundable_amount ?? 250;
    if (refundable !== 250) {
      out['gov.contrib.states.ga.ctc.refundable.amount'] = refundable;
    }
    // The credit itself caps the refund, so a refundable portion above the
    // credit amount implies raising the credit to match. The editor keeps
    // the two sliders in sync; this guards configs minted before it did
    // (shared links, hand-built payloads).
    const amount = pv?.amount ?? 250;
    if (refundable > amount) {
      out['gov.states.ga.tax.income.credits.ctc.amount'] = refundable;
    }
  }
  return out;
}

/** Idaho CTC revival (us#8856): the credit expired end-2025, so selecting the
 *  option itself emits the revival flag — unlike other states there is no
 *  current-law credit to no-op against. The baseline $205 amount param still
 *  exists (only the credit-list entry lapsed), so amount edits set it
 *  directly and the contrib reads it. The refundable top-up works like UT/GA. */
const ID_REFORM_PARAM_NAMES = new Set(['make_refundable']);

function buildIdCtcReform(
  pv?: Record<string, number>,
  year = 2026,
): Record<string, number | boolean> {
  const entry = CTC_REFORMS.ID;
  const out: Record<string, number | boolean> = {
    'gov.contrib.states.id.ctc.in_effect': true,
    ...emitAnchoredParams('id_ctc', entry.params, pv, year, ID_REFORM_PARAM_NAMES),
  };
  if (pv?.make_refundable) {
    out['gov.contrib.states.id.ctc.refundable.in_effect'] = true;
    // The refundable cap always tracks the credit amount, so the full
    // credit pays out as a refund whatever amount the user sets.
    out['gov.contrib.states.id.ctc.refundable.amount'] = pv?.amount ?? 205;
  }
  return out;
}

/** State codes with a wired CTC card (current-law credits, plus ID's
 *  expired-credit revival). */
export function stateHasCtc(stateCode: string): boolean {
  return CTC_REFORMS[stateCode.toUpperCase()] !== undefined;
}

/** Fill every option's and param's current-law placeholders ({current},
 *  {param:NAME}, {year}; see fillCurrentLawText) for the analysis year, so
 *  the editor's text quotes the same engine-derived values its sliders
 *  start from. */
function withCurrentLawText(
  options: StateReformOptions,
  year: number,
): StateReformOptions {
  const fill = (list: ReformOption[]): ReformOption[] =>
    list.map((option) => {
      const params = option.adjustable_params ?? [];
      return {
        ...option,
        description: fillCurrentLawText(option.description, option.id, params, year),
        ...(option.adjustable_params
          ? {
              adjustable_params: params.map((p) => ({
                ...p,
                description: fillCurrentLawText(p.description, option.id, params, year, p.name),
              })),
            }
          : {}),
      };
    });
  return {
    ...options,
    ctc_options: fill(options.ctc_options),
    eitc_options: fill(options.eitc_options),
    dependent_exemption_options: fill(options.dependent_exemption_options),
    grocery_credit_options: fill(options.grocery_credit_options),
    snap_options: fill(options.snap_options),
    child_allowance_options: fill(options.child_allowance_options),
    basic_income_options: fill(options.basic_income_options),
    federal_options: fill(options.federal_options),
  };
}

// Available years for analysis. Limited to 2026–2028 for now: the per-state
// datasets are calibrated for these years, and the modelled reforms (e.g. the
// 2027 RI CTC, the NY credit reversion at 2028) are all covered. Extend to
// 2029–2030 once those years are calibrated.
export const AVAILABLE_YEARS = [2026, 2027, 2028];

export function getReformOptionsForState(
  stateCode: string,
  year = 2026,
): StateReformOptions {
  return withCurrentLawText(buildReformOptionsForState(stateCode, year), year);
}

function buildReformOptionsForState(
  stateCode: string,
  year: number,
): StateReformOptions {
  const programs = getStateProgram(stateCode);
  if (!programs) {
    return {
      state_code: stateCode,
      state_name: stateCode,
      has_income_tax: true,
      existing_programs: {},
      ctc_options: [],
      eitc_options: [],
      dependent_exemption_options: [],
      grocery_credit_options: buildGroceryCreditOptions(stateCode),
      snap_options: buildSnapOptions(stateCode),
      child_allowance_options: buildChildAllowanceOptions(),
      basic_income_options: buildBasicIncomeOptions(),
      federal_options: buildFederalOptions(year),
    };
  }

  return {
    state_code: programs.state_code,
    state_name: programs.state_name,
    has_income_tax: programs.has_income_tax,
    existing_programs: {
      state_ctc: stateCtcPays(programs, year),
      state_eitc: programs.eitc !== null,
      state_cdcc: programs.cdcc !== null,
    },
    ctc_options: buildStateCtcOptions(programs.state_code, year),
    eitc_options: buildEitcOptions(programs, year),
    dependent_exemption_options: buildDependentExemptionOptions(programs, year),
    grocery_credit_options: buildGroceryCreditOptions(programs.state_code),
    snap_options: buildSnapOptions(programs.state_code),
    child_allowance_options: buildChildAllowanceOptions(),
    basic_income_options: buildBasicIncomeOptions(),
    federal_options: buildFederalOptions(year),
  };
}

/** Frontend-shaped programs summary, matching the legacy
 *  /api/household/state-programs/{state} response. */
export interface StateProgramsSummary {
  state_code: string;
  state_name: string;
  has_income_tax: boolean;
  has_state_ctc: boolean;
  ctc_note?: string;
  ctc_name?: string;
  ctc_max_amount?: number;
  ctc_age_limit?: number;
  ctc_refundable?: boolean;
  has_state_eitc: boolean;
  eitc_name?: string;
  eitc_match_rate?: number;
  has_cdcc: boolean;
  has_dependent_exemption: boolean;
}

/** The CTC slider whose current-law value the programs panel quotes as
 *  the credit's maximum: the per-child amount, or the top tier. */
const CTC_MAX_PARAMS = ['amount', 'tier1', 'young_amount'];

/** The state CTC's current-law maximum in `year`: the engine-derived slider
 *  value where CPID has one, else the static programs table. A state with no
 *  static record counts only a credit current law enacts, from the engine
 *  alone (Rhode Island's, from 2027); a revive card (Idaho's) models a credit
 *  current law doesn't pay, though its dormant parameter still holds $205. */
function stateCtcMax(p: StateProgramRecord, year: number): number | undefined {
  const lc = p.state_code.toLowerCase();
  const engine = CTC_MAX_PARAMS.map((name) =>
    currentLawDefault(`${lc}_ctc`, name, year, NaN),
  ).find((v) => !Number.isNaN(v));
  if (p.ctc) return engine ?? p.ctc.max_amount;
  const entry = CTC_REFORMS[p.state_code];
  if (!entry || entry.creates_program) return undefined;
  return engine;
}

/** Whether current law pays the state's CTC in `year`. A repealed credit keeps
 *  its record (and its card, to model restoring it) but doesn't count as an
 *  existing program: DC's current-law amount is $0 from 2026. */
export function stateCtcPays(p: StateProgramRecord, year: number): boolean {
  const max = stateCtcMax(p, year);
  return max !== undefined && max > 0;
}

/** The paying credit's name: the static record's, else the card's. */
function stateCtcName(p: StateProgramRecord): string | undefined {
  return p.ctc?.name ?? CTC_REFORMS[p.state_code]?.name;
}

export function getStateProgramsSummary(
  stateCode: string,
  year = 2026,
): StateProgramsSummary | null {
  const p = getStateProgram(stateCode);
  if (!p) return null;
  const lc = p.state_code.toLowerCase();
  // Same engine-derived values as the reform editor's sliders; the static
  // programs table is only the fallback for credits CPID has no slider for.
  const ctcPays = stateCtcPays(p, year);
  const ctcMax = ctcPays ? stateCtcMax(p, year) : undefined;
  const eitcMatch = p.eitc
    ? currentLawDefault(`${lc}_eitc`, 'match_rate', year, p.eitc.match_rate * 100) / 100
    : undefined;
  return {
    state_code: p.state_code,
    state_name: p.state_name,
    has_income_tax: p.has_income_tax,
    has_state_ctc: ctcPays,
    ctc_note: p.ctc_note,
    ctc_name: ctcPays ? stateCtcName(p) : undefined,
    ctc_max_amount: ctcMax,
    ctc_age_limit: ctcPays ? p.ctc?.age_limit : undefined,
    ctc_refundable: ctcPays ? p.ctc?.refundable : undefined,
    has_state_eitc: p.eitc !== null,
    eitc_name: p.eitc?.name,
    eitc_match_rate: eitcMatch,
    has_cdcc: p.cdcc !== null,
    has_dependent_exemption:
      (p.exemption?.dependent_amount ?? 0) > 0,
  };
}
