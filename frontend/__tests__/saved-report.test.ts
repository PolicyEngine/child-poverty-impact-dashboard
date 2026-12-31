import { describe, expect, it, vi } from 'vitest';
import { reformLabel } from '@/lib/reform-label';
import { buildReformDict } from '@/lib/reforms';
import { asSavedToday } from '@/lib/saved-report';
import { getReformOptionsForState } from '@/lib/state-programs';

// Current law is the same in every year now, so give 2028 another amount.
vi.mock('@/data/current-law-defaults.json', async (load) => {
  const { default: defaults } = await load<{
    default: Record<string, { ui_default: Record<string, number> }>;
  }>();
  const id = 'in_dependent_exemption.additional_amount';
  const { ui_default, ...rest } = defaults[id];
  return {
    default: { ...defaults, [id]: { ...rest, ui_default: { ...ui_default, 2028: 1600 } } },
  };
});

const CARD = 'in_dependent_exemption';
const NAME = 'Indiana Dependent exemption';
const C = 'gov.contrib.states.in.dependent_exemption';
const ADDITIONAL = 'gov.states.in.tax.income.exemptions.additional.amount';
type Values = Record<string, number>;

const report = (values: Values, summary?: string) => ({
  states: ['IN'],
  year: 2026,
  selectedReforms: [CARD, 'in_eitc'],
  parameterValues: {
    ...(Object.keys(values).length && { [CARD]: values }),
    in_eitc: { match_rate: 20 },
  } as Record<string, Values>,
  reformLabels: [
    ...(summary ? [`${NAME}: ${summary}`] : []),
    'Indiana EITC: Match rate 10% → 20%',
  ],
});
const sent = (config: ReturnType<typeof report>, year = 2026) =>
  buildReformDict([CARD], { [CARD]: config.parameterValues[CARD] ?? {} }, year);
const under = (age: number, amount: number) => ({
  [`${C}.in_effect`]: true,
  [`${C}.age_limit.in_effect`]: true,
  [`${C}.age_limit.threshold`]: age,
  [`${C}.amount`]: amount,
});
const ages = (age: number) =>
  `Changes to the $1,000 exemption apply only under age ${age}. ` +
  'Changes to the additional exemption apply to all qualifying children.';

// Until #169 the card's one amount was the $1,500 exemption, or the $1,000 one
// under an age limit. The last column is what each report sent when it was made.
it.each<[string, Values, string, Values, string | undefined, Record<string, number | boolean>]>([
  ['an edit', { amount: 500 }, 'Amount per dependent $1,500 → $500',
    { additional_amount: 500 }, 'Additional exemption per child $1,500 → $500',
    { [ADDITIONAL]: 500 }],
  ['a cut to $0', { amount: 0 }, 'Amount per dependent $1,500 → $0',
    { additional_amount: 0 }, 'Additional exemption per child $1,500 → $0',
    { [ADDITIONAL]: 0 }],
  ['current law', { amount: 1500 }, 'Amount per dependent $1,500', {}, undefined, {}],
  ['an edit under an age limit', { amount: 500, age_limit_enabled: 1, age_limit_age: 17 },
    'Amount per dependent $1,500 → $500, Only dependents under 17',
    { amount: 500, additional_amount: 1500, age_limit_enabled: 1, age_limit_age: 17 },
    `Exemption per dependent $1,000 → $500, Additional exemption per child $1,500, ${ages(17)}`,
    under(17, 500)],
  ['current law under an age limit', { amount: 1500, age_limit_enabled: 1 },
    'Amount per dependent $1,500, Only dependents under 18',
    { age_limit_enabled: 1 }, ages(18), under(18, 1000)],
  ['Eliminate, which since #169 removes both,', { eliminate: 1 },
    'Eliminate the dependent exemption',
    { eliminate: 1 }, 'Eliminate the dependent exemption',
    { [`${C}.in_effect`]: true, [`${C}.amount`]: 0, [ADDITIONAL]: 0 }],
  ['Eliminate under an age limit', { eliminate: 1, age_limit_enabled: 1 },
    'Eliminate the dependent exemption, Applies only to dependents under 18',
    { eliminate: 1, age_limit_enabled: 1 }, `Eliminate the dependent exemption, ${ages(18)}`,
    { ...under(18, 0), [ADDITIONAL]: 0 }],
])('%s from the older card keeps its meaning', (_name, was, said, now, says, sends) => {
  const opened = asSavedToday(report(was, said));
  expect(opened).toEqual(report(now, says));
  expect(sent(opened)).toEqual(sends);
  expect(asSavedToday(opened)).toEqual(opened);
});

// The share store keeps the last summary saved, so an older one must match
// what today's page says for the same values.
it.each<[string, string[] | undefined]>([
  ['its ids', [CARD, 'in_eitc', 'snap_reform']],
  ['cards that change nothing', [
    `${NAME}: Amount per dependent $1,500 → $500`,
    'Indiana EITC: Match rate 10% → 20%',
    'SNAP expansion',
  ]],
  ['another order', [
    'Indiana EITC: Match rate 10% → 20%',
    `${NAME}: Amount per dependent $1,500 → $500`,
  ]],
  ['nothing', undefined],
])('says what an older report changes when its summary had %s', (_had, reformLabels) => {
  const opened = asSavedToday({
    ...report({ amount: 500 }),
    selectedReforms: ['snap_reform', 'in_eitc', CARD],
    reformLabels,
  });
  expect(opened.reformLabels).toEqual([
    `${NAME}: Additional exemption per child $1,500 → $500`,
    'Indiana EITC: Match rate 10% → 20%',
  ]);
});

it("names another state's reform that was kept with the card", () => {
  const { reformLabels } = asSavedToday({
    ...report({ amount: 500 }),
    states: ['OH'],
    selectedReforms: [CARD, 'oh_eitc'],
    parameterValues: { [CARD]: { amount: 500 }, oh_eitc: { match_rate: 40 } },
  });
  expect(reformLabels).toEqual([
    `${NAME}: Additional exemption per child $1,500 → $500`,
    'Ohio EITC: Match rate 30% → 40%',
  ]);
});

it("leaves the additional exemption at its own year's current law", () => {
  const values = { amount: 500 };
  const summary = 'Exemption per dependent $1,000 → $500';
  const saved = asSavedToday({ ...report(values, summary), year: 2028 });
  expect(saved.parameterValues[CARD]).toEqual({ amount: 500, additional_amount: 1600 });
  expect(sent(saved, 2028)).not.toHaveProperty([ADDITIONAL]);
  // The older card started from $1,500 in every year.
  const older = asSavedToday({ ...report({ amount: 1500 }), year: 2028 });
  expect(older.parameterValues[CARD]).toBeUndefined();
});

it.each([2024, 2030, null])('opens an older report whose year, %s, the page no longer offers', (year) => {
  const older = { ...report({ amount: 500 }, 'Amount per dependent $1,500 → $500'), year };
  expect(asSavedToday(older)).toEqual({
    ...report({ additional_amount: 500 }, 'Additional exemption per child $1,500 → $500'), year,
  });
});

describe('every way to fill the card today', () => {
  const some = (name: string, choices: (number | undefined)[]) =>
    choices.map((v): Values => (v === undefined ? {} : { [name]: v }));
  const all = [
    some('amount', [undefined, 0, 500, 1500, 2000]),
    some('additional_amount', [undefined, 0, 500, 1000]),
    some('age_limit_enabled', [undefined, 1]),
    some('age_limit_age', [undefined, 6]),
  ].reduce<Values[]>((sets, more) => sets.flatMap((a) => more.map((b) => ({ ...a, ...b }))), [{}]);
  const filled = (values: Values, year = 2026) => {
    const [option] = getReformOptionsForState('IN', year).dependent_exemption_options;
    return { ...report(values, reformLabel(CARD, option, values)?.slice(NAME.length + 2)), year };
  };

  it.each([2026, 2027, 2028])('keeps its meaning in %s, and opens as it was saved', (year) => {
    for (const values of all) {
      const saved = asSavedToday(filled(values, year));
      expect(sent(saved, year)).toEqual(sent(filled(values, year), year));
      expect(asSavedToday(saved)).toEqual(saved);
    }
  });

  it("never saves an older report's values", () => {
    // The share store compares reports without their summaries, so the same
    // values would give two meanings one short link. The older card saved an
    // amount alone; today's saves both.
    for (const values of all) {
      const saved = asSavedToday(filled(values)).parameterValues[CARD] ?? {};
      expect('amount' in saved).toBe('amount' in values);
      if ('amount' in saved) expect(saved).toHaveProperty('additional_amount');
    }
  });
});

it("leaves a report alone when it has the card's values but not the card", () => {
  const today = { ...report({ amount: 500 }), selectedReforms: ['in_eitc'] };
  expect(asSavedToday(today)).toBe(today);
});
