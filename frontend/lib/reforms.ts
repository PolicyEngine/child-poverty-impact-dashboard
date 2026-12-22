/**
 * Single source of truth for translating the dashboard's reform-option IDs
 * into PolicyEngine-US reform dicts.
 *
 * Both the statewide economy path (lib/api.ts) and the household path
 * (lib/household-api.ts) call ``buildReformDict`` here so the two can't
 * drift — previously each had its own inline copy and they disagreed (the
 * household path set CTC phase-out thresholds the economy path didn't, and
 * neither actually set the 2021 expanded-CTC amounts the option promised).
 *
 * Values are emitted as scalars; Modal's wrapper defaults the effective
 * date to ``{year}-01-01``. A ``{date: value}`` map overrides that — used
 * only where PE-US reads a flag at a fixed early date (see snap_reform).
 * Bracketed parameter paths (e.g. ``...by_age[0].amount``) are passed
 * through verbatim — policyengine-core's ``Reform.from_dict`` resolves the
 * ``[i]`` syntax.
 */

import { buildCustomFederalReform, federalPresets } from './federal-credits';
import {
  buildStateEitcReform,
  buildStateCtcReform,
  buildCoFacReform,
  eitcStructured,
  buildStructuredEitcReform,
  buildDependentExemptionReform,
  SNAP_EFFECTIVE_GROSS_LIMIT,
} from './state-programs';

export type ReformDictValue =
  | number
  | boolean
  | Record<string, number | boolean>;
export type ReformDict = Record<string, ReformDictValue>;

type ParameterValues = Record<string, Record<string, number>>;

// Child-allowance defaults (annual $ per child). The ubi_center
// basic-income amounts are annual (period: year). Four age tiers plus an
// adjustable top cutoff; set all four equal for a flat allowance.
export const CHILD_ALLOWANCE_DEFAULT_INFANT = 1000; //   under 1
export const CHILD_ALLOWANCE_DEFAULT_TODDLER = 1000; //  ages 1–3
export const CHILD_ALLOWANCE_DEFAULT_PRESCHOOL = 1000; // ages 4–5
export const CHILD_ALLOWANCE_DEFAULT_OLDER = 1000; //    ages 6 to cutoff
export const CHILD_ALLOWANCE_DEFAULT_CUTOFF = 18; //     under 18 vs under 19

// Universal basic income default (annual $ per person), the same at every age.
export const UBI_DEFAULT_AMOUNT = 1000;

// Optional AGI-based phase-out (turns the allowance into an income-tested
// CTC). Rate is a percent in the UI; thresholds are AGI dollars by filing
// status. Defaults: 5% above $100k single/HoH/separate, $200k joint/
// surviving-spouse.
export const CHILD_ALLOWANCE_DEFAULT_PHASEOUT_RATE = 5; // percent
export const CHILD_ALLOWANCE_DEFAULT_THRESHOLD_SINGLE = 100000;
export const CHILD_ALLOWANCE_DEFAULT_THRESHOLD_JOINT = 200000;

// ubi_center basic income paths. BI is the age-bracketed amount schedule
// (baseline brackets [0]≥0, [1]≥6, [2]≥18, [3]≥25, [4]≥65, all $0); the
// child allowance re-cuts the lower brackets to 0 / 1 / 4 / 6 / cutoff for
// four child tiers. PO is the (sibling) phase-out node.
const BI = 'gov.contrib.ubi_center.basic_income.amount.person.by_age';
const PO = 'gov.contrib.ubi_center.basic_income.phase_out';

// CTC ARPA amount schedule: bracket [0] = under 6, [1] = 6–17.
const BI_CTC_ARPA = 'gov.irs.credits.ctc.amount.arpa';

/** Optional AGI phase-out for the options on the ubi_center basic-income
 *  schedule: it turns the flat payment into an income-tested one. Off by
 *  default (the rate stays 0). When on, the payment phases out at ``rate`` per
 *  $1 of AGI above the filing-status threshold. ``taxable`` stays false (its
 *  default) so the phase-out applies. */
function applyBasicIncomePhaseOut(
  reform: ReformDict,
  pv: Record<string, number> | undefined,
): void {
  if (!pv?.phaseout_enabled) return;
  const ratePct = pv?.phaseout_rate ?? CHILD_ALLOWANCE_DEFAULT_PHASEOUT_RATE;
  const single =
    pv?.phaseout_threshold_single ??
    CHILD_ALLOWANCE_DEFAULT_THRESHOLD_SINGLE;
  const hoh =
    pv?.phaseout_threshold_hoh ??
    CHILD_ALLOWANCE_DEFAULT_THRESHOLD_SINGLE;
  const separate =
    pv?.phaseout_threshold_separate ??
    CHILD_ALLOWANCE_DEFAULT_THRESHOLD_SINGLE;
  const joint =
    pv?.phaseout_threshold_joint ??
    CHILD_ALLOWANCE_DEFAULT_THRESHOLD_JOINT;
  const survivingSpouse =
    pv?.phaseout_threshold_surviving_spouse ??
    CHILD_ALLOWANCE_DEFAULT_THRESHOLD_JOINT;
  reform[`${PO}.by_rate`] = true;
  reform[`${PO}.rate`] = ratePct / 100; // percent → /1
  reform[`${PO}.threshold.SINGLE`] = single;
  reform[`${PO}.threshold.HEAD_OF_HOUSEHOLD`] = hoh;
  reform[`${PO}.threshold.SEPARATE`] = separate;
  reform[`${PO}.threshold.JOINT`] = joint;
  reform[`${PO}.threshold.SURVIVING_SPOUSE`] = survivingSpouse;
}

/** Apply a single reform option to the accumulating reform dict.
 *  Throws on an unrecognised / unwired ID so a placeholder option can
 *  never silently produce a zero-impact "result". */
function applyReformOption(
  reform: ReformDict,
  id: string,
  parameterValues: ParameterValues | undefined,
  year: number,
  stateCode?: string,
): void {
  // State EITC — IDs look like ``ca_eitc`` / ``dc_eitc``. MN and WA run a
  // structured Working Family (Tax) Credit rather than a federal-percentage
  // match, so they go through their own multi-parameter builder.
  if (id.endsWith('_eitc')) {
    const state = id.slice(0, 2).toUpperCase();
    if (eitcStructured(state)) {
      Object.assign(
        reform,
        buildStructuredEitcReform(state, parameterValues?.[id], year),
      );
      return;
    }
    // Nonrefundable states (SC, MO, OH, UT) carry extra levers: a
    // `make_refundable` checkbox that flips the contributed reform, and (SC)
    // an adjustable / removable EITC cap. Refundable states just use the
    // match-rate slider. Any param the user left untouched is absent here, so
    // the builder falls back to the no-op current-law value.
    const pv = parameterValues?.[id];
    const matchRate =
      pv?.match_rate !== undefined ? pv.match_rate / 100 : undefined;
    Object.assign(
      reform,
      buildStateEitcReform(
        state,
        {
          matchRate,
          makeRefundable: !!pv?.make_refundable,
          eitcCap: pv?.eitc_cap,
          eliminateCap: !!pv?.eliminate_cap,
        },
        year,
      ),
    );
    return;
  }

  // Colorado Family Affordability Credit — CO's second child credit, its
  // own option so it can be selected alongside (or instead of) the CO CTC.
  if (id === 'co_fac') {
    Object.assign(reform, buildCoFacReform(parameterValues?.[id], year));
    return;
  }

  // State CTC — IDs look like ``ca_ctc`` / ``dc_ctc`` (federal_ctc_expanded
  // does not end in ``_ctc``, so no collision). Emits only changed params.
  if (id.endsWith('_ctc')) {
    const state = id.slice(0, 2).toUpperCase();
    Object.assign(
      reform,
      buildStateCtcReform(state, parameterValues?.[id], year),
    );
    return;
  }

  // State dependent exemption / credit — IDs look like
  // ``ny_dependent_exemption``. Adjust the per-dependent amount, partially
  // repeal, or eliminate it (full repeal flips the contributed reform or the
  // broad repeal flag depending on the state's mechanism).
  if (id.endsWith('_dependent_exemption')) {
    const state = id.slice(0, 2).toUpperCase();
    Object.assign(
      reform,
      buildDependentExemptionReform(state, parameterValues?.[id], year),
    );
    return;
  }

  switch (id) {
    case 'federal_ctc_custom':
    case 'federal_eitc_custom': {
      Object.assign(reform, buildCustomFederalReform(id, parameterValues?.[id], year));
      return;
    }
    case 'federal_ctc_expanded': {
      // Restore the 2021 (ARPA) expanded CTC: $3,600 for under-6, $3,000
      // for 6–17, fully refundable, with the ARPA phase-out structure
      // ($75k single / $112.5k HoH / $150k joint on the expanded portion).
      reform[`${BI_CTC_ARPA}[0].amount`] = 3600;
      reform[`${BI_CTC_ARPA}[1].amount`] = 3000;
      reform['gov.irs.credits.ctc.refundable.fully_refundable'] = true;
      reform['gov.irs.credits.ctc.phase_out.arpa.in_effect'] = true;
      // ARPA also counted 17-year-olds for 2021 (IRC 24(i)(1)). PolicyEngine
      // takes the age limit from the last base-amount threshold, which is 17
      // outside 2021, so without this a 17-year-old keeps only the $500
      // credit for other dependents.
      reform['gov.irs.credits.ctc.amount.base[1].threshold'] = 18;
      return;
    }
    case 'federal_afa': {
      // American Family Act (Bennet). Activating the contrib flag applies
      // the AFA CTC structure (base $3,600, 1.2x under-6, baby bonus,
      // phase-out) — verified to take effect via parameter override alone.
      reform['gov.contrib.congress.afa.in_effect'] = true;
      return;
    }
    case 'federal_tax_cuts_for_workers': {
      // Tax Cuts for Workers Act EITC expansion (from the Keep Your Pay Act).
      // Expands the childless-worker EITC — the [0] (no-children) bracket:
      // higher max credit, 15.3% phase-in/out rates, and broader age
      // eligibility (19+, no upper limit). 2026 enacted-proposal values.
      reform['gov.irs.credits.eitc.eligibility.age.max'] = 200;
      reform['gov.irs.credits.eitc.eligibility.age.min'] = 19;
      reform['gov.irs.credits.eitc.eligibility.age.min_student'] = 24;
      reform['gov.irs.credits.eitc.max[0].amount'] = 1502;
      reform['gov.irs.credits.eitc.phase_in_rate[0].amount'] = 0.153;
      reform['gov.irs.credits.eitc.phase_out.rate[0].amount'] = 0.153;
      reform['gov.irs.credits.eitc.phase_out.start[0].amount'] = 11610;
      return;
    }
    case 'federal_working_parents_tax_relief': {
      // Working Parents Tax Relief Act (McDonald-Rivet). Activates the PE-US
      // contrib reform — a young-child (under 4) EITC boost: higher credit
      // percentage per young child and phase-out adjustments.
      reform[
        'gov.contrib.congress.mcdonald_rivet.working_parents_tax_relief_act.in_effect'
      ] = true;
      return;
    }
    case 'child_allowance': {
      // Four-tier unconditional child allowance via ubi_center basic income:
      // under 1, ages 1–3, ages 4–5, and ages 6 up to an adjustable cutoff
      // (under 18 or under 19). Re-cut the bracket boundaries to 0/1/4/6/
      // cutoff, then set each tier's amount. All tiers compose, so a flat
      // allowance is just four equal amounts. (Under 1 + ages 1–3 = the
      // prenatal-to-3 band.)
      const pv = parameterValues?.['child_allowance'];
      const infant = pv?.infant_amount ?? CHILD_ALLOWANCE_DEFAULT_INFANT;
      const toddler = pv?.toddler_amount ?? CHILD_ALLOWANCE_DEFAULT_TODDLER;
      const preschool = pv?.preschool_amount ?? CHILD_ALLOWANCE_DEFAULT_PRESCHOOL;
      const older = pv?.older_child_amount ?? CHILD_ALLOWANCE_DEFAULT_OLDER;
      const cutoff = pv?.cutoff_age ?? CHILD_ALLOWANCE_DEFAULT_CUTOFF;
      reform[`${BI}[1].threshold`] = 1; // ages 1–3 band starts at 1
      reform[`${BI}[2].threshold`] = 4; // ages 4–5 band starts at 4
      reform[`${BI}[3].threshold`] = 6; // ages 6 to cutoff band starts at 6
      reform[`${BI}[4].threshold`] = cutoff; // adults (=$0) start at cutoff
      reform[`${BI}[0].amount`] = infant; // under 1
      reform[`${BI}[1].amount`] = toddler; // ages 1–3
      reform[`${BI}[2].amount`] = preschool; // ages 4–5
      reform[`${BI}[3].amount`] = older; // ages 6 to cutoff

      applyBasicIncomePhaseOut(reform, pv);
      return;
    }
    case 'universal_basic_income': {
      // Pays every person, adults included. The amounts fill the schedule's
      // own age bands (0, 6, 18, 25, 65), so no threshold moves: the two
      // child bands share one amount, as do the two working-age bands.
      const pv = parameterValues?.['universal_basic_income'];
      const child = pv?.child_amount ?? UBI_DEFAULT_AMOUNT;
      const adult = pv?.adult_amount ?? UBI_DEFAULT_AMOUNT;
      const senior = pv?.senior_amount ?? UBI_DEFAULT_AMOUNT;
      reform[`${BI}[0].amount`] = child; // under 6
      reform[`${BI}[1].amount`] = child; // ages 6–17
      reform[`${BI}[2].amount`] = adult; // ages 18–24
      reform[`${BI}[3].amount`] = adult; // ages 25–64
      reform[`${BI}[4].amount`] = senior; // ages 65+
      applyBasicIncomePhaseOut(reform, pv);
      return;
    }
    case 'id_grocery_credit': {
      // Idaho grocery tax credit: refundable, per person (incl. children),
      // prorated by months not on SNAP. Emit only values changed from current
      // law; the aged add-on was repealed in 2025, so restoring it flips
      // aged.in_effect, and only then are its amount/age emitted when edited.
      const gpv = parameterValues?.['id_grocery_credit'];
      const G = 'gov.states.id.tax.income.credits.grocery';
      const perPerson = gpv?.amount ?? 155;
      if (perPerson !== 155) reform[`${G}.base.amount`] = perPerson;
      if (gpv?.restore_aged) {
        reform[`${G}.aged.in_effect`] = true;
        const agedAmount = gpv?.aged_amount ?? 20;
        if (agedAmount !== 20) reform[`${G}.aged.amount`] = agedAmount;
        const agedAge = gpv?.aged_age ?? 65;
        if (agedAge !== 65) reform[`${G}.aged.age_threshold`] = agedAge;
      }
      return;
    }
    case 'snap_reform': {
      // SNAP eligibility + generosity levers, mapped to real PolicyEngine-US
      // parameters. Emit only values the user changed from current law so an
      // untouched selection is a no-op. Percent sliders → /1 fractions.
      const pv = parameterValues?.['snap_reform'];
      // The slider defaults to the state's effective gross limit (the
      // federal 130% or the state's higher BBCE limit), so "changed" means
      // raised above that seat, not above 130.
      const st = stateCode?.toUpperCase() ?? '';
      if (st === 'NY') {
        // NY exposes one slider per tier (four legal tiers, three
        // parameters — dependent care and elderly/disabled share
        // ny.dependent_care). Tiers are floored to stay monotone
        // (base ≤ earned ≤ dependent care) so a raised lower tier never
        // leapfrogs a higher one. Legacy single-slider shares
        // (gross_income_limit above the old 150% seat) floor every tier
        // at the chosen value and keep their federal-limit emission.
        const legacy =
          pv?.gross_income_limit !== undefined && pv.gross_income_limit > 150
            ? pv.gross_income_limit
            : undefined;
        const base = Math.max(pv?.ny_gross_limit_base ?? 130, legacy ?? 130);
        const earned = Math.max(pv?.ny_gross_limit_earned ?? 150, base);
        const depCare = Math.max(
          pv?.ny_gross_limit_dependent_care ?? 200,
          earned,
        );
        if (base > 130) {
          reform['gov.hhs.tanf.non_cash.income_limit.gross.NY'] = base / 100;
        }
        if (earned > 150) {
          reform['gov.hhs.tanf.non_cash.income_limit.ny.earned_income'] =
            earned / 100;
        }
        if (depCare > 200) {
          reform['gov.hhs.tanf.non_cash.income_limit.ny.dependent_care'] =
            depCare / 100;
        }
        if (legacy !== undefined) {
          reform['gov.usda.snap.income.limit.gross'] = legacy / 100;
        }
      } else {
        const seat = SNAP_EFFECTIVE_GROSS_LIMIT[st] ?? 130;
        const gross = pv?.gross_income_limit ?? seat;
        if (gross > seat) {
          // Raise the federal floor (binds directly in non-BBCE states and
          // guarantees no gross test fails below the chosen limit anywhere)…
          reform['gov.usda.snap.income.limit.gross'] = gross / 100;
          if (seat > 130) {
            // …and extend the state's BBCE regime to the same limit, so the
            // newly covered band gets the state's actual treatment (BBCE
            // waives the federal net and asset tests; the federal pathway
            // alone would re-impose the net test on the expansion band).
            reform[
              `gov.hhs.tanf.non_cash.income_limit.gross.${st}`
            ] = gross / 100;
          }
        }
      }
      if (pv?.abolish_net_income_test) {
        // Date-stamped at 2024, NOT the analysis year: PE-US derives this
        // structural reform by reading the flag at its DEFAULT_START_DATE
        // (2024-01-01) only — unlike the state-contrib creators, it does
        // not scan forward — so a flag first true in the analysis year
        // never activates and the toggle silently no-ops (found via a
        // TX 2027 report). The reform side is the only place this dict
        // applies, so the early date cannot leak into the baseline.
        reform['gov.contrib.snap.abolish_net_income_test.in_effect'] = {
          '2024-01-01': true,
        };
      }
      const minBenefit = pv?.min_benefit ?? 8;
      if (minBenefit !== 8) reform['gov.usda.snap.min_allotment.rate'] = minBenefit / 100;
      const earnedDeduction = pv?.earned_income_deduction ?? 20;
      if (earnedDeduction !== 20) {
        reform['gov.usda.snap.income.deductions.earned_income'] = earnedDeduction / 100;
      }
      return;
    }
    default:
      throw new Error(`Unknown or unwired reform option: ${id}`);
  }
}

/** Build the combined PolicyEngine-US reform dict for a set of selected
 *  option IDs. Returns ``{}`` when nothing is selected (callers treat an
 *  empty dict as "baseline / no reform"). */
export function buildReformDict(
  reformOptionIds: string[],
  parameterValues: ParameterValues | undefined,
  year: number,
  stateCode?: string,
): ReformDict {
  // Both write the basic-income schedule, so together one would silently
  // overwrite the other. The selector never sends both; a hand-built link can.
  if (
    reformOptionIds.includes('child_allowance') &&
    reformOptionIds.includes('universal_basic_income')
  ) {
    throw new Error(
      'Choose either the child allowance or the universal basic income, not both.',
    );
  }
  for (const [custom, presets] of Object.entries(federalPresets)) {
    if (reformOptionIds.includes(custom) && presets.some((id) => reformOptionIds.includes(id))) {
      throw new Error('Choose the custom federal credit or its presets.');
    }
  }
  const reform: ReformDict = {};
  for (const id of reformOptionIds) {
    applyReformOption(reform, id, parameterValues, year, stateCode);
  }
  return reform;
}

/** Option IDs for the per-dependent exemption reforms all end in this suffix
 *  (e.g. ``ri_dependent_exemption``). The dependent *credit* reforms (e.g.
 *  ``de_dependent_credit``) are deliberately excluded — the breakdown row is
 *  specifically the dependent exemption. */
const DEPENDENT_EXEMPTION_ID_SUFFIX = '_dependent_exemption';

/** Build the isolated dependent-exemption-only sub-reform from a set of
 *  selected option IDs, used so the backend can attribute the dependent
 *  exemption's portion of the state income-tax change on its own. Returns
 *  ``null`` when no dependent-exemption option is selected (or it builds to an
 *  empty dict, e.g. an edit that matches current law). */
export function buildDependentExemptionSubReform(
  reformOptionIds: string[],
  parameterValues: ParameterValues | undefined,
  year: number,
): ReformDict | null {
  const depIds = reformOptionIds.filter((id) =>
    id.endsWith(DEPENDENT_EXEMPTION_ID_SUFFIX),
  );
  if (depIds.length === 0) return null;
  const dep = buildReformDict(depIds, parameterValues, year);
  return Object.keys(dep).length > 0 ? dep : null;
}

/** Name of the program behind the results' basic-income amounts. The child
 *  allowance and the universal basic income use the same model output, so the
 *  selected option decides which name the results show. */
export function basicIncomeLabel(
  selectedReforms: string[] | undefined,
): 'Child allowance' | 'Universal basic income' {
  return selectedReforms?.includes('universal_basic_income')
    ? 'Universal basic income'
    : 'Child allowance';
}

/** Household results add the basic-income amount to the state CTC row. */
export function stateCtcRowLabel(selectedReforms: string[] | undefined): string {
  return basicIncomeLabel(selectedReforms) === 'Universal basic income'
    ? 'State CTC + Universal Basic Income'
    : 'State CTC + Child Allowance';
}
