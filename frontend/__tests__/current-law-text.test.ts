import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  allStateCodes,
  getReformOptionsForState,
  getStateProgramsSummary,
} from '@/lib/state-programs';
import {
  currentLawDefault,
  fillCurrentLawText,
  formatCurrentLawValue,
} from '@/lib/current-law-defaults';
import type { ReformOption } from '@/lib/household-types';

const YEARS = [2026, 2027, 2028];

function allOptions(state: string, year: number): ReformOption[] {
  const built = getReformOptionsForState(state, year) as unknown as Record<string, unknown>;
  return Object.values(built).filter(Array.isArray).flat() as ReformOption[];
}

describe('formatCurrentLawValue', () => {
  it('shows dollars, rates, multipliers and counts the way the editor does', () => {
    expect(formatCurrentLawValue(1229.16, '$')).toBe('$1,229');
    expect(formatCurrentLawValue(21.71, '$')).toBe('$21.71');
    expect(formatCurrentLawValue(6.875, '%')).toBe('6.875%');
    expect(formatCurrentLawValue(85, '%')).toBe('85%');
    expect(formatCurrentLawValue(2, 'x')).toBe('2×');
    expect(formatCurrentLawValue(17, 'years')).toBe('17 years');
    expect(formatCurrentLawValue(65, '')).toBe('65');
  });
});

describe('fillCurrentLawText', () => {
  const params = [
    { name: 'amount', default_value: 440, unit: '$' },
    { name: 'rate', default_value: 40, unit: '%' },
  ];

  it('fills {current}, {param:NAME} and {year}', () => {
    expect(fillCurrentLawText('Per child. {current}.', 'xx_ctc', params, 2027, 'amount')).toBe(
      'Per child. Current law in 2027: $440.',
    );
    expect(fillCurrentLawText('Up to {param:amount} in {year} at {param:rate}.', 'xx_ctc', params, 2026)).toBe(
      'Up to $440 in 2026 at 40%.',
    );
  });

  it('leaves an unknown placeholder as written', () => {
    expect(fillCurrentLawText('{param:nope} and {current}', 'xx_ctc', params, 2026)).toBe('{param:nope} and {current}');
  });

  it('quotes the engine’s exact rate where the default only rounds it', () => {
    const coRate = currentLawDefault('co_fac', 'phaseout_rate', 2026, NaN);
    expect(coRate).toBeCloseTo(6.88, 2);
    expect(
      fillCurrentLawText('{current}', 'co_fac', [{ name: 'phaseout_rate', default_value: coRate, unit: '%' }], 2026, 'phaseout_rate'),
    ).toBe('Current law in 2026: 6.875%');
  });
});

describe('reform editor text', () => {
  for (const year of YEARS) {
    it(`fills every placeholder and types in no current-law number (${year})`, () => {
      const problems: string[] = [];
      for (const state of allStateCodes()) {
        for (const option of allOptions(state, year)) {
          const texts: Array<[string, string]> = [[`${option.id}`, option.description ?? '']];
          for (const p of option.adjustable_params ?? []) texts.push([`${option.id}.${p.name}`, p.description ?? '']);
          for (const [where, text] of texts) {
            if (/\{(current|year|param:[a-z0-9_]+)\}/.test(text)) problems.push(`${state} ${where}: unfilled: ${text}`);
            if (/Current: /.test(text)) problems.push(`${state} ${where}: typed-in "Current:": ${text}`);
            const quoted = text.match(/Current law in (\d{4}):/);
            if (quoted && Number(quoted[1]) !== year) problems.push(`${state} ${where}: wrong year: ${text}`);
          }
        }
      }
      expect(problems).toEqual([]);
    });
  }

  it('quotes each slider’s own starting value', () => {
    for (const year of YEARS) {
      for (const state of allStateCodes()) {
        for (const option of allOptions(state, year)) {
          for (const p of option.adjustable_params ?? []) {
            const m = (p.description ?? '').match(/Current law in \d{4}: (−?\$?\d[\d,]*(?:\.\d+)?)/);
            if (!m) continue;
            const shown = Number(m[1].replace(/[$,]/g, '').replace('−', '-'));
            expect(Math.abs(shown - p.default_value), `${state} ${option.id}.${p.name} ${year}: ${p.description}`).toBeLessThanOrEqual(
              Math.max(0.51, Math.abs(p.default_value) * 0.005),
            );
          }
        }
      }
    }
  });

  it('writes the year into option texts that quote a credit amount', () => {
    const dc = allOptions('DC', 2027).find((o) => o.id === 'dc_ctc')!;
    const amount = dc.adjustable_params!.find((p) => p.name === 'amount')!;
    expect(dc.description).toBe(
      `Refundable credit (up to ${formatCurrentLawValue(amount.default_value, '$')} per child in 2027). Phases out against DC taxable income by filing status. The Council repealed the credit and its temporary revival expired in September 2026, so current law pays $0 from 2026; set an amount to model restoring it.`,
    );
    const me = allOptions('ME', 2026).find((o) => o.id === 'me_ctc')!;
    expect(me.description).toContain('per dependent in 2026 (indexed), and 2× that for children under 6');
  });
});

describe('registry source', () => {
  it('has no typed-in "Current: <number>" left', () => {
    const source = readFileSync(path.resolve(__dirname, '../lib/state-programs.ts'), 'utf8');
    const typed = source
      .split('\n')
      .filter((line) => /Current: (\$|\d|\$\{)/.test(line) && !/^\s*(\/\/|\*)/.test(line));
    expect(typed).toEqual([]);
  });
});

describe('current programs panel', () => {
  it('quotes the same engine-derived values as the sliders', () => {
    for (const year of YEARS) {
      for (const state of allStateCodes()) {
        const summary = getStateProgramsSummary(state, year);
        if (!summary) continue;
        const lc = state.toLowerCase();
        if (summary.eitc_match_rate !== undefined) {
          const slider = currentLawDefault(`${lc}_eitc`, 'match_rate', year, NaN);
          if (!Number.isNaN(slider)) expect(summary.eitc_match_rate * 100, `${state} ${year}`).toBeCloseTo(slider, 6);
        }
        if (summary.ctc_max_amount !== undefined) {
          const slider = ['amount', 'tier1', 'young_amount']
            .map((name) => currentLawDefault(`${lc}_ctc`, name, year, NaN))
            .find((v) => !Number.isNaN(v));
          if (slider !== undefined) expect(summary.ctc_max_amount, `${state} ${year}`).toBe(slider);
        }
      }
    }
  });

  it('shows Connecticut’s EITC at the engine’s 40%, not the old table’s 30.5%', () => {
    expect(getStateProgramsSummary('CT', 2026)!.eitc_match_rate).toBeCloseTo(0.4, 6);
  });
});
