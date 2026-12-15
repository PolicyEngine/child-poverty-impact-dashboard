import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import AboutPage from '@/app/about/page';
import { controlCoverage, countStates, listNames } from '@/lib/control-coverage';
import { allStateCodes } from '@/lib/state-programs';

describe('controlCoverage', () => {
  it.each([2026, 2027, 2028])(
    'puts every jurisdiction in exactly one state EITC group in %i',
    (year) => {
      const { existingEitc, newEitc, noEitc } = controlCoverage(year);
      const all = [...existingEitc, ...newEitc, ...noEitc];
      expect(all).toHaveLength(allStateCodes().length);
      expect(new Set(all).size).toBe(all.length);
    },
  );

  it('counts DC apart from the states', () => {
    expect(countStates(['Alabama', 'Arkansas', 'District of Columbia'])).toBe('2 states and DC');
    expect(countStates(['Alabama', 'Arkansas'])).toBe('2 states');
  });

  it('joins names as prose', () => {
    expect(listNames(['Utah'])).toBe('Utah');
    expect(listNames(['North Carolina', 'Utah'])).toBe('North Carolina and Utah');
    expect(listNames(['Alaska', 'Florida', 'Texas'])).toBe('Alaska, Florida, and Texas');
  });
});

describe('Methodology page', () => {
  const text = () =>
    render(<AboutPage />).container.textContent!.replace(/\s+/g, ' ');

  it('quotes the number of states each control covers', () => {
    const c = controlCoverage(2026);
    expect(text()).toContain(`Child Tax Credits in ${countStates(c.existingCtc)}`);
    expect(text()).toContain(`Income Tax Credits in ${countStates(c.existingEitc)}`);
    expect(text()).toContain(`credits in ${countStates(c.dependentExemption)}`);
  });

  it('names each state without a state EITC control', () => {
    for (const name of controlCoverage(2026).noEitc) expect(text()).toContain(name);
  });
});
