// The Methodology page types out how many states each control covers. These
// tests recount from the registry the report wizard uses, so a new or removed
// card fails here until the page matches.
import { beforeAll, describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import AboutPage from '@/app/about/page';
import {
  allStateCodes,
  getReformOptionsForState,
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

const ctcCard = (s: StateReformOptions) => s.ctc_options.length > 0;
const hasCtc = (s: StateReformOptions) =>
  s.existing_programs.state_ctc && ctcCard(s);
const hasEitc = (s: StateReformOptions) => s.existing_programs.state_eitc;
const eitcCard = (s: StateReformOptions) => s.eitc_options.length > 0;
const dependentCard = (s: StateReformOptions) =>
  s.dependent_exemption_options.length > 0;
const eliminateOnly = (s: StateReformOptions) =>
  dependentCard(s) &&
  s.dependent_exemption_options.every((o) =>
    (o.adjustable_params ?? []).every((p) => p.name === 'eliminate'),
  );

describe('Methodology page', () => {
  let text = '';
  beforeAll(() => {
    text = render(<AboutPage />).container.textContent!.replace(/\s+/g, ' ');
  });

  it('matches the state CTC cards', () => {
    expect(text).toContain(`Child Tax Credits in ${count(names(2026, hasCtc))},`);
    const cards2026 = names(2026, ctcCard);
    for (const year of [2027, 2028]) {
      const added = names(year, ctcCard).filter((n) => !cards2026.includes(n));
      expect(added).toEqual(['Rhode Island']);
    }
  });

  it.each([2026, 2027, 2028])('matches the state EITC cards in %i', (year) => {
    const existing = names(year, (s) => hasEitc(s) && eitcCard(s));
    const created = names(year, (s) => !hasEitc(s) && eitcCard(s));
    const none = names(year, (s) => !eitcCard(s));
    expect(text).toContain(`Income Tax Credits in ${count(existing)} (`);
    expect(text).toContain(
      `refundable credit in ${count(created)}: ${prose(created)}.`,
    );
    expect(text).toContain(`no state EITC control for ${prose(none)}.`);
  });

  it.each([2026, 2027, 2028])('matches the dependent cards in %i', (year) => {
    expect(text).toContain(`credits in ${count(names(year, dependentCard))} (`);
    expect(text).toContain(
      `In ${prose(names(year, eliminateOnly))}, the only option is to eliminate`,
    );
  });
});
