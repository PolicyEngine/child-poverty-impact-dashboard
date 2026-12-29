import { describe, it, expect } from 'vitest';
import {
  basicIncomeLabel,
  buildReformDict,
  buildDependentExemptionSubReform,
} from '@/lib/reforms';
import { getReformOptionsForState } from '@/lib/state-programs';

const BI = 'gov.contrib.ubi_center.basic_income.amount.person.by_age';
const PO = 'gov.contrib.ubi_center.basic_income.phase_out';

describe('buildReformDict', () => {
  it('returns an empty dict when nothing is selected', () => {
    expect(buildReformDict([], undefined, 2026)).toEqual({});
  });

  it('restores the 2021 expanded CTC via the ARPA structure', () => {
    const reform = buildReformDict(['federal_ctc_expanded'], undefined, 2026);
    expect(reform['gov.irs.credits.ctc.amount.arpa[0].amount']).toBe(3600);
    expect(reform['gov.irs.credits.ctc.amount.arpa[1].amount']).toBe(3000);
    expect(reform['gov.irs.credits.ctc.refundable.fully_refundable']).toBe(true);
    expect(reform['gov.irs.credits.ctc.phase_out.arpa.in_effect']).toBe(true);
    // 2021 counted 17-year-olds: the age limit is under 18, not under 17.
    expect(reform['gov.irs.credits.ctc.amount.base[1].threshold']).toBe(18);
  });

  it('wires a four-tier child allowance with defaults (cutoff 18)', () => {
    const reform = buildReformDict(['child_allowance'], undefined, 2026);
    // Brackets re-cut to 0 / 1 / 4 / 6 / cutoff.
    expect(reform[`${BI}[1].threshold`]).toBe(1);
    expect(reform[`${BI}[2].threshold`]).toBe(4);
    expect(reform[`${BI}[3].threshold`]).toBe(6);
    expect(reform[`${BI}[4].threshold`]).toBe(18);
    // Tier amounts default to $1,000 each.
    expect(reform[`${BI}[0].amount`]).toBe(1000); // under 1
    expect(reform[`${BI}[1].amount`]).toBe(1000); // ages 1–3
    expect(reform[`${BI}[2].amount`]).toBe(1000); // ages 4–5
    expect(reform[`${BI}[3].amount`]).toBe(1000); // ages 6 to cutoff
  });

  it('splits ages 1–5 into 1–3 and 4–5 tiers (the prenatal-to-3 band)', () => {
    // A prenatal-to-3 allowance: pay under-1 and ages 1–3, nothing for 4+.
    const reform = buildReformDict(
      ['child_allowance'],
      { child_allowance: { infant_amount: 3600, toddler_amount: 3600, preschool_amount: 0, older_child_amount: 0 } },
      2026,
    );
    expect(reform[`${BI}[0].amount`]).toBe(3600); // under 1
    expect(reform[`${BI}[1].threshold`]).toBe(1);
    expect(reform[`${BI}[1].amount`]).toBe(3600); // ages 1–3
    expect(reform[`${BI}[2].threshold`]).toBe(4);
    expect(reform[`${BI}[2].amount`]).toBe(0); // ages 4–5 excluded
    expect(reform[`${BI}[3].amount`]).toBe(0); // ages 6+ excluded
  });

  it('respects custom per-tier amounts and the under-19 cutoff', () => {
    const reform = buildReformDict(
      ['child_allowance'],
      {
        child_allowance: {
          infant_amount: 5000,
          toddler_amount: 4000,
          preschool_amount: 3000,
          older_child_amount: 1000,
          cutoff_age: 19,
        },
      },
      2026,
    );
    expect(reform[`${BI}[0].amount`]).toBe(5000); // under 1
    expect(reform[`${BI}[1].amount`]).toBe(4000); // ages 1–3
    expect(reform[`${BI}[2].amount`]).toBe(3000); // ages 4–5
    expect(reform[`${BI}[3].amount`]).toBe(1000); // ages 6 to cutoff
    expect(reform[`${BI}[4].threshold`]).toBe(19); // children under 19
  });

  it('pays a universal basic income to every age band', () => {
    const reform = buildReformDict(
      ['universal_basic_income'],
      {
        universal_basic_income: {
          child_amount: 500,
          adult_amount: 1200,
          senior_amount: 800,
        },
      },
      2026,
    );
    // The schedule's own bands: 0, 6, 18, 25 and 65. No threshold moves.
    expect(reform).toEqual({
      [`${BI}[0].amount`]: 500,
      [`${BI}[1].amount`]: 500,
      [`${BI}[2].amount`]: 1200,
      [`${BI}[3].amount`]: 1200,
      [`${BI}[4].amount`]: 800,
    });
  });

  it('defaults the universal basic income to one amount for everyone', () => {
    const reform = buildReformDict(['universal_basic_income'], undefined, 2026);
    expect(Object.values(reform)).toEqual([1000, 1000, 1000, 1000, 1000]);
  });

  it('phases out the universal basic income like the child allowance', () => {
    const phaseOut = (id: string) =>
      Object.fromEntries(
        Object.entries(
          buildReformDict([id], { [id]: { phaseout_enabled: 1 } }, 2026),
        ).filter(([path]) => path.startsWith(PO)),
      );
    expect(phaseOut('universal_basic_income')).toEqual(phaseOut('child_allowance'));
    expect(Object.keys(phaseOut('universal_basic_income'))).toHaveLength(7);
  });

  it('rejects a child allowance and a universal basic income together', () => {
    // Both write the same schedule; a hand-built link could ask for both.
    expect(() =>
      buildReformDict(['child_allowance', 'universal_basic_income'], undefined, 2026),
    ).toThrow(/not both/);
  });

  it('names the program behind the basic-income results', () => {
    expect(basicIncomeLabel(['universal_basic_income', 'ca_eitc'])).toBe(
      'Universal basic income',
    );
    expect(basicIncomeLabel(['child_allowance'])).toBe('Child allowance');
    expect(basicIncomeLabel(undefined)).toBe('Child allowance');
  });

  it('omits the phase-out unless explicitly enabled', () => {
    const reform = buildReformDict(['child_allowance'], undefined, 2026);
    expect(reform[`${PO}.rate`]).toBeUndefined();
    expect(reform[`${PO}.threshold.SINGLE`]).toBeUndefined();
  });

  it('applies an AGI phase-out with defaults when enabled', () => {
    const reform = buildReformDict(
      ['child_allowance'],
      { child_allowance: { phaseout_enabled: 1 } },
      2026,
    );
    expect(reform[`${PO}.by_rate`]).toBe(true);
    expect(reform[`${PO}.rate`]).toBeCloseTo(0.05); // 5% -> /1
    expect(reform[`${PO}.threshold.SINGLE`]).toBe(100000);
    expect(reform[`${PO}.threshold.HEAD_OF_HOUSEHOLD`]).toBe(100000);
    expect(reform[`${PO}.threshold.SEPARATE`]).toBe(100000);
    expect(reform[`${PO}.threshold.JOINT`]).toBe(200000);
    expect(reform[`${PO}.threshold.SURVIVING_SPOUSE`]).toBe(200000);
  });

  it('respects custom phase-out rate and per-status thresholds', () => {
    const reform = buildReformDict(
      ['child_allowance'],
      {
        child_allowance: {
          phaseout_enabled: 1,
          phaseout_rate: 10,
          phaseout_threshold_single: 75000,
          phaseout_threshold_joint: 150000,
        },
      },
      2026,
    );
    expect(reform[`${PO}.rate`]).toBeCloseTo(0.1);
    expect(reform[`${PO}.threshold.SINGLE`]).toBe(75000);
    expect(reform[`${PO}.threshold.JOINT`]).toBe(150000);
  });

  it('supports a flat allowance via four equal amounts', () => {
    const reform = buildReformDict(
      ['child_allowance'],
      {
        child_allowance: {
          infant_amount: 1000,
          toddler_amount: 1000,
          preschool_amount: 1000,
          older_child_amount: 1000,
        },
      },
      2026,
    );
    expect(reform[`${BI}[0].amount`]).toBe(1000);
    expect(reform[`${BI}[1].amount`]).toBe(1000);
    expect(reform[`${BI}[2].amount`]).toBe(1000);
    expect(reform[`${BI}[3].amount`]).toBe(1000);
  });

  it('wires SNAP eligibility + generosity levers (no-op at current law)', () => {
    expect(buildReformDict(['snap_reform'], undefined, 2026)).toEqual({});
    const reform = buildReformDict(
      ['snap_reform'],
      {
        snap_reform: {
          gross_income_limit: 200,
          abolish_net_income_test: 1,
          min_benefit: 20,
          earned_income_deduction: 30,
        },
      },
      2026,
    );
    expect(reform['gov.usda.snap.income.limit.gross']).toBeCloseTo(2.0);
    // Date-stamped at PE-US's structural-detection instant (2024-01-01),
    // not the analysis year — the abolish creator reads the flag at that
    // single date, so a year-stamped flag never activates the reform.
    expect(reform['gov.contrib.snap.abolish_net_income_test.in_effect']).toEqual(
      { '2024-01-01': true },
    );
    expect(reform['gov.usda.snap.min_allotment.rate']).toBeCloseTo(0.2);
    expect(reform['gov.usda.snap.income.deductions.earned_income']).toBeCloseTo(0.3);
    // Unchanged levers (and an unset toggle) are not emitted.
    expect(
      buildReformDict(['snap_reform'], { snap_reform: { gross_income_limit: 130 } }, 2026),
    ).toEqual({});
  });

  it('anchors the SNAP gross limit to the state seat and extends BBCE', () => {
    // BBCE state (TX, 165%): at or below the seat is a no-op…
    expect(
      buildReformDict(
        ['snap_reform'],
        { snap_reform: { gross_income_limit: 165 } },
        2026,
        'TX',
      ),
    ).toEqual({});
    expect(
      buildReformDict(
        ['snap_reform'],
        { snap_reform: { gross_income_limit: 150 } },
        2026,
        'TX',
      ),
    ).toEqual({});
    // …and a raise moves both the federal floor and the state BBCE limit.
    const tx = buildReformDict(
      ['snap_reform'],
      { snap_reform: { gross_income_limit: 180 } },
      2026,
      'TX',
    );
    expect(tx['gov.usda.snap.income.limit.gross']).toBeCloseTo(1.8);
    expect(tx['gov.hhs.tanf.non_cash.income_limit.gross.TX']).toBeCloseTo(1.8);
    // Non-BBCE state (UT): federal floor only.
    const ut = buildReformDict(
      ['snap_reform'],
      { snap_reform: { gross_income_limit: 150 } },
      2026,
      'UT',
    );
    expect(ut['gov.usda.snap.income.limit.gross']).toBeCloseTo(1.5);
    expect(ut['gov.hhs.tanf.non_cash.income_limit.gross.UT']).toBeUndefined();
    // NY legacy single-slider shares: floor the base and earned-income
    // tiers; the 200% dependent-care tier only moves past 200.
    const ny = buildReformDict(
      ['snap_reform'],
      { snap_reform: { gross_income_limit: 180 } },
      2026,
      'NY',
    );
    expect(ny['gov.hhs.tanf.non_cash.income_limit.gross.NY']).toBeCloseTo(1.8);
    expect(
      ny['gov.hhs.tanf.non_cash.income_limit.ny.earned_income'],
    ).toBeCloseTo(1.8);
    expect(
      ny['gov.hhs.tanf.non_cash.income_limit.ny.dependent_care'],
    ).toBeUndefined();
    const ny250 = buildReformDict(
      ['snap_reform'],
      { snap_reform: { gross_income_limit: 250 } },
      2026,
      'NY',
    );
    expect(
      ny250['gov.hhs.tanf.non_cash.income_limit.ny.dependent_care'],
    ).toBeCloseTo(2.5);
  });

  it('wires the NY per-tier SNAP gross-limit sliders', () => {
    const NY_BASE = 'gov.hhs.tanf.non_cash.income_limit.gross.NY';
    const NY_EARNED = 'gov.hhs.tanf.non_cash.income_limit.ny.earned_income';
    const NY_DEPCARE = 'gov.hhs.tanf.non_cash.income_limit.ny.dependent_care';
    // Untouched tiers are a no-op.
    expect(buildReformDict(['snap_reform'], undefined, 2026, 'NY')).toEqual({});
    expect(
      buildReformDict(
        ['snap_reform'],
        {
          snap_reform: {
            ny_gross_limit_base: 130,
            ny_gross_limit_earned: 150,
            ny_gross_limit_dependent_care: 200,
          },
        },
        2026,
        'NY',
      ),
    ).toEqual({});
    // Raising one tier emits only that tier…
    const earned = buildReformDict(
      ['snap_reform'],
      { snap_reform: { ny_gross_limit_earned: 180 } },
      2026,
      'NY',
    );
    expect(earned[NY_EARNED]).toBeCloseTo(1.8);
    expect(earned[NY_BASE]).toBeUndefined();
    expect(earned[NY_DEPCARE]).toBeUndefined();
    const depCare = buildReformDict(
      ['snap_reform'],
      { snap_reform: { ny_gross_limit_dependent_care: 250 } },
      2026,
      'NY',
    );
    expect(depCare[NY_DEPCARE]).toBeCloseTo(2.5);
    expect(depCare[NY_BASE]).toBeUndefined();
    // …except tiers stay monotone: a base raised past a higher tier
    // drags that tier up with it.
    const base170 = buildReformDict(
      ['snap_reform'],
      { snap_reform: { ny_gross_limit_base: 170 } },
      2026,
      'NY',
    );
    expect(base170[NY_BASE]).toBeCloseTo(1.7);
    expect(base170[NY_EARNED]).toBeCloseTo(1.7);
    expect(base170[NY_DEPCARE]).toBeUndefined();
    const base220 = buildReformDict(
      ['snap_reform'],
      { snap_reform: { ny_gross_limit_base: 220 } },
      2026,
      'NY',
    );
    expect(base220[NY_BASE]).toBeCloseTo(2.2);
    expect(base220[NY_EARNED]).toBeCloseTo(2.2);
    expect(base220[NY_DEPCARE]).toBeCloseTo(2.2);
    // Per-tier raises are BBCE levers only — no federal-limit emission.
    expect(base220['gov.usda.snap.income.limit.gross']).toBeUndefined();
  });

  it('emits a changed state-CTC amount and nothing else', () => {
    const reform = buildReformDict(
      ['dc_ctc'],
      { dc_ctc: { amount: 2000 } },
      2026,
    );
    expect(reform['gov.states.dc.tax.income.credits.ctc.amount']).toBe(2000);
    // Unchanged thresholds are NOT emitted (no-op preserves baseline).
    expect(
      reform['gov.states.dc.tax.income.credits.ctc.income_threshold.SINGLE'],
    ).toBeUndefined();
  });

  it('converts a state-CTC percentage rate to a /1 value', () => {
    const reform = buildReformDict(['il_ctc'], { il_ctc: { rate: 60 } }, 2026);
    expect(reform['gov.states.il.tax.income.credits.ctc.rate']).toBeCloseTo(0.6);
  });

  it('produces an empty reform when a state CTC is selected but unchanged', () => {
    expect(buildReformDict(['vt_ctc'], undefined, 2026)).toEqual({});
    expect(
      buildReformDict(['vt_ctc'], { vt_ctc: { amount: 1000 } }, 2026),
    ).toEqual({}); // 1000 == current-law default -> no-op
  });

  it('emits the Rhode Island CTC amount/age (no-op at current law)', () => {
    // The RI editor is year-gated to 2027+ (the credit begins TY2027 and
    // there is no enactment lever for earlier years) — so all semantics are
    // asserted at 2027.
    const reform = buildReformDict(['ri_ctc'], { ri_ctc: { amount: 500 } }, 2027);
    expect(reform['gov.states.ri.tax.income.credits.ctc.amount']).toBe(500);
    const aged = buildReformDict(['ri_ctc'], { ri_ctc: { age: 17 } }, 2027);
    expect(aged['gov.states.ri.tax.income.credits.ctc.age_limit']).toBe(17);
    // The enacted $330 / age 18 ARE 2027 current law -> no-op.
    expect(
      buildReformDict(['ri_ctc'], { ri_ctc: { amount: 330, age: 18 } }, 2027),
    ).toEqual({});
  });

  it('sets all five filing-status paths for a Colorado bracket tier', () => {
    const reform = buildReformDict(['co_ctc'], { co_ctc: { tier1: 2000 } }, 2026);
    for (const s of ['single', 'joint', 'head_of_household', 'separate', 'surviving_spouse']) {
      expect(reform[`gov.states.co.tax.income.credits.ctc.amount.${s}[0].amount`]).toBe(2000);
    }
  });

  it('emits the Massachusetts child & family credit amount (no-op when unchanged)', () => {
    const reform = buildReformDict(['ma_ctc'], { ma_ctc: { amount: 600 } }, 2026);
    expect(reform['gov.states.ma.tax.income.credits.child_and_family.amount']).toBe(600);
    expect(buildReformDict(['ma_ctc'], { ma_ctc: { amount: 440 } }, 2026)).toEqual({});
  });

  it('emits the Massachusetts child age limit (no-op at the current limit of 13)', () => {
    const reform = buildReformDict(['ma_ctc'], { ma_ctc: { age: 14 } }, 2026);
    expect(reform['gov.states.ma.tax.income.credits.child_and_family.child_age_limit']).toBe(14);
    // The amount and the age limit are independent inputs.
    const both = buildReformDict(['ma_ctc'], { ma_ctc: { amount: 600, age: 14 } }, 2026);
    expect(both['gov.states.ma.tax.income.credits.child_and_family.amount']).toBe(600);
    expect(both['gov.states.ma.tax.income.credits.child_and_family.child_age_limit']).toBe(14);
    expect(buildReformDict(['ma_ctc'], { ma_ctc: { age: 13 } }, 2026)).toEqual({});
  });

  it('edits New Jersey CTC bracket amounts AND income thresholds independently', () => {
    const C = 'gov.states.nj.tax.income.credits.ctc.amount';
    // A tier amount (bracket index → [i].amount).
    expect(
      buildReformDict(['nj_ctc'], { nj_ctc: { tier1: 1200 } }, 2026)[`${C}[0].amount`],
    ).toBe(1200);
    // The new top tier ($80k+) amount.
    expect(
      buildReformDict(['nj_ctc'], { nj_ctc: { tier6: 100 } }, 2026)[`${C}[5].amount`],
    ).toBe(100);
    // An income threshold between tiers (bracket index → [i].threshold).
    expect(
      buildReformDict(['nj_ctc'], { nj_ctc: { threshold2: 35000 } }, 2026)[`${C}[1].threshold`],
    ).toBe(35000);
    expect(
      buildReformDict(['nj_ctc'], { nj_ctc: { threshold6: 90000 } }, 2026)[`${C}[5].threshold`],
    ).toBe(90000);
    // Amount and threshold together emit exactly those two params.
    expect(
      buildReformDict(['nj_ctc'], { nj_ctc: { tier3: 700, threshold3: 45000 } }, 2026),
    ).toEqual({
      [`${C}[2].amount`]: 700,
      [`${C}[2].threshold`]: 45000,
    });
    // Unchanged values are a no-op (tier 1 default is the enacted
    // P.L.2026 c.26 amount, $1,250).
    expect(
      buildReformDict(['nj_ctc'], { nj_ctc: { threshold2: 30000, tier1: 1250 } }, 2026),
    ).toEqual({});
  });

  it('sets a bracket-indexed amount for New Mexico', () => {
    const reform = buildReformDict(['nm_ctc'], { nm_ctc: { tier1: 1000 } }, 2026);
    expect(reform['gov.states.nm.tax.income.credits.ctc.amount[0].amount']).toBe(1000);
  });

  it('NY 2026: emits only a changed post-2024 amount', () => {
    const reform = buildReformDict(['ny_ctc'], { ny_ctc: { young_amount: 2000 } }, 2026);
    expect(reform['gov.states.ny.tax.income.credits.ctc.post_2024.amount[0].amount']).toBe(2000);
    expect(reform['gov.states.ny.tax.income.credits.ctc.post_2024.in_effect']).toBeUndefined();
  });

  it('NY 2028 without extend is a no-op (reverts to the regular credit)', () => {
    expect(buildReformDict(['ny_ctc'], { ny_ctc: { young_amount: 2000 } }, 2028)).toEqual({});
  });

  it('NY 2028 with extend restores the full post-2024 block', () => {
    const reform = buildReformDict(['ny_ctc'], { ny_ctc: { extend: 1 } }, 2028);
    const P = 'gov.states.ny.tax.income.credits.ctc.post_2024';
    expect(reform[`${P}.in_effect`]).toBe(true);
    expect(reform[`${P}.amount[0].amount`]).toBe(1000);
    expect(reform[`${P}.amount[1].amount`]).toBe(500);
    expect(reform[`${P}.phase_out.threshold.HEAD_OF_HOUSEHOLD`]).toBe(75000);
    // Increment phase-out: $16.50 reduction per $1,000 AGI increment.
    expect(reform[`${P}.phase_out.rate`]).toBe(16.5);
    expect(reform[`${P}.phase_out.increment`]).toBe(1000);
  });

  it('wires Minnesota WFC phase-in rate (percent -> /1) via the structured EITC', () => {
    const reform = buildReformDict(['mn_eitc'], { mn_eitc: { phase_in_rate: 8 } }, 2026);
    expect(
      reform['gov.states.mn.tax.income.credits.cwfc.wfc.phase_in[0].rate'],
    ).toBeCloseTo(0.08);
  });

  it('sets a bracket-indexed Minnesota WFC additional amount', () => {
    const reform = buildReformDict(
      ['mn_eitc'],
      { mn_eitc: { additional_2_children: 3000 } },
      2026,
    );
    expect(
      reform['gov.states.mn.tax.income.credits.cwfc.wfc.additional.amount[2].amount'],
    ).toBe(3000);
  });

  it('is a no-op when the Minnesota WFC is selected but unchanged', () => {
    expect(buildReformDict(['mn_eitc'], undefined, 2026)).toEqual({});
    // 4% phase-in is current law -> no param emitted.
    expect(
      buildReformDict(['mn_eitc'], { mn_eitc: { phase_in_rate: 4 } }, 2026),
    ).toEqual({});
  });

  it('wires Washington WFTC per-child amounts (no income tax)', () => {
    const reform = buildReformDict(['wa_eitc'], { wa_eitc: { amount_1_child: 1000 } }, 2026);
    expect(
      reform['gov.states.wa.tax.income.credits.working_families_tax_credit.amount[1].amount'],
    ).toBe(1000);
  });

  it('wires Wisconsin EITC per-child-count match rates (percent -> /1)', () => {
    const reform = buildReformDict(
      ['wi_eitc'],
      { wi_eitc: { match_2_children: 20 } },
      2026,
    );
    expect(
      reform['gov.states.wi.tax.income.credits.earned_income.fraction[2].amount'],
    ).toBeCloseTo(0.2);
    // Unchanged brackets emit nothing.
    expect(
      reform['gov.states.wi.tax.income.credits.earned_income.fraction[1].amount'],
    ).toBeUndefined();
  });

  it('wires both Oregon EITC rates (young child / no young child)', () => {
    const reform = buildReformDict(
      ['or_eitc'],
      { or_eitc: { match_young_child: 15, match_no_young_child: 11 } },
      2026,
    );
    expect(
      reform['gov.states.or.tax.income.credits.eitc.match.has_young_child'],
    ).toBeCloseTo(0.15);
    expect(
      reform['gov.states.or.tax.income.credits.eitc.match.no_young_child'],
    ).toBeCloseTo(0.11);
  });

  it('is a no-op when WI/OR rates are left at current law', () => {
    expect(buildReformDict(['wi_eitc'], { wi_eitc: { match_3_children: 34 } }, 2026)).toEqual({});
    expect(buildReformDict(['or_eitc'], { or_eitc: { match_young_child: 17 } }, 2026)).toEqual({});
  });

  it('raises the GA CTC amount to match a larger refundable portion', () => {
    const AMOUNT = 'gov.states.ga.tax.income.credits.ctc.amount';
    const REFUNDABLE = 'gov.contrib.states.ga.ctc.refundable.amount';
    // Refundable cap above the untouched $250 credit: the credit follows.
    const raised = buildReformDict(
      ['ga_ctc'],
      { ga_ctc: { make_refundable: 1, refundable_amount: 500 } },
      2026,
    );
    expect(raised['gov.contrib.states.ga.ctc.refundable.in_effect']).toBe(true);
    expect(raised[REFUNDABLE]).toBe(500);
    expect(raised[AMOUNT]).toBe(500);
    // Refundable cap at or below the credit: the credit stays put.
    const partial = buildReformDict(
      ['ga_ctc'],
      { ga_ctc: { make_refundable: 1, amount: 600, refundable_amount: 400 } },
      2026,
    );
    expect(partial[REFUNDABLE]).toBe(400);
    expect(partial[AMOUNT]).toBe(600);
  });

  it('makes a nonrefundable EITC refundable only when the checkbox is set', () => {
    const IN_EFFECT =
      'gov.contrib.states.mo.child_poverty_impact_dashboard.eitc.in_effect';
    const MATCH = 'gov.states.mo.tax.income.credits.wftc.match';
    // Checkbox on + slider moved: flip the contrib flag AND set the match.
    const refundable = buildReformDict(
      ['mo_eitc'],
      { mo_eitc: { make_refundable: 1, match_rate: 25 } },
      2026,
    );
    expect(refundable[IN_EFFECT]).toBe(true);
    expect(refundable[MATCH]).toBeCloseTo(0.25);
    // Checkbox off: adjust the (still nonrefundable) match, no contrib flag.
    const stillNonrefundable = buildReformDict(
      ['mo_eitc'],
      { mo_eitc: { match_rate: 25 } },
      2026,
    );
    expect(stillNonrefundable[IN_EFFECT]).toBeUndefined();
    expect(stillNonrefundable[MATCH]).toBeCloseTo(0.25);
  });

  it('adjusts the SC EITC cap and leaves the match at current law', () => {
    const reform = buildReformDict(['sc_eitc'], { sc_eitc: { eitc_cap: 1000 } }, 2026);
    expect(reform['gov.states.sc.tax.income.credits.eitc.max']).toBe(1000);
    expect(reform['gov.states.sc.tax.income.credits.eitc.rate']).toBeCloseTo(1.25);
  });

  it('eliminates the SC EITC cap (raises it to $1B), overriding any amount', () => {
    const reform = buildReformDict(
      ['sc_eitc'],
      { sc_eitc: { eliminate_cap: 1, eitc_cap: 1000 } },
      2026,
    );
    expect(reform['gov.states.sc.tax.income.credits.eitc.max']).toBe(1_000_000_000);
  });

  it('does not touch the SC cap when neither cap control is used', () => {
    const reform = buildReformDict(['sc_eitc'], undefined, 2026);
    expect(reform['gov.states.sc.tax.income.credits.eitc.max']).toBeUndefined();
  });

  it('activates the American Family Act via its contrib flag', () => {
    const reform = buildReformDict(['federal_afa'], undefined, 2026);
    expect(reform['gov.contrib.congress.afa.in_effect']).toBe(true);
  });

  it('wires the Tax Cuts for Workers Act childless-EITC expansion', () => {
    const reform = buildReformDict(['federal_tax_cuts_for_workers'], undefined, 2026);
    expect(reform['gov.irs.credits.eitc.max[0].amount']).toBe(1502);
    expect(reform['gov.irs.credits.eitc.phase_in_rate[0].amount']).toBeCloseTo(0.153);
    expect(reform['gov.irs.credits.eitc.phase_out.rate[0].amount']).toBeCloseTo(0.153);
    expect(reform['gov.irs.credits.eitc.eligibility.age.min']).toBe(19);
    expect(reform['gov.irs.credits.eitc.eligibility.age.max']).toBe(200);
  });

  it('activates the Working Parents Tax Relief Act via its contrib flag', () => {
    const reform = buildReformDict(['federal_working_parents_tax_relief'], undefined, 2026);
    expect(
      reform['gov.contrib.congress.mcdonald_rivet.working_parents_tax_relief_act.in_effect'],
    ).toBe(true);
  });

  it('NY 2028 without extend edits the regular (old-format) credit', () => {
    const reform = buildReformDict(
      ['ny_ctc'],
      { ny_ctc: { percent: 50, minimum: 200 } },
      2028,
    );
    expect(reform['gov.states.ny.tax.income.credits.ctc.amount.percent']).toBeCloseTo(0.5);
    expect(reform['gov.states.ny.tax.income.credits.ctc.amount.minimum']).toBe(200);
    // The age-based post-2024 block is NOT touched when not extending.
    expect(reform['gov.states.ny.tax.income.credits.ctc.post_2024.in_effect']).toBeUndefined();
  });

  it('throws on an unknown / unwired reform option', () => {
    expect(() => buildReformDict(['snap_increase_15'], undefined, 2026)).toThrow(
      /Unknown or unwired/,
    );
  });

  // ---- Maine CTC (the "Dependent Exemption Tax Credit") -----------------
  it('emits the Maine CTC base amount, young-child multiplier, and phase-out', () => {
    const D = 'gov.states.me.tax.income.credits.dependent_exemption';
    const reform = buildReformDict(
      ['me_ctc'],
      {
        me_ctc: {
          amount: 500,
          young_child_multiplier: 3,
          phaseout_start: 50000,
        },
      },
      2026,
    );
    expect(reform[`${D}.amount`]).toBe(500);
    expect(reform[`${D}.multiplier[0].amount`]).toBe(3);
    // Phase-out start: the UI value applies to SINGLE (the labelled
    // status); the other statuses keep their statutory spread, shifted by
    // the same delta (offset-preserving multi-path emission) — one slider
    // must not collapse ME's per-status schedule to a single number.
    const delta = 50000 - 102323; // ui value − 2026 SINGLE current law
    expect(reform[`${D}.phase_out.start.SINGLE`]).toBe(50000);
    expect(reform[`${D}.phase_out.start.SEPARATE`]).toBeCloseTo(76742 + delta, -1);
    expect(reform[`${D}.phase_out.start.HEAD_OF_HOUSEHOLD`]).toBeCloseTo(127903 + delta, -1);
    expect(reform[`${D}.phase_out.start.JOINT`]).toBeCloseTo(153484 + delta, -1);
    expect(reform[`${D}.phase_out.start.SURVIVING_SPOUSE`]).toBeCloseTo(153484 + delta, -1);
  });

  it('is a no-op when the Maine CTC is left at current law', () => {
    expect(buildReformDict(['me_ctc'], undefined, 2026)).toEqual({});
    // 2026 current law is $310 (the registry's $305 was the 2025 value).
    expect(
      buildReformDict(['me_ctc'], { me_ctc: { amount: 310, young_child_multiplier: 2 } }, 2026),
    ).toEqual({});
  });

  // ---- Dependent exemption / credit conversion --------------------------
  it('eliminates a baseline-param dependent exemption (NY → $0)', () => {
    const reform = buildReformDict(
      ['ny_dependent_exemption'],
      { ny_dependent_exemption: { eliminate: 1 } },
      2026,
    );
    expect(reform['gov.states.ny.tax.income.exemptions.dependent']).toBe(0);
  });

  it('partially repeals a baseline dependent exemption by lowering the amount', () => {
    const reform = buildReformDict(
      ['ny_dependent_exemption'],
      { ny_dependent_exemption: { amount: 500 } },
      2026,
    );
    expect(reform['gov.states.ny.tax.income.exemptions.dependent']).toBe(500);
  });

  it('is a no-op when a baseline dependent exemption is left at current law', () => {
    // NY current per-dependent amount is $1,000.
    expect(
      buildReformDict(
        ['ny_dependent_exemption'],
        { ny_dependent_exemption: { amount: 1000 } },
        2026,
      ),
    ).toEqual({});
    expect(buildReformDict(['ny_dependent_exemption'], undefined, 2026)).toEqual({});
  });

  it('eliminates a contrib dependent exemption (RI → flag on, amount 0)', () => {
    const reform = buildReformDict(
      ['ri_dependent_exemption'],
      { ri_dependent_exemption: { eliminate: 1 } },
      2026,
    );
    expect(reform['gov.contrib.states.ri.dependent_exemption.in_effect']).toBe(true);
    expect(reform['gov.contrib.states.ri.dependent_exemption.amount']).toBe(0);
  });

  it('re-prices a contrib dependent exemption (RI → flag on, new amount)', () => {
    const reform = buildReformDict(
      ['ri_dependent_exemption'],
      { ri_dependent_exemption: { amount: 2000 } },
      2026,
    );
    expect(reform['gov.contrib.states.ri.dependent_exemption.in_effect']).toBe(true);
    expect(reform['gov.contrib.states.ri.dependent_exemption.amount']).toBe(2000);
  });

  it('eliminates the South Carolina dependent exemption AND its young-child deduction', () => {
    const reform = buildReformDict(
      ['sc_dependent_exemption'],
      { sc_dependent_exemption: { eliminate: 1 } },
      2026,
    );
    // SC stacks a dependent exemption (§12-6-1140) and a young-child deduction
    // (§12-6-1160); a full repeal zeroes both amounts.
    expect(
      reform['gov.states.sc.tax.income.deductions.dependent_exemption.amount'],
    ).toBe(0);
    expect(reform['gov.states.sc.tax.income.deductions.young_child.amount']).toBe(0);
    // The young-child age limit is a threshold, so it is left untouched.
    expect(
      reform['gov.states.sc.tax.income.deductions.young_child.ineligible_age'],
    ).toBeUndefined();
  });

  it('eliminates a bundled/shared dependent exemption via the broad repeal flag (UT)', () => {
    const reform = buildReformDict(
      ['ut_dependent_exemption'],
      { ut_dependent_exemption: { eliminate: 1 } },
      2026,
    );
    expect(
      reform['gov.contrib.repeal_state_dependent_exemptions.in_effect'],
    ).toBe(true);
  });

  it('is a no-op for a repeal-only dependent exemption when not eliminated', () => {
    expect(buildReformDict(['sc_dependent_exemption'], undefined, 2026)).toEqual({});
    // A repeal-only state ignores any amount value (it is not editable).
    expect(
      buildReformDict(['nc_dependent_exemption'], { nc_dependent_exemption: { amount: 500 } }, 2026),
    ).toEqual({});
  });

  it('applies the dependent-exemption edit only to dependents under the age cap', () => {
    // With the age cap on, the eliminate routes through the contrib reform and
    // sets the age_limit, so only dependents under the chosen age are affected.
    expect(
      buildReformDict(
        ['ri_dependent_exemption'],
        { ri_dependent_exemption: { eliminate: 1, age_limit_enabled: 1, age_limit_age: 18 } },
        2026,
      ),
    ).toEqual({
      'gov.contrib.states.ri.dependent_exemption.in_effect': true,
      'gov.contrib.states.ri.dependent_exemption.age_limit.in_effect': true,
      'gov.contrib.states.ri.dependent_exemption.age_limit.threshold': 18,
      'gov.contrib.states.ri.dependent_exemption.amount': 0,
    });
  });

  it('routes the OR age-split through the dependent exemption credit contrib', () => {
    // The under-18 repeal (zero for young dependents, baseline preserved for
    // older ones — the OR contrib folds excluded dependents back into the
    // regular exemption credit).
    expect(
      buildReformDict(
        ['or_dependent_exemption'],
        { or_dependent_exemption: { eliminate: 1, age_limit_enabled: 1, age_limit_age: 18 } },
        2026,
      ),
    ).toEqual({
      'gov.contrib.states.or.dependent_exemption_credit.in_effect': true,
      'gov.contrib.states.or.dependent_exemption_credit.age_limit.in_effect': true,
      'gov.contrib.states.or.dependent_exemption_credit.age_limit.threshold': 18,
      'gov.contrib.states.or.dependent_exemption_credit.amount': 0,
    });
  });

  it('edits a stepped dependent exemption bracket threshold and amount', () => {
    // AL's per-dependent exemption is AGI-stepped; each tier amount AND the
    // AGI cutoffs are now editable. Changing the middle-tier cutoff and the
    // top-tier amount emits exactly those bracket params (others untouched).
    expect(
      buildReformDict(
        ['al_dependent_exemption'],
        { al_dependent_exemption: { threshold_mid: 30000, amount_high: 250 } },
        2026,
      ),
    ).toEqual({
      'gov.states.al.tax.income.exemptions.dependent[1].threshold': 30000,
      'gov.states.al.tax.income.exemptions.dependent[2].amount': 250,
    });
  });

  // ---- us#8816 age gates (PE-US 1.756.0): 12 new states + AR ---------------
  it('age-gates a flat baseline dependent exemption via the new contrib (NY)', () => {
    const C = 'gov.contrib.states.ny.dependent_exemption';
    expect(
      buildReformDict(
        ['ny_dependent_exemption'],
        { ny_dependent_exemption: { age_limit_enabled: 1, age_limit_age: 17 } },
        2026,
      ),
    ).toEqual({
      [`${C}.in_effect`]: true,
      [`${C}.age_limit.in_effect`]: true,
      [`${C}.age_limit.threshold`]: 17,
      // The amount is untouched, so the reform carries current law's.
      [`${C}.amount`]: 1000,
    });
  });

  it('age-gates a stepped state without flattening its untouched brackets (AL)', () => {
    const C = 'gov.contrib.states.al.dependent_exemption';
    // No amount edit: the contrib amount stays at its -1 sentinel (baseline
    // AGI-stepped schedule), so only the gate params emit.
    expect(
      buildReformDict(
        ['al_dependent_exemption'],
        { al_dependent_exemption: { age_limit_enabled: 1 } },
        2026,
      ),
    ).toEqual({
      [`${C}.in_effect`]: true,
      [`${C}.age_limit.in_effect`]: true,
      [`${C}.age_limit.threshold`]: 18,
    });
    // Baseline bracket edits still compose (read through the sentinel).
    const combo = buildReformDict(
      ['al_dependent_exemption'],
      { al_dependent_exemption: { age_limit_enabled: 1, amount_mid: 400 } },
      2026,
    );
    expect(combo['gov.states.al.tax.income.exemptions.dependent[1].amount']).toBe(400);
    expect(combo[`${C}.amount`]).toBeUndefined();
  });

  it('age-gates the AR dependent credit through its existing contrib', () => {
    const C = 'gov.contrib.states.ar.dependent_credit';
    expect(
      buildReformDict(
        ['ar_dependent_exemption'],
        { ar_dependent_exemption: { age_limit_enabled: 1, age_limit_age: 6 } },
        2026,
      ),
    ).toEqual({
      [`${C}.in_effect`]: true,
      [`${C}.age_limit.in_effect`]: true,
      [`${C}.age_limit.threshold`]: 6,
      [`${C}.amount`]: 29,
    });
  });

  it('sends the exact current-law amount when only the age toggle is on (MI, NE)', () => {
    // The contrib's own default drifts from current law: MI's is $5,950 in
    // 2026 where the law says $5,900, NE's $174.97 where the law says $176.
    const mi = 'gov.contrib.states.mi.dependent_exemption.amount';
    const ne = 'gov.contrib.states.ne.dependent_exemption.amount';
    const toggle = { age_limit_enabled: 1 };
    expect(buildReformDict(['mi_dependent_exemption'], { mi_dependent_exemption: toggle }, 2026)[mi]).toBe(5900);
    expect(buildReformDict(['mi_dependent_exemption'], { mi_dependent_exemption: toggle }, 2028)[mi]).toBe(6200);
    // The exact engine value, not the editor's rounded $181.
    expect(
      buildReformDict(['ne_dependent_exemption'], { ne_dependent_exemption: toggle }, 2027)[ne],
    ).toBeCloseTo(181.353, 3);
    // Eliminate and an edited amount still win.
    expect(
      buildReformDict(['mi_dependent_exemption'], { mi_dependent_exemption: { ...toggle, eliminate: 1 } }, 2026)[mi],
    ).toBe(0);
    expect(
      buildReformDict(['mi_dependent_exemption'], { mi_dependent_exemption: { ...toggle, amount: 4000 } }, 2026)[mi],
    ).toBe(4000);
  });

  it('edits and eliminates AL across its three AGI brackets', () => {
    const D = 'gov.states.al.tax.income.exemptions.dependent';
    const elim = buildReformDict(
      ['al_dependent_exemption'],
      { al_dependent_exemption: { eliminate: 1 } },
      2026,
    );
    expect(elim[`${D}[0].amount`]).toBe(0);
    expect(elim[`${D}[1].amount`]).toBe(0);
    expect(elim[`${D}[2].amount`]).toBe(0);
    // Editing just the top (under-$50k) tier emits only that bracket.
    const edit = buildReformDict(
      ['al_dependent_exemption'],
      { al_dependent_exemption: { amount: 2000 } },
      2026,
    );
    expect(edit[`${D}[0].amount`]).toBe(2000);
    expect(edit[`${D}[1].amount`]).toBeUndefined();
  });

  it('edits the AZ dependent credit by age bracket', () => {
    const reform = buildReformDict(
      ['az_dependent_exemption'],
      { az_dependent_exemption: { amount: 200, amount_older: 50 } },
      2026,
    );
    expect(reform['gov.states.az.tax.income.credits.dependent_credit.amount[0].amount']).toBe(200);
    expect(reform['gov.states.az.tax.income.credits.dependent_credit.amount[1].amount']).toBe(50);
  });

  it('edits the scalar MN dependent exemption (no-op at current law)', () => {
    expect(
      buildReformDict(['mn_dependent_exemption'], { mn_dependent_exemption: { amount: 3000 } }, 2026)[
        'gov.states.mn.tax.income.exemptions.amount'
      ],
    ).toBe(3000);
    expect(buildReformDict(['mn_dependent_exemption'], undefined, 2026)).toEqual({});
  });

  it('UT is eliminate-only via the repeal flag (shared personal-exemption amount)', () => {
    const reform = buildReformDict(
      ['ut_dependent_exemption'],
      { ut_dependent_exemption: { eliminate: 1 } },
      2026,
    );
    expect(reform['gov.contrib.repeal_state_dependent_exemptions.in_effect']).toBe(true);
    // It does NOT touch the shared personal-exemption amount param.
    expect(
      reform['gov.states.ut.tax.income.credits.taxpayer.personal_exemption'],
    ).toBeUndefined();
  });

  it('eliminates both NJ dependent exemptions (regular + college)', () => {
    const reform = buildReformDict(
      ['nj_dependent_exemption'],
      { nj_dependent_exemption: { eliminate: 1 } },
      2026,
    );
    expect(reform['gov.states.nj.tax.income.exemptions.dependents.amount']).toBe(0);
    expect(
      reform['gov.states.nj.tax.income.exemptions.dependents_attending_college.amount'],
    ).toBe(0);
  });

  it('edits only the NJ college-dependent exemption when changed alone', () => {
    const reform = buildReformDict(
      ['nj_dependent_exemption'],
      { nj_dependent_exemption: { college_amount: 2000 } },
      2026,
    );
    expect(
      reform['gov.states.nj.tax.income.exemptions.dependents_attending_college.amount'],
    ).toBe(2000);
    // The regular dependent exemption is left at current law (not emitted).
    expect(
      reform['gov.states.nj.tax.income.exemptions.dependents.amount'],
    ).toBeUndefined();
  });

  // ---- Review PR: newly-exposed CTC levers -----------------------------
  it('emits the Rhode Island CTC per-filing-status phase-out starts, rate, and increment', () => {
    const P = 'gov.states.ri.tax.income.credits.ctc.phase_out';
    const reform = buildReformDict(
      ['ri_ctc'],
      { ri_ctc: { threshold_single: 100000, threshold_joint: 120000, phaseout_rate: 30, phaseout_increment: 4000 } },
      2027,
    );
    // Phase-out starts are set per filing status.
    expect(reform[`${P}.threshold.SINGLE`]).toBe(100000);
    expect(reform[`${P}.threshold.JOINT`]).toBe(120000);
    // The increment fans to all five filing statuses, offset-preserving:
    // JOINT's statutory increment is $3,590 (vs $2,875 for the others), so
    // it keeps its +$715 spread instead of being flattened to the UI value.
    for (const st of ['SINGLE', 'SEPARATE', 'HEAD_OF_HOUSEHOLD', 'SURVIVING_SPOUSE']) {
      expect(reform[`${P}.increment.${st}`]).toBe(4000);
    }
    expect(reform[`${P}.increment.JOINT`]).toBe(4715);
    expect(reform[`${P}.rate`]).toBeCloseTo(0.3);
    // Current-law (2027) defaults are a no-op (single 88,500 / joint 110,640).
    expect(
      buildReformDict(
        ['ri_ctc'],
        { ri_ctc: { threshold_single: 88500, threshold_joint: 110640, phaseout_rate: 20, phaseout_increment: 2875 } },
        2027,
      ),
    ).toEqual({});
  });

  it('emits the California young-child phase-out reduction amount', () => {
    const reform = buildReformDict(['ca_ctc'], { ca_ctc: { phaseout_amount: 40 } }, 2026);
    expect(reform['gov.states.ca.tax.income.credits.young_child.phase_out.amount']).toBe(40);
    expect(buildReformDict(['ca_ctc'], { ca_ctc: { phaseout_amount: 21.71 } }, 2026)).toEqual({});
  });

  it('emits the DC CTC phase-out reduction amount', () => {
    const reform = buildReformDict(['dc_ctc'], { dc_ctc: { phaseout_amount: 100 } }, 2026);
    expect(reform['gov.states.dc.tax.income.credits.ctc.phase_out.amount']).toBe(100);
    expect(buildReformDict(['dc_ctc'], { dc_ctc: { phaseout_amount: 50 } }, 2026)).toEqual({});
  });

  it('emits the Maryland CTC phase-out end (max AGI) — the live lever in 2025+', () => {
    // NOTE: MD's separate agi_cap ($15k) is vestigial from 2025 (the phase-out
    // structure superseded the hard cliff), so it is deliberately NOT exposed;
    // phase_out.max_agi is the live ceiling that truncates the credit.
    const reform = buildReformDict(['md_ctc'], { md_ctc: { phaseout_max_agi: 40000 } }, 2026);
    expect(reform['gov.states.md.tax.income.credits.ctc.phase_out.max_agi']).toBe(40000);
    expect(
      buildReformDict(['md_ctc'], { md_ctc: { phaseout_max_agi: 24001 } }, 2026),
    ).toEqual({});
  });

  it('sets a Colorado tier income threshold across all five filing statuses', () => {
    const reform = buildReformDict(['co_ctc'], { co_ctc: { threshold1: 30000 } }, 2026);
    // Offset-preserving: JOINT's statutory tier-1 threshold is $10k above
    // the single-filer schedule ($36k vs $26k), so it shifts by the same
    // +$4k delta instead of collapsing to the single-filer value.
    for (const st of ['single', 'head_of_household', 'separate', 'surviving_spouse']) {
      expect(reform[`gov.states.co.tax.income.credits.ctc.amount.${st}[1].threshold`]).toBe(30000);
    }
    expect(reform['gov.states.co.tax.income.credits.ctc.amount.joint[1].threshold']).toBe(40000);
    expect(buildReformDict(['co_ctc'], { co_ctc: { threshold1: 26000 } }, 2026)).toEqual({});
  });

  it('offers the RI CTC editor only from 2027 (credit begins TY2027)', () => {
    // In 2026 the credit does not exist and the editor has no enactment
    // lever, so an amount edit would be structurally inert — hide it.
    expect(
      getReformOptionsForState('RI', 2026).ctc_options.map((o) => o.id),
    ).toEqual([]);
    expect(
      getReformOptionsForState('RI', 2027).ctc_options.map((o) => o.id),
    ).toEqual(['ri_ctc']);
  });

  it('offers CO both the CTC and the Family Affordability Credit', () => {
    expect(
      getReformOptionsForState('CO', 2026).ctc_options.map((o) => o.id),
    ).toEqual(['co_ctc', 'co_fac']);
  });

  it('appends the CA non-refundability note to the exemption description', () => {
    const opt = getReformOptionsForState('CA', 2026)
      .dependent_exemption_options[0];
    expect(opt.description).toContain('non-refundable credit against tax');
  });

  it('wires the Colorado Family Affordability Credit (no-op at current law)', () => {
    const F = 'gov.states.co.tax.income.credits.family_affordability';
    // Untouched defaults are a no-op. Current law pays $0 from 2026 (the
    // revenue trigger isn't met).
    expect(
      buildReformDict(
        ['co_fac'],
        { co_fac: { amount: 0, older_child_share: 75, phaseout_start: 16000 } },
        2026,
      ),
    ).toEqual({});
    // Base amount + older-child share emit their paths (percent -> /1).
    const reform = buildReformDict(
      ['co_fac'],
      { co_fac: { amount: 4000, older_child_share: 100 } },
      2026,
    );
    expect(reform[`${F}.amount`]).toBe(4000);
    expect(reform[`${F}.age_multiplier[1].amount`]).toBe(1);
    // Phase-down start is offset-preserving: JOINT keeps its statutory
    // $10k-higher threshold ($26k vs $16k in 2026).
    const shifted = buildReformDict(
      ['co_fac'],
      { co_fac: { phaseout_start: 20000 } },
      2026,
    );
    expect(shifted[`${F}.reduction.threshold.SINGLE`]).toBe(20000);
    expect(shifted[`${F}.reduction.threshold.JOINT`]).toBe(30000);
    // 2028: the thresholds uprate ($17k single / $28k joint), so the same
    // $20k edit anchors to the 2028 law.
    const y2028 = buildReformDict(
      ['co_fac'],
      { co_fac: { phaseout_start: 20000 } },
      2028,
    );
    expect(y2028[`${F}.reduction.threshold.SINGLE`]).toBe(20000);
    expect(y2028[`${F}.reduction.threshold.JOINT`]).toBe(31000);
  });

  it('edits a New Mexico bracket income threshold (no-op at current law)', () => {
    const reform = buildReformDict(['nm_ctc'], { nm_ctc: { threshold1: 30000 } }, 2026);
    expect(reform['gov.states.nm.tax.income.credits.ctc.amount[1].threshold']).toBe(30000);
    expect(buildReformDict(['nm_ctc'], { nm_ctc: { threshold1: 25000 } }, 2026)).toEqual({});
  });

  it('emits the NY post-2024 age-tier boundaries (2026)', () => {
    const P = 'gov.states.ny.tax.income.credits.ctc.post_2024';
    const reform = buildReformDict(['ny_ctc'], { ny_ctc: { split_age: 5, max_age: 18 } }, 2026);
    expect(reform[`${P}.amount[1].threshold`]).toBe(5);
    expect(reform[`${P}.amount[2].threshold`]).toBe(18);
    // Defaults (split at 4, ineligible at 17) are a no-op.
    expect(buildReformDict(['ny_ctc'], { ny_ctc: { split_age: 4, max_age: 17 } }, 2026)).toEqual({});
  });

  it('restores the NY age-tier boundaries when extending post-2027', () => {
    const P = 'gov.states.ny.tax.income.credits.ctc.post_2024';
    const reform = buildReformDict(['ny_ctc'], { ny_ctc: { extend: 1, split_age: 5, max_age: 18 } }, 2028);
    expect(reform[`${P}.amount[1].threshold`]).toBe(5);
    expect(reform[`${P}.amount[2].threshold`]).toBe(18);
  });

  it('emits the Maine young-child boost age cutoff (no-op at 6)', () => {
    const reform = buildReformDict(['me_ctc'], { me_ctc: { young_child_age: 8 } }, 2026);
    expect(
      reform['gov.states.me.tax.income.credits.dependent_exemption.multiplier[1].threshold'],
    ).toBe(8);
    expect(buildReformDict(['me_ctc'], { me_ctc: { young_child_age: 6 } }, 2026)).toEqual({});
  });

  // ---- Review PR: CT EITC (match + qualifying-child bonus) --------------
  it('wires the Connecticut EITC match and qualifying-child bonus', () => {
    const reform = buildReformDict(
      ['ct_eitc'],
      { ct_eitc: { match_rate: 50, child_bonus: 500 } },
      2026,
    );
    expect(reform['gov.states.ct.tax.income.credits.eitc.match']).toBeCloseTo(0.5);
    expect(
      reform['gov.states.ct.tax.income.credits.eitc.qualifying_child_bonus.amount'],
    ).toBe(500);
    // Current law (40% match, $250 bonus) is a no-op.
    expect(
      buildReformDict(['ct_eitc'], { ct_eitc: { match_rate: 40, child_bonus: 250 } }, 2026),
    ).toEqual({});
  });

  // ---- Review PR: SC young-child deduction (stacked lever) --------------
  it('edits the SC young-child deduction amount and age limit independently', () => {
    const editAmount = buildReformDict(
      ['sc_dependent_exemption'],
      { sc_dependent_exemption: { young_child_amount: 8000 } },
      2026,
    );
    expect(editAmount['gov.states.sc.tax.income.deductions.young_child.amount']).toBe(8000);
    // The main dependent exemption is left at current law.
    expect(
      editAmount['gov.states.sc.tax.income.deductions.dependent_exemption.amount'],
    ).toBeUndefined();
    const editAge = buildReformDict(
      ['sc_dependent_exemption'],
      { sc_dependent_exemption: { young_child_age: 5 } },
      2026,
    );
    expect(editAge['gov.states.sc.tax.income.deductions.young_child.ineligible_age']).toBe(5);
    // No-op at current law (both untouched).
    expect(buildReformDict(['sc_dependent_exemption'], undefined, 2026)).toEqual({});
  });

  // ---- DE / MD dual-rate EITCs (structured) ------------------------------
  it('wires both Delaware EITC rates (refundable + nonrefundable)', () => {
    const reform = buildReformDict(
      ['de_eitc'],
      { de_eitc: { refundable_match: 10, nonrefundable_match: 30 } },
      2026,
    );
    expect(reform['gov.states.de.tax.income.credits.eitc.refundable']).toBeCloseTo(0.1);
    expect(reform['gov.states.de.tax.income.credits.eitc.non_refundable']).toBeCloseTo(0.3);
    expect(
      buildReformDict(['de_eitc'], { de_eitc: { refundable_match: 4.5, nonrefundable_match: 20 } }, 2026),
    ).toEqual({});
  });

  it('wires both Maryland EITC rates (refundable + nonrefundable)', () => {
    const reform = buildReformDict(
      ['md_eitc'],
      { md_eitc: { refundable_match: 60, nonrefundable_match: 70 } },
      2026,
    );
    expect(
      reform['gov.states.md.tax.income.credits.eitc.refundable.married_or_has_child.match'],
    ).toBeCloseTo(0.6);
    expect(
      reform['gov.states.md.tax.income.credits.eitc.non_refundable.married_or_has_child.match'],
    ).toBeCloseTo(0.7);
    expect(
      buildReformDict(['md_eitc'], { md_eitc: { refundable_match: 45, nonrefundable_match: 50 } }, 2026),
    ).toEqual({});
  });

  it('wires the WA WFTC phase-out margins by child count', () => {
    const W = 'gov.states.wa.tax.income.credits.working_families_tax_credit';
    const reform = buildReformDict(
      ['wa_eitc'],
      { wa_eitc: { phaseout_start_below_none: 4000, phaseout_start_below_children: 15000 } },
      2026,
    );
    expect(reform[`${W}.phase_out.start_below_eitc[0].amount`]).toBe(4000);
    expect(reform[`${W}.phase_out.start_below_eitc[1].amount`]).toBe(15000);
    expect(
      buildReformDict(
        ['wa_eitc'],
        { wa_eitc: { phaseout_start_below_none: 2500, phaseout_start_below_children: 5000 } },
        2026,
      ),
    ).toEqual({});
  });

  // ---- UT CTC refundable restructure --------------------------------------
  it('applies the UT CTC restructure only when the toggle is on', () => {
    const U = 'gov.contrib.states.ut.ctc';
    // Toggle off: reform inputs are ignored even if edited.
    expect(
      buildReformDict(['ut_ctc'], { ut_ctc: { refundable_amount: 1000 } }, 2026),
    ).toEqual({});
    // Toggle on at defaults: the flag plus the dashboard's $500 refundable
    // default, which differs from the contrib proposal's $800 and so must
    // emit explicitly.
    expect(buildReformDict(['ut_ctc'], { ut_ctc: { make_refundable: 1 } }, 2026)).toEqual({
      [`${U}.in_effect`]: true,
      [`${U}.refundable.amount`]: 500,
    });
    // Toggle on, fully refundable, larger credit: the single credit-amount
    // input drives both the baseline path and the restructure's amount.
    const full = buildReformDict(
      ['ut_ctc'],
      { ut_ctc: { make_refundable: 1, refundable_amount: 1000, amount: 1200 } },
      2026,
    );
    expect(full[`${U}.in_effect`]).toBe(true);
    expect(full[`${U}.refundable.amount`]).toBe(1000);
    expect(full[`${U}.amount`]).toBe(1200);
    expect(full['gov.states.ut.tax.income.credits.ctc.amount']).toBe(1200);
    // An amount edit alone mirrors into the reform block (refundable stays
    // at the $500 dashboard default).
    const combo = buildReformDict(
      ['ut_ctc'],
      { ut_ctc: { make_refundable: 1, amount: 1500 } },
      2026,
    );
    expect(combo['gov.states.ut.tax.income.credits.ctc.amount']).toBe(1500);
    expect(combo[`${U}.in_effect`]).toBe(true);
    expect(combo[`${U}.amount`]).toBe(1500);
    expect(combo[`${U}.refundable.amount`]).toBe(500);
    // Refundable portion above the credit amount raises the reform amount
    // to match (the refund can never exceed the credit).
    const raised = buildReformDict(
      ['ut_ctc'],
      { ut_ctc: { make_refundable: 1, refundable_amount: 1500 } },
      2026,
    );
    expect(raised[`${U}.refundable.amount`]).toBe(1500);
    expect(raised[`${U}.amount`]).toBe(1500);
    // Legacy share links minted when the restructure had its own
    // reform_amount input still apply it.
    const legacy = buildReformDict(
      ['ut_ctc'],
      { ut_ctc: { make_refundable: 1, reform_amount: 1200 } },
      2026,
    );
    expect(legacy[`${U}.amount`]).toBe(1200);
  });

  it('applies the OK refundability conversion only when the toggle is on', () => {
    const FLAG =
      'gov.contrib.states.ok.child_poverty_impact_dashboard.ctc.in_effect';
    // No-op at current law: selection alone produces no reform.
    expect(buildReformDict(['ok_ctc'], undefined, 2026)).toEqual({});
    // Toggle on alone: just the us#9394 conversion flag.
    expect(
      buildReformDict(['ok_ctc'], { ok_ctc: { make_refundable: 1 } }, 2026),
    ).toEqual({ [FLAG]: true });
    // Toggle plus a rate change: both emit.
    const combo = buildReformDict(
      ['ok_ctc'],
      { ok_ctc: { make_refundable: 1, rate: 10 } },
      2026,
    );
    expect(combo[FLAG]).toBe(true);
    expect(
      combo['gov.states.ok.tax.income.credits.child.ctc_fraction'],
    ).toBe(0.1);
    // Rate change without the toggle leaves the credit nonrefundable.
    const rateOnly = buildReformDict(
      ['ok_ctc'],
      { ok_ctc: { rate: 10 } },
      2026,
    );
    expect(rateOnly[FLAG]).toBeUndefined();
  });

  // ---- Idaho grocery credit ------------------------------------------------
  it('wires the Idaho grocery credit (per-person amount + seniors add-on restore)', () => {
    const G = 'gov.states.id.tax.income.credits.grocery';
    // No-op at current law.
    expect(buildReformDict(['id_grocery_credit'], undefined, 2026)).toEqual({});
    expect(
      buildReformDict(['id_grocery_credit'], { id_grocery_credit: { amount: 155 } }, 2026),
    ).toEqual({});
    // Raise the per-person amount.
    expect(
      buildReformDict(
        ['id_grocery_credit'],
        { id_grocery_credit: { amount: 300 } },
        2026,
      )[`${G}.base.amount`],
    ).toBe(300);
    // Restore the seniors add-on (repealed 2025): flag plus only changed values.
    const aged = buildReformDict(
      ['id_grocery_credit'],
      { id_grocery_credit: { restore_aged: 1, aged_amount: 50 } },
      2026,
    );
    expect(aged[`${G}.aged.in_effect`]).toBe(true);
    expect(aged[`${G}.aged.amount`]).toBe(50);
    expect(aged[`${G}.aged.age_threshold`]).toBeUndefined();
  });

  // ---- OH / UT refundable-EITC activation (fixed in PE-US 1.755.x) --------
  it('makes the OH EITC refundable only when the checkbox is set', () => {
    const IN_EFFECT = 'gov.contrib.states.oh.child_poverty_impact_dashboard.eitc.in_effect';
    const MATCH = 'gov.states.oh.tax.income.credits.eitc.rate';
    const refundable = buildReformDict(
      ['oh_eitc'],
      { oh_eitc: { make_refundable: 1, match_rate: 40 } },
      2026,
    );
    expect(refundable[IN_EFFECT]).toBe(true);
    expect(refundable[MATCH]).toBeCloseTo(0.4);
    const stillNonrefundable = buildReformDict(
      ['oh_eitc'],
      { oh_eitc: { match_rate: 40 } },
      2026,
    );
    expect(stillNonrefundable[IN_EFFECT]).toBeUndefined();
    expect(stillNonrefundable[MATCH]).toBeCloseTo(0.4);
  });

  it('makes the UT EITC refundable only when the checkbox is set', () => {
    const IN_EFFECT = 'gov.contrib.states.ut.child_poverty_impact_dashboard.eitc.in_effect';
    const MATCH = 'gov.states.ut.tax.income.credits.earned_income.rate';
    const refundable = buildReformDict(
      ['ut_eitc'],
      { ut_eitc: { make_refundable: 1, match_rate: 25 } },
      2026,
    );
    expect(refundable[IN_EFFECT]).toBe(true);
    expect(refundable[MATCH]).toBeCloseTo(0.25);
    // Without the checkbox the contrib flag is absent; the match is emitted at
    // its current-law value (the builder's explicit no-op convention).
    const noToggle = buildReformDict(['ut_eitc'], { ut_eitc: { match_rate: 20 } }, 2026);
    expect(noToggle[IN_EFFECT]).toBeUndefined();
    expect(noToggle[MATCH]).toBeCloseTo(0.2);
  });

  // ---- ID CTC revival + GA refundable CTC (PE-US 1.756.0, us#8856) --------
  it('revives the expired Idaho CTC on selection alone', () => {
    const C = 'gov.contrib.states.id.ctc';
    // Selecting the option IS the reform: unlike live-credit states there is
    // no current law to no-op against, so the revival flag always emits.
    expect(buildReformDict(['id_ctc'], undefined, 2026)).toEqual({
      [`${C}.in_effect`]: true,
    });
    expect(buildReformDict(['id_ctc'], { id_ctc: { amount: 205 } }, 2026)).toEqual({
      [`${C}.in_effect`]: true,
    });
    // Amount edits go to the still-live baseline param, which the revival reads.
    const bigger = buildReformDict(['id_ctc'], { id_ctc: { amount: 500 } }, 2026);
    expect(bigger[`${C}.in_effect`]).toBe(true);
    expect(bigger['gov.states.id.tax.income.credits.ctc.amount']).toBe(500);
  });

  it('adds the Idaho refundable top-up only when the checkbox is set', () => {
    const C = 'gov.contrib.states.id.ctc';
    const refundable = buildReformDict(['id_ctc'], { id_ctc: { make_refundable: 1 } }, 2026);
    expect(refundable[`${C}.in_effect`]).toBe(true);
    expect(refundable[`${C}.refundable.in_effect`]).toBe(true);
    // The refundable cap always tracks the credit amount, so the full
    // credit pays out as a refund whatever amount the user sets.
    expect(refundable[`${C}.refundable.amount`]).toBe(205);
    const bigger = buildReformDict(
      ['id_ctc'],
      { id_ctc: { make_refundable: 1, amount: 500 } },
      2026,
    );
    expect(bigger[`${C}.refundable.amount`]).toBe(500);
    // No refundable emission while the toggle is off.
    expect(
      buildReformDict(['id_ctc'], { id_ctc: {} }, 2026),
    ).toEqual({ [`${C}.in_effect`]: true });
  });

  it('makes the GA CTC refundable only when the checkbox is set', () => {
    const C = 'gov.contrib.states.ga.ctc';
    // Baseline levers unchanged, no toggle: still a no-op.
    expect(buildReformDict(['ga_ctc'], undefined, 2026)).toEqual({});
    expect(
      buildReformDict(['ga_ctc'], { ga_ctc: { refundable_amount: 500 } }, 2026),
    ).toEqual({});
    // Toggle on at the enacted $250 cap: just the flag.
    expect(buildReformDict(['ga_ctc'], { ga_ctc: { make_refundable: 1 } }, 2026)).toEqual({
      [`${C}.refundable.in_effect`]: true,
    });
    // Toggle on with a raised cap and a raised baseline credit.
    const full = buildReformDict(
      ['ga_ctc'],
      { ga_ctc: { make_refundable: 1, refundable_amount: 500, amount: 500 } },
      2026,
    );
    expect(full[`${C}.refundable.in_effect`]).toBe(true);
    expect(full[`${C}.refundable.amount`]).toBe(500);
    expect(full['gov.states.ga.tax.income.credits.ctc.amount']).toBe(500);
  });
});

describe('buildDependentExemptionSubReform', () => {
  it('returns null when no dependent-exemption option is selected', () => {
    expect(buildDependentExemptionSubReform([], undefined, 2026)).toBeNull();
    expect(
      buildDependentExemptionSubReform(['ny_eitc', 'federal_ctc_expanded'], undefined, 2026),
    ).toBeNull();
  });

  it('captures ONLY the dependent-exemption portion of a combined reform', () => {
    // A combined reform: an NJ dependent-exemption elimination alongside a
    // state EITC change. The isolated sub-reform must contain the dependent
    // exemption params and nothing from the EITC option.
    const ids = ['nj_dependent_exemption', 'ny_eitc'];
    const params = {
      nj_dependent_exemption: { eliminate: 1 },
      ny_eitc: { match_rate: 50 },
    };
    const sub = buildDependentExemptionSubReform(ids, params, 2026);
    // Identical to building the dependent-exemption option on its own —
    // i.e. the EITC selection contributes nothing to the isolation.
    expect(sub).toEqual(
      buildReformDict(['nj_dependent_exemption'], params, 2026),
    );
    // Concretely: the dependent-exemption params are present…
    expect(sub).not.toBeNull();
    expect(sub!['gov.states.nj.tax.income.exemptions.dependents.amount']).toBe(0);
    // …and no EITC param leaked in.
    for (const key of Object.keys(sub!)) {
      expect(key).toContain('dependent');
      expect(key).not.toContain('eitc');
    }
  });

  it('returns null when the dependent-exemption edit is a no-op (current law)', () => {
    // A repeal-only state with no elimination builds to {} → treated as "no
    // dependent-exemption sub-reform" so the backend skips the extra sim.
    expect(
      buildDependentExemptionSubReform(
        ['sc_dependent_exemption', 'ny_eitc'],
        { ny_eitc: { match_rate: 50 } },
        2026,
      ),
    ).toBeNull();
  });

  it('excludes dependent CREDIT options (only the _dependent_exemption suffix)', () => {
    // de_dependent_credit is a credit, not the exemption, and must not be
    // pulled into the dependent-exemption isolation.
    expect(
      buildDependentExemptionSubReform(['de_dependent_credit'], undefined, 2026),
    ).toBeNull();
  });
});
