// The Methodology page describes each set of reform controls: which states
// have them, which presets exist, and what their settings do. These tests
// rebuild each paragraph from the registry the report wizard uses and compare
// it with the rendered page word for word. They also check that every card and
// control the page names is one a visitor can use: selectable, visible, and
// changing the reform when moved. A card or control that is added, removed,
// moved or broken fails here until the page matches.
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import AboutPage from '@/app/about/page';
import { SINGLE_SELECT_CATEGORIES } from '@/components/ReformOptionsSelector';
import { buildReformDict } from '@/lib/reforms';
import {
  allStateCodes,
  buildDependentExemptionReform,
  getReformOptionsForState,
  type AdjustableParameter,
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

// ---- What a visitor can use ------------------------------------------------

/** Cards the wizard lets a visitor pick (it skips in-development ones). */
const picks = (options: ReformOption[]) =>
  options.filter((o) => !o.in_development);
const params = (o: ReformOption) => o.adjustable_params ?? [];
const param = (o: ReformOption, name: string) =>
  params(o).find((p) => p.name === name);

/** The selector shows a control only when its card is configurable and any
 *  toggle it depends on is itself a visible control on the same card. */
const visible = (o: ReformOption, p: AdjustableParameter): boolean => {
  if (!o.is_configurable) return false;
  const gate = p.depends_on ?? p.depends_on_off;
  if (!gate) return true;
  const toggle = param(o, gate);
  return toggle?.control === 'toggle' && toggle !== p && visible(o, toggle);
};

/** A value different from the default, inside the control's range. */
const moved = (p: AdjustableParameter) => {
  if (p.control === 'toggle') return p.default_value ? 0 : 1;
  const up = p.default_value + p.step;
  return up <= p.max_value ? up : p.default_value - p.step;
};

const reformWith = (
  o: ReformOption,
  values: Record<string, number>,
  s: StateReformOptions,
  year: number,
) =>
  JSON.stringify(
    buildReformDict([o.id], { [o.id]: values }, year, s.state_code),
  );

/** Moving the control (after switching on the toggle it depends on) changes
 *  the reform the card sends. */
const works = (
  o: ReformOption,
  name: string,
  s: StateReformOptions,
  year: number,
) => {
  const p = param(o, name);
  if (!p || !visible(o, p)) return false;
  const v = moved(p);
  if (!Number.isFinite(v) || v < p.min_value || v > p.max_value) return false;
  const on = p.depends_on ? { [p.depends_on]: 1 } : {};
  return (
    reformWith(o, { ...on, [name]: v }, s, year) !==
    reformWith(o, on, s, year)
  );
};

/** Some visible control on the card changes the reform. */
const usable = (o: ReformOption, s: StateReformOptions, year: number) =>
  params(o).some((p) => works(o, p.name, s, year));

const ctcCards = (s: StateReformOptions) => picks(s.ctc_options);
const eitcCards = (s: StateReformOptions) => picks(s.eitc_options);
const dependentCards = (s: StateReformOptions) =>
  picks(s.dependent_exemption_options);

const hasCtc = (s: StateReformOptions) => s.existing_programs.state_ctc;
const hasEitc = (s: StateReformOptions) => s.existing_programs.state_eitc;
const ctcCard = (s: StateReformOptions) => ctcCards(s).length > 0;
const eitcCard = (s: StateReformOptions) => eitcCards(s).length > 0;
const dependentCard = (s: StateReformOptions) => dependentCards(s).length > 0;

const dependentAge = (s: StateReformOptions, year: number) =>
  dependentCards(s).some(
    (o) =>
      param(o, 'age_limit_age')?.depends_on === 'age_limit_enabled' &&
      works(o, 'age_limit_age', s, year),
  );
const eliminateOnly = (s: StateReformOptions) =>
  dependentCard(s) &&
  dependentCards(s).every(
    (o) => params(o).map((p) => p.name).join() === 'eliminate',
  );
/** Eliminating the dependent exemption with no age limit also zeroes the
 *  taxpayer's and spouse's exemptions. */
const sharedExemption = (s: StateReformOptions, year: number) =>
  dependentCard(s) &&
  Object.keys(
    buildDependentExemptionReform(s.state_code, { eliminate: 1 }, year),
  ).some((k) => k.includes('.exemptions.personal'));
/** The card's own description says the same. */
const perPerson = (s: StateReformOptions) =>
  dependentCards(s).some((o) =>
    o.description.includes('(taxpayer, spouse, and each dependent)'),
  );

// ---- The page --------------------------------------------------------------

describe('Methodology page', () => {
  let page: HTMLElement;
  /** The paragraph under one "Available Policy Reforms" heading. */
  const section = (heading: string) => {
    const h3 = [...page.querySelectorAll('h3')].find(
      (h) => h.textContent === heading,
    );
    expect(h3, `no "${heading}" heading`).toBeTruthy();
    return h3!.nextElementSibling!.textContent!.replace(/\s+/g, ' ').trim();
  };

  // Testing Library unmounts after each test, so render before each one.
  beforeEach(() => {
    page = render(<AboutPage />).container;
  });

  it.each(YEARS)('describes federal presets and custom credits in %i', (year) => {
    expect(section('Federal Child Tax Credit (CTC)')).toBe(
      'Choose the 2021 expanded CTC, the American Family Act or a custom federal CTC. ' +
      'Start with the selected year’s credit and change the amount per child, top age, ' +
      'earnings threshold, phase-in rate, refundable maximum, phase-out thresholds by ' +
      'filing status and phase-out rate. Full refundability removes the earnings test. ' +
      'State matches tied to the current federal CTC follow these changes.',
    );
    expect(section('Federal Earned Income Tax Credit (EITC)')).toBe(
      'Choose the Tax Cuts for Workers Act for workers without qualifying children, ' +
      'the Working Parents Tax Relief Act for parents of children under 4, or both. ' +
      'A custom federal EITC replaces these presets. Adjust the maximum, phase-in rate, ' +
      'phase-out start and phase-out rate by number of qualifying children, plus the ' +
      'minimum and maximum ages for workers without qualifying children. State matches ' +
      'tied to the current federal EITC follow these changes.',
    );
    expect(SINGLE_SELECT_CATEGORIES.has('federal_ctc')).toBe(true);
    expect(SINGLE_SELECT_CATEGORIES.has('federal_eitc')).toBe(false);
    for (const s of jurisdictions(year)) {
      const fed = picks(s.federal_options);
      const ctc = fed.filter((o) => o.category === 'federal_ctc');
      const eitc = fed.filter((o) => o.category === 'federal_eitc');
      expect(ctc.map((o) => o.name)).toEqual([
        'Restore 2021 expanded CTC', 'American Family Act', 'Custom federal CTC',
      ]);
      expect(eitc.map((o) => o.name)).toEqual([
        'Tax Cuts for Workers Act', 'Working Parents Tax Relief Act', 'Custom federal EITC',
      ]);
      expect(fed).toHaveLength(6);
      expect(eitc[1].description).toContain('parents of children under 4');
      for (const [first, second, custom] of [ctc, eitc]) {
        expect(custom.exclusive_with).toEqual([first.id, second.id]);
        expect(buildReformDict([custom.id], {}, year, s.state_code)).toEqual({});
        expect(params(custom).length).toBeGreaterThan(0);
        for (const p of params(custom)) {
          expect(works(custom, p.name, s, year), p.name).toBe(true);
        }
        for (const preset of [first, second]) {
          expect(preset.exclusive_with).toEqual([custom.id]);
          expect(params(preset)).toEqual([]);
          expect(buildReformDict([preset.id], {}, year, s.state_code)).not.toEqual({});
        }
      }
    }
  });

  it.each(YEARS)('describes SNAP and the child allowance in %i', (year) => {
    expect(section('SNAP Modifications')).toBe(
      'Raise the gross income limit, remove the federal net income test, ' +
        'and change the minimum benefit and the earned-income deduction.',
    );
    expect(section('Child Allowance')).toBe(
      'Create child allowance programs with various amounts, age ' +
        'eligibility, and optional income phaseouts.',
    );
    for (const s of jurisdictions(year)) {
      const [snap, ...moreSnap] = picks(s.snap_options);
      expect(moreSnap).toEqual([]);
      // New York sets its gross limit in three tiers, one slider each.
      const gross =
        s.state_code === 'NY'
          ? [
              'ny_gross_limit_base',
              'ny_gross_limit_earned',
              'ny_gross_limit_dependent_care',
            ]
          : ['gross_income_limit'];
      for (const name of [
        ...gross,
        'abolish_net_income_test',
        'min_benefit',
        'earned_income_deduction',
      ]) {
        expect(works(snap, name, s, year), `${s.state_code} SNAP ${name}`).toBe(
          true,
        );
      }

      const [allowance, ...moreAllowance] = picks(s.child_allowance_options);
      expect(moreAllowance).toEqual([]);
      expect(buildReformDict([allowance.id], {}, year, s.state_code)).not.toEqual(
        {},
      );
      for (const name of [
        'infant_amount',
        'toddler_amount',
        'preschool_amount',
        'older_child_amount',
        'cutoff_age',
        'phaseout_enabled',
      ]) {
        expect(
          works(allowance, name, s, year),
          `${s.state_code} allowance ${name}`,
        ).toBe(true);
      }
    }
  });

  it.each(YEARS)('describes the universal basic income in %i', (year) => {
    expect(section('Universal Basic Income')).toBe(
      'Pay every person, including adults without children. Set separate ' +
        'amounts for people under 18, ages 18 to 64, and 65 and older, with ' +
        "an optional income phaseout. You can't combine it with the child " +
        'allowance. Poverty results still cover children only.',
    );
    for (const s of jurisdictions(year)) {
      const [ubi, ...more] = picks(s.basic_income_options);
      expect(more).toEqual([]);
      for (const name of [
        'child_amount',
        'adult_amount',
        'senior_amount',
        'phaseout_enabled',
      ]) {
        expect(works(ubi, name, s, year), `${s.state_code} UBI ${name}`).toBe(
          true,
        );
      }
      const [allowance] = picks(s.child_allowance_options);
      expect(ubi.exclusive_with).toEqual([allowance.id]);
      expect(allowance.exclusive_with).toEqual([ubi.id]);
    }
  });

  it.each(YEARS)('describes the state CTC cards in %i', (year) => {
    const existing = names(2026, (s) => hasCtc(s) && ctcCard(s));
    expect(section('State CTCs')).toBe(
      `Adjust the existing Child Tax Credits in ${count(existing)}, ` +
        "restore DC's repealed credit, or revive Idaho's expired credit. " +
        "You can model Rhode Island's new " +
        "credit starting in 2027. Each state's controls differ: they can " +
        'include amounts, age limits, phase-outs, and refundability. To ' +
        'model a new payment for children in any state, use the child ' +
        "allowance. Arizona's credit for dependents is under Dependent " +
        'Exemptions & Credits.',
    );
    // DC keeps a card to model restoring its repealed credit; Idaho's
    // revives an expired one.
    const restore = ['District of Columbia', 'Idaho'];
    expect(names(2026, (s) => !hasCtc(s) && ctcCard(s))).toEqual(restore);
    const from2027 = [...existing, ...restore, 'Rhode Island'].sort();
    expect(names(year, ctcCard)).toEqual(year === 2026 ? [...existing, ...restore].sort() : from2027);
    // Arizona's credit is a dependent card; Maine's is a State CTC card.
    const az = getReformOptionsForState('AZ', year);
    expect(ctcCards(az)).toEqual([]);
    expect(dependentCards(az).map((o) => o.id)).toEqual(['az_dependent_exemption']);
    const me = getReformOptionsForState('ME', year);
    expect(ctcCards(me).map((o) => o.id)).toEqual(['me_ctc']);
    expect(dependentCards(me)).toEqual([]);
    for (const s of jurisdictions(year)) {
      for (const o of ctcCards(s)) {
        expect(o.id, s.state_code).toMatch(/_ctc$|^co_fac$/);
        expect(usable(o, s, year), `${o.id} has no working control`).toBe(true);
      }
    }
  });

  it.each(YEARS)('describes the state EITC cards in %i', (year) => {
    const existing = names(year, (s) => hasEitc(s) && eitcCard(s));
    const created = names(year, (s) => !hasEitc(s) && eitcCard(s));
    const none = names(year, (s) => !eitcCard(s));
    expect(section('State EITCs')).toBe(
      `Adjust the existing Earned Income Tax Credits in ${count(existing)} ` +
        "(match rates, refundability, structured credits like Washington's " +
        "WFTC and Minnesota's Working Family Credit), or create a refundable " +
        `credit in ${count(created)}: ${prose(created)}. There is no state ` +
        `EITC control for ${prose(none)}.`,
    );
    for (const s of jurisdictions(year)) {
      for (const o of eitcCards(s)) {
        expect(o.id, s.state_code).toMatch(/_eitc$/);
        expect(usable(o, s, year), `${o.id} has no working control`).toBe(true);
      }
    }
  });

  it.each(YEARS)('describes the dependent cards in %i', (year) => {
    const cards = names(year, dependentCard);
    expect(section('Dependent Exemptions & Credits')).toBe(
      'Adjust or eliminate the dependent exemptions, deductions, and credits ' +
        `in ${count(cards)} (including amounts that step down as income ` +
        "rises) and, in most of them, target the change by the dependent's " +
        'age. In ' +
        `${prose(names(year, eliminateOnly))}, the only option is to ` +
        `eliminate them. In ${prose(names(year, (s) => sharedExemption(s, year)))}, ` +
        'the same exemption also covers the taxpayer and spouse, so changing ' +
        "it can change theirs too. Maine's dependent exemption credit is its " +
        "child tax credit and is under State CTCs. Idaho's grocery credit has " +
        'its own controls.',
    );
    expect(names(year, (s) => sharedExemption(s, year))).toEqual(
      names(year, perPerson),
    );
    const withAge = names(year, (s) => dependentAge(s, year));
    expect(withAge.length).toBeGreaterThan(cards.length / 2);
    expect(withAge.length).toBeLessThan(cards.length);
    for (const s of jurisdictions(year)) {
      for (const o of dependentCards(s)) {
        expect(o.id, s.state_code).toMatch(/_dependent_exemption$/);
        expect(works(o, 'eliminate', s, year), `${o.id} eliminate`).toBe(true);
      }
    }
    const grocery = jurisdictions(year).filter(
      (s) => picks(s.grocery_credit_options).length > 0,
    );
    expect(grocery.map((s) => s.state_name)).toEqual(['Idaho']);
    expect(usable(picks(grocery[0].grocery_credit_options)[0], grocery[0], year))
      .toBe(true);
  });
});

it('shows every state beside the Census Bureau, before and after the update', () => {
  render(<AboutPage />);
  const table = screen.getByRole('table', { hidden: true, name: /Supplemental Poverty Measure/ });
  const rows = within(table).getAllByRole('row', { hidden: true }).slice(1);
  expect(rows).toHaveLength(51);
  const newYork = rows.find((row) => row.textContent?.startsWith('New York'));
  expect(newYork).toHaveTextContent('New York10.116.2 ±1.912.217.3');
});

it('lists the main results before and after the January 2027 update, newest entry first', () => {
  const { container } = render(<AboutPage />);
  const table = screen.getByRole('table', { name: /before and after the January 4, 2027 update/ });
  const rows = within(table).getAllByRole('row').map((row) => row.textContent);
  expect(rows).toHaveLength(9);
  expect(rows).toContain('Child poverty, 202412.4%10.5%');
  const text = container.textContent!;
  const at = ['January 4, 2027):', 'mid-December 2026):', 'August 2026):'].map((s) => text.indexOf(s));
  expect(at.every((i) => i > 0)).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
});
