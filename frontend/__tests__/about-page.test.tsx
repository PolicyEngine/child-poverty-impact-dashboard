// The Methodology page describes each set of reform controls: which states
// have them, which presets exist, and which settings they offer. These tests
// read each section of the rendered page and check it against the registry
// the report wizard uses, so a card or control that is added, removed or moved
// fails here until the page matches.
import { beforeEach, describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import AboutPage from '@/app/about/page';
import {
  allStateCodes,
  getReformOptionsForState,
  type ReformOption,
  type StateReformOptions,
} from '@/lib/state-programs';

const YEARS = [2026, 2027, 2028];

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
const controls = (option: ReformOption) =>
  (option.adjustable_params ?? []).map((p) => p.name);

const ctcCard = (s: StateReformOptions) => picks(s.ctc_options).length > 0;
const hasCtc = (s: StateReformOptions) => s.existing_programs.state_ctc;
const eitcCard = (s: StateReformOptions) => picks(s.eitc_options).length > 0;
const hasEitc = (s: StateReformOptions) => s.existing_programs.state_eitc;
const dependentCards = (s: StateReformOptions) =>
  picks(s.dependent_exemption_options);
const dependentCard = (s: StateReformOptions) => dependentCards(s).length > 0;
// The age limit needs both its toggle and its age field.
const dependentAge = (s: StateReformOptions) =>
  dependentCards(s).some(
    (o) =>
      controls(o).includes('age_limit_enabled') &&
      controls(o).includes('age_limit_age'),
  );
const eliminateOnly = (s: StateReformOptions) =>
  dependentCard(s) &&
  dependentCards(s).every((o) => controls(o).join() === 'eliminate');
// Every other state's card changes the dependent amount alone.
const perPerson = (s: StateReformOptions) =>
  dependentCards(s).some((o) =>
    o.description.includes('(taxpayer, spouse, and each dependent)'),
  );

describe('Methodology page', () => {
  let page: HTMLElement;
  /** The text under one "Available Policy Reforms" heading. */
  const section = (heading: string) => {
    const h3 = [...page.querySelectorAll('h3')].find(
      (h) => h.textContent === heading,
    );
    expect(h3, `no "${heading}" heading`).toBeTruthy();
    return h3!.parentElement!.textContent!.replace(/\s+/g, ' ');
  };

  // Testing Library unmounts after each test, so render before each one.
  beforeEach(() => {
    page = render(<AboutPage />).container;
  });

  it('matches the state CTC cards', () => {
    const text = section('State CTCs');
    const existing = names(2026, (s) => hasCtc(s) && ctcCard(s));
    expect(text).toContain(`Child Tax Credits in ${count(existing)},`);
    expect(names(2026, (s) => !hasCtc(s) && ctcCard(s))).toEqual(['Idaho']);
    expect(text).toContain("revive Idaho's expired credit");
    expect(text).toContain("Rhode Island's new credit starting in 2027");
    const from2027 = [...existing, 'Idaho', 'Rhode Island'].sort();
    expect(names(2027, ctcCard)).toEqual(from2027);
    expect(names(2028, ctcCard)).toEqual(from2027);
    // Arizona's credit is a dependent card; the page sends readers there.
    expect(
      names(2026, (s) => hasCtc(s) && !ctcCard(s) && dependentCard(s)),
    ).toEqual(['Arizona']);
    expect(text).toContain(
      "Arizona's credit for dependents is under Dependent Exemptions & Credits.",
    );
  });

  it.each(YEARS)('matches the state EITC cards in %i', (year) => {
    const text = section('State EITCs');
    const existing = names(year, (s) => hasEitc(s) && eitcCard(s));
    const created = names(year, (s) => !hasEitc(s) && eitcCard(s));
    const none = names(year, (s) => !eitcCard(s));
    expect(text).toContain(`Income Tax Credits in ${count(existing)} (`);
    expect(text).toContain(
      `or create a refundable credit in ${count(created)}: ${prose(created)}.`,
    );
    expect(text).toContain(`There is no state EITC control for ${prose(none)}.`);
  });

  it.each(YEARS)('matches the dependent cards in %i', (year) => {
    const text = section('Dependent Exemptions & Credits');
    const cards = names(year, dependentCard);
    expect(text).toContain(`credits in ${count(cards)} (`);
    expect(text).toContain('limit most of them by age');
    const withAge = names(year, dependentAge);
    expect(withAge.length).toBeGreaterThan(cards.length / 2);
    expect(withAge.length).toBeLessThan(cards.length);
    expect(text).toContain(
      `In ${prose(names(year, eliminateOnly))}, the only option is to eliminate them.`,
    );
    expect(text).toContain(
      `In ${prose(names(year, perPerson))}, the same exemption also covers the taxpayer and spouse`,
    );
    // Maine's dependent exemption credit is a State CTC card.
    expect(names(year, (s) => s.state_code === 'ME' && ctcCard(s))).toEqual([
      'Maine',
    ]);
    expect(
      names(year, (s) => s.state_code === 'ME' && dependentCard(s)),
    ).toEqual([]);
    expect(text).toContain(
      "Maine's dependent exemption credit is its child tax credit and is under State CTCs.",
    );
    expect(
      names(year, (s) => picks(s.grocery_credit_options).length > 0),
    ).toEqual(['Idaho']);
    expect(text).toContain("Idaho's grocery credit has its own controls.");
  });

  it.each(YEARS)('matches the cards every state has in %i', (year) => {
    const federalCtc = section('Federal Child Tax Credit (CTC)');
    expect(federalCtc).toContain('2021 expanded CTC');
    expect(federalCtc).toContain('American Family Act');
    expect(federalCtc).toContain("You can't change their settings.");
    const federalEitc = section('Federal Earned Income Tax Credit (EITC)');
    expect(federalEitc).toContain('one or both of two presets');
    expect(federalEitc).toContain('Tax Cuts for Workers Act');
    expect(federalEitc).toContain('Working Parents Tax Relief Act');
    const snap = section('SNAP Modifications');
    for (const phrase of [
      'gross income limit',
      'remove the federal net income test',
      'minimum benefit',
      'earned-income deduction',
    ]) {
      expect(snap).toContain(phrase);
    }
    const allowance = section('Child Allowance');
    expect(allowance).toContain('optional income phaseouts');

    for (const s of jurisdictions(year)) {
      const byCategory = (category: string) =>
        picks(s.federal_options)
          .filter((o) => o.category === category)
          .map((o) => o.name);
      expect(byCategory('federal_ctc')).toEqual([
        'Restore 2021 expanded CTC',
        'American Family Act',
      ]);
      expect(byCategory('federal_eitc')).toEqual([
        'Tax Cuts for Workers Act',
        'Working Parents Tax Relief Act',
      ]);
      expect(picks(s.federal_options)).toHaveLength(4);
      expect(picks(s.federal_options).flatMap(controls)).toEqual([]);

      const snapCards = picks(s.snap_options);
      expect(snapCards).toHaveLength(1);
      // New York sets its gross limit in three tiers, one slider each.
      const snapControls = controls(snapCards[0]).map((n) =>
        n.startsWith('ny_gross_limit_') ? 'gross_income_limit' : n,
      );
      expect([...new Set(snapControls)]).toEqual([
        'gross_income_limit',
        'abolish_net_income_test',
        'min_benefit',
        'earned_income_deduction',
      ]);

      const allowanceCards = picks(s.child_allowance_options);
      expect(allowanceCards).toHaveLength(1);
      expect(controls(allowanceCards[0])).toEqual(
        expect.arrayContaining(['cutoff_age', 'phaseout_enabled']),
      );
    }
  });
});
