import { describe, it, expect } from 'vitest';
import dependentExemptionReforms from '@/data/dependent-exemption-reforms.json';
import {
  AGE_LIMIT_TOGGLE_LABELS,
  ageLimitSummary,
  getReformOptionsForState,
} from '@/lib/state-programs';

type Registry = Record<
  string,
  { age_limit?: { older_dependents?: string } } | string
>;

const registry = dependentExemptionReforms as unknown as Registry;
const ageLimitStates = Object.entries(registry)
  .filter(([, e]) => typeof e === 'object' && e.age_limit)
  .map(([st]) => st);

// The states whose contrib drops dependents at or above the age entirely.
// tests/calculations/test_dependent_age_limit.py checks this split against
// the pinned policyengine-us.
const LOSE = ['AL', 'AR', 'AZ', 'GA', 'IL', 'KS', 'MS', 'NY'];

const ageParams = (state: string) => {
  const opt = getReformOptionsForState(state, 2026).dependent_exemption_options[0];
  const find = (name: string) => opt.adjustable_params!.find((p) => p.name === name)!;
  return { toggle: find('age_limit_enabled'), age: find('age_limit_age') };
};

describe('dependent age toggle wording', () => {
  it('declares what happens to older dependents in every age-toggle state', () => {
    expect(ageLimitStates.length).toBe(27);
    for (const st of ageLimitStates) {
      const e = registry[st] as { age_limit: { older_dependents?: string } };
      expect(['keep', 'lose'], st).toContain(e.age_limit.older_dependents);
      expect(e.age_limit.older_dependents === 'lose', st).toBe(LOSE.includes(st));
    }
  });

  it('says older dependents keep current law where they do (Michigan)', () => {
    const { toggle, age } = ageParams('MI');
    expect(toggle.label).toBe(AGE_LIMIT_TOGGLE_LABELS.keep);
    expect(toggle.description).toContain(
      'Dependents that age or older keep the current-law dependent exemption.',
    );
    expect(toggle.description).not.toContain('no longer receive');
    expect(age.label).toBe('Age limit');
    expect(age.description).toContain('keep the current-law dependent exemption');
    expect(age.description).not.toContain('get none');
  });

  it('says older dependents lose it where they do (Alabama)', () => {
    const { toggle, age } = ageParams('AL');
    expect(toggle.label).toBe(AGE_LIMIT_TOGGLE_LABELS.lose);
    expect(toggle.description).toContain(
      'Dependents that age or older no longer receive it',
    );
    expect(age.description).toContain('dependents this age or older get none');
  });

  it('uses the matching wording in all 27 states', () => {
    for (const st of ageLimitStates) {
      const { toggle, age } = ageParams(st);
      const lose = LOSE.includes(st);
      expect(toggle.label, st).toBe(
        lose ? AGE_LIMIT_TOGGLE_LABELS.lose : AGE_LIMIT_TOGGLE_LABELS.keep,
      );
      expect(toggle.description.includes('no longer receive'), st).toBe(lose);
      expect(age.description.includes('get none'), st).toBe(lose);
      // Every contrib compares age < threshold, so the age is a limit, not a
      // maximum age.
      expect(age.label, st).toBe('Age limit');
    }
  });

  it('summarizes the toggle in the report to match', () => {
    expect(ageLimitSummary(AGE_LIMIT_TOGGLE_LABELS.keep, 18)).toBe(
      'Applies only to dependents under 18',
    );
    expect(ageLimitSummary(AGE_LIMIT_TOGGLE_LABELS.lose, 18)).toBe(
      'Only dependents under 18',
    );
  });

  it('limits only the Indiana base change in both age controls and the report', () => {
    const { toggle, age } = ageParams('IN');
    for (const text of [toggle.description, age.description]) {
      expect(text).not.toContain('keep the current-law dependent exemption');
      expect(text).toContain('$1,000');
      expect(text).toContain('additional exemption');
    }
    expect(ageLimitSummary(toggle.label, 18, 'in_dependent_exemption')).toBe(
      'Changes to the $1,000 exemption apply only under age 18. Changes to the additional exemption apply to all qualifying children.',
    );
  });
});
