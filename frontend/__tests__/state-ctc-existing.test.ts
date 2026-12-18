import { describe, expect, it } from 'vitest';
import statePrograms from '@/data/state-programs.json';
import { getReformOptionsForState, getStateProgramsSummary } from '@/lib/state-programs';

// Every jurisdiction in the programs table, over the years the about page
// describes. Exhaustive, so each check holds for all inputs CPID serves.
const CODES = Object.keys(statePrograms);
const YEARS = [2026, 2027, 2028];

describe('existing state CTCs', () => {
  it.each(YEARS)('the programs panel and the reform options agree in %i', (year) => {
    for (const code of CODES) {
      const summary = getStateProgramsSummary(code, year);
      expect(summary, code).not.toBeNull();
      const options = getReformOptionsForState(code, year);
      expect(summary!.has_state_ctc, code).toBe(options.existing_programs.state_ctc);
    }
  });

  it.each(YEARS)('a credit the panel lists as existing pays something in %i', (year) => {
    for (const code of CODES) {
      const summary = getStateProgramsSummary(code, year)!;
      if (summary.has_state_ctc) {
        expect(summary.ctc_max_amount, code).toBeGreaterThan(0);
        expect(summary.ctc_name, code).toBeTruthy();
      } else {
        expect(summary.ctc_max_amount, code).toBeUndefined();
        expect(summary.ctc_name, code).toBeUndefined();
      }
    }
  });

  // Written out by hand from current law, not from the helper, so a credit
  // wrongly dropped (or added) fails here. Arizona's record is its credit for
  // dependents, which the panel lists though its card sits under Dependent
  // Exemptions & Credits.
  const PAYING_2026 = [
    'AZ', 'CA', 'CO', 'GA', 'IL', 'MA', 'MD', 'ME',
    'MN', 'NJ', 'NM', 'NY', 'OK', 'OR', 'UT', 'VT',
  ];
  const PAYING: Record<number, string[]> = {
    2026: PAYING_2026,
    2027: [...PAYING_2026, 'RI'].sort(),
    2028: [...PAYING_2026, 'RI'].sort(),
  };

  it.each(YEARS)('lists exactly the credits current law pays in %i', (year) => {
    const listed = CODES.filter((code) => getStateProgramsSummary(code, year)!.has_state_ctc);
    expect(listed.sort()).toEqual(PAYING[year]);
  });

  it.each([2027, 2028])("lists Rhode Island's credit, enacted for 2027, in %i", (year) => {
    const ri = getStateProgramsSummary('RI', year)!;
    expect(ri.ctc_name).toBe('Rhode Island Child Tax Credit');
    expect(ri.ctc_max_amount).toBeGreaterThan(0);
  });

  it.each(YEARS)("doesn't list Idaho's expired credit in %i, though its revive card stays", (year) => {
    expect(getStateProgramsSummary('ID', year)!.has_state_ctc).toBe(false);
    const ids = getReformOptionsForState('ID', year).ctc_options.map((o) => o.id);
    expect(ids).toContain('id_ctc');
  });

  it.each(YEARS)("DC's repealed credit isn't listed as existing in %i, and its card stays", (year) => {
    expect(getStateProgramsSummary('DC', year)!.has_state_ctc).toBe(false);
    const ids = getReformOptionsForState('DC', year).ctc_options.map((o) => o.id);
    expect(ids).toContain('dc_ctc');
  });
});
