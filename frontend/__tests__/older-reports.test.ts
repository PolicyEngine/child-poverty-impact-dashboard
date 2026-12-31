import { describe, expect, it } from 'vitest';
import { upgradeReport } from '@/lib/older-reports';
import { reformLabel } from '@/lib/reform-label';
import { buildReformDict } from '@/lib/reforms';
import { getReformOptionsForState } from '@/lib/state-programs';

const CARD = 'in_dependent_exemption';
const NAME = 'Indiana Dependent exemption';
const C = 'gov.contrib.states.in.dependent_exemption';
const ADDITIONAL = 'gov.states.in.tax.income.exemptions.additional.amount';
const option = getReformOptionsForState('IN').dependent_exemption_options[0];
type Values = Record<string, number>;

const report = (values: Values, summary?: string) => ({
  states: ['IN'],
  year: 2026,
  selectedReforms: [CARD, 'in_eitc'],
  parameterValues: { [CARD]: values, in_eitc: { match_rate: 20 } } as Record<string, Values>,
  reformLabels: [
    ...(summary ? [`${NAME}: ${summary}`] : []),
    'Indiana EITC: Match rate 10% → 20%',
  ],
});
const sent = (config: ReturnType<typeof report>) =>
  buildReformDict([CARD], { [CARD]: config.parameterValues[CARD] }, 2026);
const under = (age: number, amount: number) => ({
  [`${C}.in_effect`]: true,
  [`${C}.age_limit.in_effect`]: true,
  [`${C}.age_limit.threshold`]: age,
  [`${C}.amount`]: amount,
});
const ages = (age: number) =>
  `Changes to the $1,000 exemption apply only under age ${age}. ` +
  'Changes to the additional exemption apply to all qualifying children.';

// What each older report sent when it was made is in the last column. Its one
// amount was the $1,500 exemption, or the $1,000 one under an age limit.
it.each<[string, Values, string, Values, string | undefined, Record<string, number | boolean>]>([
  ['an edit', { amount: 500 }, 'Amount per dependent $1,500 → $500',
    { additional_amount: 500 }, 'Additional exemption per child $1,500 → $500',
    { [ADDITIONAL]: 500 }],
  ['a cut to $0', { amount: 0 }, 'Amount per dependent $1,500 → $0',
    { additional_amount: 0 }, 'Additional exemption per child $1,500 → $0',
    { [ADDITIONAL]: 0 }],
  ['current law, saved', { amount: 1500 }, 'Amount per dependent $1,500', {}, undefined, {}],
  ['an edit under an age limit', { amount: 500, age_limit_enabled: 1, age_limit_age: 17 },
    'Amount per dependent $1,500 → $500, Only dependents under 17',
    { amount: 500, age_limit_enabled: 1, age_limit_age: 17 },
    `Exemption per dependent $1,000 → $500, ${ages(17)}`, under(17, 500)],
  ['current law, saved, under an age limit', { amount: 1500, age_limit_enabled: 1 },
    'Amount per dependent $1,500, Only dependents under 18',
    { age_limit_enabled: 1 }, ages(18), under(18, 1000)],
])('%s from the older card keeps its meaning', (_name, was, said, now, says, sends) => {
  const upgraded = upgradeReport(report(was, said));
  expect(upgraded).toEqual(report(now, says));
  expect(sent(upgraded)).toEqual(sends);
  expect(upgradeReport(upgraded)).toEqual(upgraded);
});

it('an older Eliminate removes both exemptions, and keeps its short link', () => {
  const older = report({ eliminate: 1 }, 'Eliminate the dependent exemption');
  expect(upgradeReport(older)).toEqual(older);
  expect(sent(older)).toEqual({ [`${C}.in_effect`]: true, [`${C}.amount`]: 0, [ADDITIONAL]: 0 });
});

it('an age limit saved with the older wording says which exemption it reaches', () => {
  const values = { additional_amount: 500, age_limit_enabled: 1 };
  const older = report(
    values,
    'Additional exemption per child $1,500 → $500, Applies only to dependents under 18',
  );
  expect(upgradeReport(older)).toEqual(
    report(values, `Additional exemption per child $1,500 → $500, ${ages(18)}`),
  );
});

describe("today's reports come back as they were", () => {
  const some = (name: string, choices: (number | undefined)[]) =>
    choices.map((v): Values => (v === undefined ? {} : { [name]: v }));
  const all = [
    some('amount', [undefined, 0, 500, 1500, 2000]),
    some('additional_amount', [undefined, 0, 500, 1000]),
    some('age_limit_enabled', [undefined, 1]),
    some('age_limit_age', [undefined, 6]),
  ].reduce<Values[]>((sets, more) => sets.flatMap((a) => more.map((b) => ({ ...a, ...b }))), [{}]);

  it(`all ${all.length} ways to fill the card`, () => {
    for (const values of all) {
      const label = reformLabel(CARD, option, values);
      const today = report(values, label?.slice(NAME.length + 2));
      expect(upgradeReport(today)).toEqual(today);
    }
  });

  it('a report that has the card\'s values but not the card', () => {
    const today = { ...report({ amount: 500 }), selectedReforms: ['in_eitc'] };
    expect(upgradeReport(today)).toBe(today);
  });
});
