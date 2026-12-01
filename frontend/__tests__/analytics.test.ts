import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PAGE_LOCATION_PARAMS,
  PAGE_PATH_PARAMS,
  TOOL_NAME,
  keptQuery,
  reportEventParams,
  trackEvent,
} from '@/lib/analytics';

describe('keptQuery', () => {
  it('keeps campaign tags and the share slug in page_location', () => {
    const search =
      '?r=82&utm_source=mailchimp&utm_medium=email&utm_campaign=pe-2026-12-01-cpid&other=x';
    expect(keptQuery(search, PAGE_LOCATION_PARAMS)).toBe(
      '?r=82&utm_source=mailchimp&utm_medium=email&utm_campaign=pe-2026-12-01-cpid',
    );
  });

  it('drops the encoded report config', () => {
    expect(keptQuery('?c=eyJzdGF0ZXMiOlsiTUEiXX0&utm_source=t.co', PAGE_LOCATION_PARAMS)).toBe(
      '?utm_source=t.co',
    );
    expect(keptQuery('?c=eyJzdGF0ZXMiOlsiTUEiXX0', PAGE_LOCATION_PARAMS)).toBe('');
  });

  it('keeps only the share slug in page_path', () => {
    expect(keptQuery('?r=82&utm_source=mailchimp', PAGE_PATH_PARAMS)).toBe('?r=82');
    expect(keptQuery('', PAGE_PATH_PARAMS)).toBe('');
  });

  it('runs from its own source, as the layout embeds it', () => {
    const embedded = new Function(`return (${keptQuery.toString()})`)() as typeof keptQuery;
    expect(embedded('?r=5&utm_campaign=x&c=y', PAGE_LOCATION_PARAMS)).toBe('?r=5&utm_campaign=x');
  });
});

describe('reportEventParams', () => {
  it('describes a household report without its inputs', () => {
    const params = reportEventParams({
      states: ['WI'],
      populationType: 'household',
      household: { adults: [{ age: 30 }], income: { employment_income: 40000 } },
      selectedReforms: ['child_allowance', 'wi_dependent_exemption'],
      year: 2027,
    });
    expect(params).toEqual({
      states: 'WI',
      state_count: 1,
      population_type: 'household',
      reform_count: 2,
      report_year: 2027,
    });
  });

  it('reads the legacy single-state field and cuts long state lists to 100 characters', () => {
    expect(reportEventParams({ state: 'MA', selectedReforms: [] }).states).toBe('MA');
    const many = Array.from({ length: 51 }, (_, i) => `S${String(i).padStart(2, '0')}`);
    const params = reportEventParams({ states: many, selectedReforms: ['federal_ctc_expanded'] });
    expect(String(params.states).length).toBe(100);
    expect(params.state_count).toBe(51);
    expect(params.population_type).toBe('statewide');
    expect(params).not.toHaveProperty('report_year');
  });
});

describe('trackEvent', () => {
  afterEach(() => {
    delete (window as unknown as { gtag?: unknown }).gtag;
  });

  it('sends the event with the tool name', () => {
    const gtag = vi.fn();
    (window as unknown as { gtag: unknown }).gtag = gtag;
    trackEvent('report_created', { state_count: 1 });
    expect(gtag).toHaveBeenCalledWith('event', 'report_created', {
      state_count: 1,
      tool_name: TOOL_NAME,
    });
  });

  it('does nothing when gtag has not loaded', () => {
    expect(() => trackEvent('report_created')).not.toThrow();
  });
});
