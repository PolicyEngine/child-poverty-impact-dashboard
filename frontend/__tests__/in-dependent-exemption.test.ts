import { describe, it, expect } from 'vitest';
import { buildReformDict } from '@/lib/reforms';
import { getReformOptionsForState } from '@/lib/state-programs';

// Indiana gives each dependent a $1,000 exemption (the per-person exemption,
// separated for dependents by the contributed reform) and each dependent
// child an additional $1,500. The card controls both.
// tests/calculations/test_in_dependent_exemption.py runs these same reforms
// through the pinned policyengine-us.
const C = 'gov.contrib.states.in.dependent_exemption';
const ADDITIONAL = 'gov.states.in.tax.income.exemptions.additional.amount';
const build = (pv: Record<string, number>, year = 2026) =>
  buildReformDict(['in_dependent_exemption'], { in_dependent_exemption: pv }, year);

describe('Indiana dependent exemption', () => {
  it('shows both pieces at current law', () => {
    const opt = getReformOptionsForState('IN', 2026).dependent_exemption_options[0];
    const find = (name: string) => opt.adjustable_params!.find((p) => p.name === name)!;
    expect(find('amount').label).toBe('Exemption per dependent');
    expect(find('amount').default_value).toBe(1000);
    expect(find('additional_amount').label).toBe('Additional exemption per child');
    expect(find('additional_amount').default_value).toBe(1500);
    expect(opt.description).toContain('Eliminate removes both.');
    expect(find('age_limit_enabled').description).toContain(
      'The age limit applies only to the $1,000 exemption.',
    );
  });

  it('sends nothing when nothing changes', () => {
    expect(build({})).toEqual({});
    expect(build({ amount: 1000, additional_amount: 1500 })).toEqual({});
  });

  it('eliminates both pieces', () => {
    expect(build({ eliminate: 1 })).toEqual({
      [`${C}.in_effect`]: true,
      [`${C}.amount`]: 0,
      [ADDITIONAL]: 0,
    });
  });

  it('edits each piece on its own', () => {
    expect(build({ amount: 2000 })).toEqual({
      [`${C}.in_effect`]: true,
      [`${C}.amount`]: 2000,
    });
    expect(build({ additional_amount: 500 })).toEqual({ [ADDITIONAL]: 500 });
  });

  it('age-limits the $1,000 piece; Eliminate still zeroes the $1,500 piece', () => {
    expect(build({ age_limit_enabled: 1, age_limit_age: 18, eliminate: 1 })).toEqual({
      [`${C}.in_effect`]: true,
      [`${C}.age_limit.in_effect`]: true,
      [`${C}.age_limit.threshold`]: 18,
      [`${C}.amount`]: 0,
      [ADDITIONAL]: 0,
    });
    // The toggle alone carries current law's $1,000 and leaves the $1,500.
    expect(build({ age_limit_enabled: 1 })).toEqual({
      [`${C}.in_effect`]: true,
      [`${C}.age_limit.in_effect`]: true,
      [`${C}.age_limit.threshold`]: 18,
      [`${C}.amount`]: 1000,
    });
    // An edit to the $1,500 piece applies with the toggle on too.
    expect(build({ age_limit_enabled: 1, additional_amount: 500 })[ADDITIONAL]).toBe(500);
  });

  it('does not promise older students keep both pieces', () => {
    const opt = getReformOptionsForState('IN', 2026).dependent_exemption_options[0];
    const toggle = opt.adjustable_params!.find(p => p.name === 'age_limit_enabled')!;
    expect(toggle.description).not.toContain('keep the current-law dependent exemption');
    expect(toggle.description).toContain('Eliminate');
  });

  it('preserves legacy shared amounts and distinguishes new base edits', async () => {
    const { encodeReportConfig, decodeReportConfig, upgradeReportConfig } =
      await import('@/lib/share-link');
    const shared = (pv: Record<string, number>, configVersion?: number, reformLabels?: string[]) => {
      const config = { configVersion, reformLabels, parameterValues: { in_dependent_exemption: pv } };
      const parsed = decodeReportConfig<typeof config>(encodeReportConfig(config))!;
      return upgradeReportConfig(parsed).parameterValues.in_dependent_exemption;
    };
    for (const year of [2026, 2027, 2028]) {
      expect(build(shared({ amount: 500 }), year)).toEqual({ [ADDITIONAL]: 500 });
      expect(build(shared({ amount: 0 }), year)).toEqual({ [ADDITIONAL]: 0 });
      expect(build(shared({ amount: 1500 }), year)).toEqual({});
      expect(build(shared({ amount: 500 }, 2), year)).toEqual({
        [`${C}.in_effect`]: true, [`${C}.amount`]: 500,
      });
    }
    const base = { amount: 500 };
    expect(shared(base, undefined, ['Indiana Dependent exemption: Exemption per dependent $1,000 → $500'])).toEqual(base);
    const both = { ...base, additional_amount: 700 };
    expect(shared(both)).toEqual(both);
    const capped = { ...base, age_limit_enabled: 1 };
    expect(shared(capped)).toEqual(capped);
  });
});
