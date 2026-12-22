import { describe, expect, it } from 'vitest';
import { customFederalOption } from '@/lib/federal-credits';
import { defaultParamValues } from '@/lib/reform-coverage';
import { buildReformDict } from '@/lib/reforms';

const ctc = 'federal_ctc_custom';
const eitc = 'federal_eitc_custom';
const C = 'gov.irs.credits.ctc';
const E = 'gov.irs.credits.eitc';

function edit(id: string, values: Record<string, number>, year = 2026) {
  return buildReformDict([id], { [id]: values }, year);
}

describe.each([
  { year: 2026, amount: 2200, cap: 1700, maxima: [664, 4427, 7316, 8231], starts: [10860, 23890] },
  { year: 2027, amount: 2300, cap: 1800, maxima: [685, 4573, 7552, 8496], starts: [11210, 24660] },
  { year: 2028, amount: 2300, cap: 1800, maxima: [701, 4679, 7728, 8694], starts: [11290, 24830] },
])('federal credits in $year', ({ year, amount, cap, maxima, starts }) => {
  it('displays current law and sends nothing for untouched or restored values', () => {
    const defaults = {
      ...defaultParamValues(customFederalOption(ctc, year)),
      ...defaultParamValues(customFederalOption(eitc, year)),
    };
    expect(defaults[ctc]).toEqual({
      amount, max_age: 16, fully_refundable: 0,
      phase_in_rate: 15, phase_in_threshold: 2500, refundable_max: cap,
      phase_out_single: 200000, phase_out_joint: 400000,
      phase_out_separate: 200000, phase_out_head_of_household: 200000,
      phase_out_surviving_spouse: 200000, phase_out_rate: 5,
    });
    expect(defaults[eitc]).toEqual({
      max_0: maxima[0], max_1: maxima[1], max_2: maxima[2], max_3: maxima[3],
      phase_in_rate_0: 7.65, phase_in_rate_1: 34, phase_in_rate_2: 40, phase_in_rate_3: 45,
      phase_out_start_0: starts[0], phase_out_start_1: starts[1],
      phase_out_start_2: starts[1], phase_out_start_3: starts[1],
      phase_out_rate_0: 7.65, phase_out_rate_1: 15.98, phase_out_rate_2: 21.06, phase_out_rate_3: 21.06,
      min_age: 25, max_age: 64,
    });
    expect(buildReformDict([ctc, eitc], undefined, year)).toEqual({});
    expect(buildReformDict([ctc, eitc], defaults, year)).toEqual({});
  });

  it('keeps only edits when other controls are explicitly set to current law', () => {
    expect(buildReformDict([ctc, eitc], {
      [ctc]: { amount, refundable_max: cap, phase_in_threshold: 0 },
      [eitc]: { max_0: maxima[0], max_1: 5200, phase_out_start_3: starts[1] },
    }, year)).toEqual({
      [`${C}.refundable.phase_in.threshold`]: 0,
      [`${E}.max[1].amount`]: 5200,
    });
  });
});

describe('custom federal CTC', () => {
  it.each([
    ['amount', 3000, 'amount.base[0].amount', 3000],
    ['max_age', 17, 'amount.base[1].threshold', 18],
    ['fully_refundable', 1, 'refundable.fully_refundable', true],
    ['phase_in_threshold', 1000, 'refundable.phase_in.threshold', 1000],
    ['phase_in_rate', 12.5, 'refundable.phase_in.rate', 0.125],
    ['refundable_max', 2000, 'refundable.individual_max', 2000],
    ['phase_out_single', 100000, 'phase_out.threshold.SINGLE', 100000],
    ['phase_out_joint', 300000, 'phase_out.threshold.JOINT', 300000],
    ['phase_out_separate', 90000, 'phase_out.threshold.SEPARATE', 90000],
    ['phase_out_head_of_household', 150000, 'phase_out.threshold.HEAD_OF_HOUSEHOLD', 150000],
    ['phase_out_surviving_spouse', 250000, 'phase_out.threshold.SURVIVING_SPOUSE', 250000],
    ['phase_out_rate', 7.5, 'phase_out.amount', 75],
  ] as const)('writes only the parameter for %s', (name, value, path, expected) => {
    expect(edit(ctc, { [name]: value })).toEqual({ [`${C}.${path}`]: expected });
  });

  it('ignores hidden earnings and refund limits when fully refundable', () => {
    expect(edit(ctc, {
      fully_refundable: 1, phase_in_rate: 0, phase_in_threshold: 0, refundable_max: 0,
      phase_out_rate: 0,
    })).toEqual({ [`${C}.refundable.fully_refundable`]: true, [`${C}.phase_out.amount`]: 0 });
  });
});

describe('custom federal EITC', () => {
  it.each([0, 1, 2, 3])('targets only child bracket %i', (i) => {
    expect(edit(eitc, { [`max_${i}`]: 5000 })).toEqual({ [`${E}.max[${i}].amount`]: 5000 });
    expect(edit(eitc, { [`phase_in_rate_${i}`]: 25 })).toEqual({ [`${E}.phase_in_rate[${i}].amount`]: 0.25 });
    expect(edit(eitc, { [`phase_out_start_${i}`]: 30000 })).toEqual({ [`${E}.phase_out.start[${i}].amount`]: 30000 });
    expect(edit(eitc, { [`phase_out_rate_${i}`]: 12.5 })).toEqual({ [`${E}.phase_out.rate[${i}].amount`]: 0.125 });
  });

  it('sets both minimum ages and treats the upper age as inclusive', () => {
    expect(edit(eitc, { min_age: 19 })).toEqual({
      [`${E}.eligibility.age.min`]: 19,
      [`${E}.eligibility.age.min_student`]: 19,
    });
    expect(edit(eitc, { max_age: 70 })).toEqual({ [`${E}.eligibility.age.max`]: 70 });
  });
});

it.each([
  [ctc, 'federal_ctc_expanded'], [ctc, 'federal_afa'],
  [eitc, 'federal_tax_cuts_for_workers'], [eitc, 'federal_working_parents_tax_relief'],
])('rejects links combining %s with %s in either order', (custom, preset) => {
  for (const ids of [[custom, preset], [preset, custom]]) {
    expect(() => buildReformDict(ids, undefined, 2026)).toThrow(/custom federal credit/);
  }
});

it('keeps both EITC bills compatible with each other and a custom CTC', () => {
  const ids = ['federal_tax_cuts_for_workers', 'federal_working_parents_tax_relief'];
  expect(buildReformDict([...ids, ctc], { [ctc]: { amount: 2800 } }, 2027)).toEqual({
    ...buildReformDict([ids[0]], undefined, 2027),
    ...buildReformDict([ids[1]], undefined, 2027),
    [`${C}.amount.base[0].amount`]: 2800,
  });
});
