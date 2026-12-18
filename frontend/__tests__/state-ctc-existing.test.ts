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

  it.each(YEARS)("DC's repealed credit isn't listed as existing in %i, and its card stays", (year) => {
    expect(getStateProgramsSummary('DC', year)!.has_state_ctc).toBe(false);
    const ids = getReformOptionsForState('DC', year).ctc_options.map((o) => o.id);
    expect(ids).toContain('dc_ctc');
  });
});
