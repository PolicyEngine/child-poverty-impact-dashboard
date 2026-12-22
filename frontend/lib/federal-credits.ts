import type { AdjustableParameter, ReformOption } from './state-programs';
import type { ReformDict } from './reforms';

// policyengine-us 2.147.3, parameters/gov/irs/credits/{ctc,eitc}.
// The 2028 EITC maxima use max.yaml's nearest-dollar uprating of 2027:
// gov.irs.uprating grows by 185.881 / 181.654 (the tax-year C-CPI-U
// projections in parameters/gov/bls/cpi/tax_year_projection/c_cpi_u.yaml).
const schedules: Record<number, {
  child: number;
  refundable: number;
  maximum: number[];
  start: number[];
  jointBonus: number[];
}> = {
  2026: {
    child: 2200, refundable: 1700, maximum: [664, 4427, 7316, 8231],
    start: [10860, 23890, 23890, 23890], jointBonus: [7280, 7270],
  },
  2027: {
    child: 2300, refundable: 1800, maximum: [685, 4573, 7552, 8496],
    start: [11210, 24660, 24660, 24660], jointBonus: [7520, 7510],
  },
  2028: {
    child: 2300, refundable: 1800, maximum: [701, 4679, 7728, 8694],
    start: [11290, 24830, 24830, 24830], jointBonus: [7570, 7570],
  },
};

const CTC = 'gov.irs.credits.ctc';
const EITC = 'gov.irs.credits.eitc';

export const federalPresets = {
  federal_ctc_custom: ['federal_ctc_expanded', 'federal_afa'],
  federal_eitc_custom: ['federal_tax_cuts_for_workers', 'federal_working_parents_tax_relief'],
};

type CustomId = keyof typeof federalPresets;

interface CreditParam extends AdjustableParameter {
  path: string;
}

function field(
  name: string, label: string, path: string, value: number, unit: '$' | '%' | 'yr',
  description = '', max = unit === '$' ? 50000 : 100,
): CreditParam {
  return {
    name, label, path, unit, description, default_value: value,
    min_value: 0, max_value: max, step: unit === '%' ? 0.01 : 1,
  };
}

function ctcParams(year: number): CreditParam[] {
  const law = schedules[year];
  const thresholds = [
    ['SINGLE', 'Single'],
    ['JOINT', 'Married filing jointly'],
    ['SEPARATE', 'Married filing separately'],
    ['HEAD_OF_HOUSEHOLD', 'Head of household'],
    ['SURVIVING_SPOUSE', 'Surviving spouse'],
  ];
  // The base schedule has only one child band. The separate under-6
  // amount belongs to ARPA, which also activates a second phase-out.
  return [
    field('amount', 'Amount per child', `${CTC}.amount.base[0].amount`, law.child, '$'),
    field('max_age', 'Oldest eligible age', `${CTC}.amount.base[1].threshold`, 16, 'yr',
      'Children qualify through this age.', 24),
    {
      name: 'fully_refundable', label: 'Fully refundable (no earnings test)',
      path: `${CTC}.refundable.fully_refundable`, control: 'toggle',
      min_value: 0, max_value: 1, default_value: 0, step: 1, unit: '',
      description: 'Pay the full credit even with no earnings. The income phase-out still applies.',
    },
    ...[
      field('phase_in_rate', 'Phase-in rate', `${CTC}.refundable.phase_in.rate`, 15, '%',
        'Share of earnings above the threshold that counts toward the refund.'),
      field('phase_in_threshold', 'Earnings threshold', `${CTC}.refundable.phase_in.threshold`, 2500, '$'),
      field('refundable_max', 'Refundable maximum per child', `${CTC}.refundable.individual_max`, law.refundable, '$'),
    ].map((p) => ({ ...p, depends_on_off: 'fully_refundable' })),
    ...thresholds.map(([status, label]) => field(
      `phase_out_${status.toLowerCase()}`, `Phase-out start · ${label}`,
      `${CTC}.phase_out.threshold.${status}`, status === 'JOINT' ? 400000 : 200000, '$', '', 5000000,
    )),
    field('phase_out_rate', 'Phase-out rate', `${CTC}.phase_out.amount`, 5, '%',
      'A 5% rate reduces the credit by $50 per $1,000 or part of $1,000 of modified AGI above the threshold.'),
  ];
}

function eitcParams(year: number): CreditParam[] {
  const law = schedules[year];
  const phaseIn = [7.65, 34, 40, 45];
  const phaseOut = [7.65, 15.98, 21.06, 21.06];
  const groups = ['No children', '1 child', '2 children', '3 or more children'];
  return [
    ...groups.flatMap((group, i) => [
      field(`max_${i}`, `${group} · Maximum credit`, `${EITC}.max[${i}].amount`, law.maximum[i], '$'),
      field(`phase_in_rate_${i}`, `${group} · Phase-in rate`, `${EITC}.phase_in_rate[${i}].amount`, phaseIn[i], '%'),
      field(`phase_out_start_${i}`, `${group} · Phase-out start`, `${EITC}.phase_out.start[${i}].amount`,
        law.start[i], '$', '', 1000000),
      field(`phase_out_rate_${i}`, `${group} · Phase-out rate`, `${EITC}.phase_out.rate[${i}].amount`, phaseOut[i], '%'),
    ]),
    field('min_age', 'Minimum age without children', `${EITC}.eligibility.age.min`, 25, 'yr',
      'Applies to students and other workers without qualifying children.'),
    field('max_age', 'Maximum age without children', `${EITC}.eligibility.age.max`, 64, 'yr',
      'Workers qualify through this age.', 120),
  ];
}

export function customFederalOption(id: CustomId, year: number): ReformOption {
  const ctc = id === 'federal_ctc_custom';
  const [without, withChildren] = schedules[year].jointBonus.map((x) => x.toLocaleString('en-US'));
  return {
    id,
    category: ctc ? 'federal_ctc' : 'federal_eitc',
    name: ctc ? 'Custom federal CTC' : 'Custom federal EITC',
    description: ctc
      ? 'Start with {year} law and adjust the child credit, refund or income phase-out. State matches based on the current federal CTC follow your changes.'
      : `Start with {year} law. Joint filers phase out $${without} later without children and $${withChildren} later with children. State matches based on the current federal EITC follow your changes.`,
    is_configurable: true,
    exclusive_with: federalPresets[id],
    adjustable_params: ctc ? ctcParams(year) : eitcParams(year),
  };
}

/** The same schedule drives the form and the diff, including year-specific amounts. */
export function buildCustomFederalReform(
  id: CustomId, values: Record<string, number> | undefined, year: number,
): ReformDict {
  const reform: ReformDict = {};
  const ctc = id === 'federal_ctc_custom';
  for (const p of ctc ? ctcParams(year) : eitcParams(year)) {
    const value = values?.[p.name];
    if (value === undefined || value === p.default_value) continue;
    if (p.depends_on_off && values?.[p.depends_on_off]) continue;

    if (p.control === 'toggle') {
      reform[p.path] = Boolean(value);
    } else if (ctc && p.name === 'max_age') {
      reform[p.path] = value + 1; // First excluded age in the base schedule.
    } else if (ctc && p.name === 'phase_out_rate') {
      reform[p.path] = value * 10; // Dollars per $1,000 increment.
    } else {
      reform[p.path] = p.unit === '%' ? value / 100 : value;
      if (!ctc && p.name === 'min_age') {
        reform[`${EITC}.eligibility.age.min_student`] = value;
      }
    }
  }
  return reform;
}
