import { describe, expect, it, vi } from 'vitest';
import { reformLabel } from '@/lib/reform-label';
import { defaultParamValues, editedParamValues, optionsByCategory } from '@/lib/reform-coverage';
import { buildReformDict } from '@/lib/reforms';
import { asSavedToday } from '@/lib/saved-report';
import { allStateCodes, getReformOptionsForState } from '@/lib/state-programs';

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
    `Exemption per dependent $1,000 → $500, ${ages(17)}`,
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

/** The other reforms' lines in the summary of a report with the card. */
const others = (states: string[], parameterValues: Record<string, Values>, year = 2026) =>
  asSavedToday({
    states,
    year,
    selectedReforms: [CARD, ...Object.keys(parameterValues)],
    parameterValues: { ...parameterValues, [CARD]: { amount: 500 } },
    reformLabels: [] as string[],
  }).reformLabels.filter((label) => !label.startsWith(NAME));

// Pages before #115 also saved a value that was put back to current law, and
// California's SNAP limit is 200%, so the model ignores a lower one.
it.each<[string, string, Record<string, Values>, string[]]>([
  ['a value at current law', 'IN', { snap_reform: { gross_income_limit: 130 } }, []],
  ['every value at current law', 'IN', {
    in_eitc: { match_rate: 10 },
    snap_reform: { gross_income_limit: 130, abolish_net_income_test: 0, min_benefit: 8 },
  }, []],
  ['one of two values at current law', 'IN',
    { snap_reform: { gross_income_limit: 130, min_benefit: 20 } },
    ['SNAP expansion: Minimum benefit (% of max allotment) 8% → 20%']],
  ["a value under the state's own limit", 'CA', { snap_reform: { gross_income_limit: 160 } }, []],
  ["one of two values under the state's own limit", 'CA',
    { snap_reform: { gross_income_limit: 160, min_benefit: 20 } },
    ['SNAP expansion: Minimum benefit (% of max allotment) 8% → 20%']],
  ["a value over the state's own limit", 'CA', { snap_reform: { gross_income_limit: 230 } },
    ['SNAP expansion: Gross income limit (% of poverty line) 200% → 230%']],
  // Raising the lower limit alone would raise the higher one with it.
  ['two values where one already implies the other', 'NY',
    { snap_reform: { ny_gross_limit_base: 180, ny_gross_limit_earned: 180 } },
    ['SNAP expansion: Gross limit: no earnings or dependent care (% of poverty line) 130% → 180%, ' +
      'Gross limit: with earned income 150% → 180%']],
  ["a value from New York's older SNAP card", 'NY', { snap_reform: { gross_income_limit: 160 } },
    ['SNAP expansion: Gross income limit (% of poverty line) 130% → 160%']],
  ["a credit the page doesn't offer for the year", 'RI', { ri_ctc: { amount: 500 } },
    ['Rhode Island Child Tax Credit: Credit amount $330 → $500']],
  ['a reform the site no longer has', 'IN', { gone: { amount: 500 } }, ['gone']],
])('names only what the model gets: %s', (_name, state, values, lines) => {
  expect(others([state], values)).toEqual(lines);
});

it('names a value that changes the law in any of the states compared', () => {
  expect(others(['CA', 'TX'], { snap_reform: { gross_income_limit: 180 } })).toHaveLength(1);
  expect(others(['CA'], { snap_reform: { gross_income_limit: 180 } })).toHaveLength(0);
});

it('has a line for a reform in any state when the model gets a change, and only then', () => {
  let changed = 0;
  const year = 2026;
  for (const state of allStateCodes())
    for (const option of optionsByCategory(getReformOptionsForState(state, year)).flat()) {
      if (option.id === CARD) continue;
      const { id } = option;
      const gets = (values: Values) =>
        JSON.stringify(buildReformDict([id], { [id]: values }, year, state));
      // These change the law as soon as they are chosen.
      const always = option.creates_program || !option.adjustable_params?.length;
      for (const { [id]: values = {} } of [
        {} as Record<string, Values>, defaultParamValues(option), editedParamValues(option),
      ]) {
        const lines = others([state], { [id]: values }, year).length;
        const line = always || gets(values) !== gets({}) ? 1 : 0;
        expect({ state, year, id, values, lines }).toEqual({ state, year, id, values, lines: line });
        changed += lines;
      }
    }
  expect(changed).toBeGreaterThan(400);
}, 30_000);

it('writes amounts the same way in every browser', () => {
  const there = Number.prototype.toLocaleString;
  const german = vi.spyOn(Number.prototype, 'toLocaleString').mockImplementation(
    function (this: number, locale = 'de-DE', options?: Intl.NumberFormatOptions) {
      return there.call(this, locale, options);
    },
  );
  try {
    expect((2000).toLocaleString()).toBe('2.000');
    expect(asSavedToday(report({ amount: 2000, additional_amount: 1500 })).reformLabels[0])
      .toBe(`${NAME}: Exemption per dependent $1,000 → $2,000`);
  } finally {
    german.mockRestore();
  }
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
