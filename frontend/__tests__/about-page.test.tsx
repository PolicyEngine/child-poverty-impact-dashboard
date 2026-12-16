// The Methodology page types out how many states each control covers. These
// tests recount from the registry the report wizard uses, so a new or removed
// card fails here until the page matches.
import { beforeAll, describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import AboutPage from '@/app/about/page';
import {
  allStateCodes,
  getReformOptionsForState,
  type ReformOption,
  type StateReformOptions,
} from '@/lib/state-programs';

const jurisdictions = (year: number) =>
  allStateCodes()
    .map((code) => getReformOptionsForState(code, year))
    .sort((a, b) => a.state_name.localeCompare(b.state_name));

const names = (year: number, keep: (s: StateReformOptions) => boolean) =>
  jurisdictions(year)
    .filter(keep)
    .map((s) => s.state_name);

/** "32 states and DC", or "30 states" when DC isn't in the list. */
const count = (list: string[]) => {
  const states = list.filter((n) => n !== 'District of Columbia').length;
  return list.length > states ? `${states} states and DC` : `${states} states`;
};

const prose = (list: string[]) =>
  new Intl.ListFormat('en-US', { type: 'conjunction' }).format(list);

/** The cards a user can pick: the wizard ignores in-development ones. */
const picks = (options: ReformOption[]) =>
  options.filter((o) => !o.in_development);
const paramNames = (options: ReformOption[]) =>
  picks(options).flatMap((o) => (o.adjustable_params ?? []).map((p) => p.name));

const ctcCard = (s: StateReformOptions) => picks(s.ctc_options).length > 0;
const hasCtc = (s: StateReformOptions) => s.existing_programs.state_ctc;
const eitcCard = (s: StateReformOptions) => picks(s.eitc_options).length > 0;
const hasEitc = (s: StateReformOptions) => s.existing_programs.state_eitc;
const dependentCard = (s: StateReformOptions) =>
  picks(s.dependent_exemption_options).length > 0;
const dependentAge = (s: StateReformOptions) =>
  paramNames(s.dependent_exemption_options).includes('age_limit_age');
const eliminateOnly = (s: StateReformOptions) =>
  paramNames(s.dependent_exemption_options).join() === 'eliminate';
// Every other state's card changes the dependent amount alone.
const perPerson = (s: StateReformOptions) =>
  s.dependent_exemption_options.some((o) =>
    o.description.includes('(taxpayer, spouse, and each dependent)'),
  );

const YEARS = [2026, 2027, 2028];

describe('Methodology page', () => {
  let text = '';
  beforeAll(() => {
    text = render(<AboutPage />).container.textContent!.replace(/\s+/g, ' ');
  });

  it('matches the state CTC cards', () => {
    const existing = names(2026, (s) => hasCtc(s) && ctcCard(s));
    expect(text).toContain(`Child Tax Credits in ${count(existing)},`);
    expect(names(2026, (s) => !hasCtc(s) && ctcCard(s))).toEqual(['Idaho']);
    expect(text).toContain("revive Idaho's expired credit");
    expect(text).toContain("Rhode Island's new credit starting in 2027");
    const from2027 = [...existing, 'Idaho', 'Rhode Island'].sort();
    expect(names(2027, ctcCard)).toEqual(from2027);
    expect(names(2028, ctcCard)).toEqual(from2027);
  });

  it.each(YEARS)('matches the state EITC cards in %i', (year) => {
    const existing = names(year, (s) => hasEitc(s) && eitcCard(s));
    const created = names(year, (s) => !hasEitc(s) && eitcCard(s));
    const none = names(year, (s) => !eitcCard(s));
    expect(text).toContain(`Income Tax Credits in ${count(existing)} (`);
    expect(text).toContain(
      `refundable credit in ${count(created)}: ${prose(created)}.`,
    );
    expect(text).toContain(`no state EITC control for ${prose(none)}.`);
  });

  it.each(YEARS)('matches the dependent cards in %i', (year) => {
    const cards = names(year, dependentCard);
    expect(text).toContain(`credits in ${count(cards)} (`);
    expect(text).toContain('limit most of them by age');
    expect(names(year, dependentAge).length).toBeGreaterThan(cards.length / 2);
    expect(text).toContain(
      `In ${prose(names(year, eliminateOnly))}, the only option is to eliminate`,
    );
    expect(text).toContain(
      `In ${prose(names(year, perPerson))}, adjusting or eliminating them also changes the exemptions for the taxpayer and spouse.`,
    );
    expect(names(year, (s) => picks(s.grocery_credit_options).length > 0)).toEqual(
      ['Idaho'],
    );
  });

  it.each(YEARS)('matches the cards every state has in %i', (year) => {
    for (const s of jurisdictions(year)) {
      expect(picks(s.snap_options)).toHaveLength(1);
      expect(picks(s.child_allowance_options)).toHaveLength(1);
      expect(picks(s.federal_options).map((o) => o.name)).toEqual([
        'Restore 2021 expanded CTC',
        'American Family Act',
        'Tax Cuts for Workers Act',
        'Working Parents Tax Relief Act',
      ]);
      expect(paramNames(s.federal_options)).toEqual([]);
    }
  });
});
