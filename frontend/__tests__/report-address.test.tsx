import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from '@/app/report/results/page';
import { createShareLink, fetchShareLink } from '@/lib/modalApi';
import { reloadOnReportLink } from '@/lib/report-address';
import { decodeReportConfig, encodeReportConfig } from '@/lib/share-link';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/modalApi', () => ({ createShareLink: vi.fn(), fetchShareLink: vi.fn() }));
vi.mock('@/lib/api', () => ({ runAnalysisFromOptions: () => new Promise(() => {}) }));
vi.mock('@/lib/household-api', () => ({
  calculateImpact: () => new Promise(() => {}),
  calculateBaseline: () => new Promise(() => {}),
  runIncomeSweep: () => new Promise(() => {}),
}));
vi.mock('@/components/DistrictImpacts', () => ({ default: () => null }));

const PATH = '/us/child-poverty-impact-dashboard/report/results';
const STATEWIDE = {
  states: ['AL'],
  populationType: 'statewide',
  household: null,
  selectedReforms: ['al_eitc'],
  reformLabels: ['Alabama EITC: Match rate 0% → 20%'],
  parameterValues: { al_eitc: { match_rate: 20 } },
  year: 2026,
};
const HOUSEHOLD = {
  ...STATEWIDE,
  populationType: 'household',
  household: {
    state: 'AL',
    year: 2026,
    filing_status: 'single',
    adults: [{ age: 41 }],
    children: [{ age: 5 }],
    income: { employment_income: 33333 },
  },
};
const address = () => window.location.pathname + window.location.search + window.location.hash;
const open = (url: string) => window.history.replaceState(null, '', url);
const linked = () =>
  decodeReportConfig(new URLSearchParams(window.location.hash.slice(1)).get('c') ?? '');
const copied = () => vi.mocked(navigator.clipboard.writeText).mock.lastCall?.[0];
const show = () => act(async () => { render(<Page />); });

/** Run the script the page really emits, before the page or Analytics starts. */
function runPageScript() {
  const page = new DOMParser().parseFromString(renderToStaticMarkup(<Page />), 'text/html');
  window.eval(page.querySelector('script')!.textContent!);
}

beforeEach(() => {
  window.scrollTo = vi.fn();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async () => undefined) },
  });
  vi.mocked(createShareLink).mockReset().mockResolvedValue('82');
  vi.mocked(fetchShareLink).mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  open('/');
});

describe('the script the results page runs first', () => {
  it.each([
    ['an older full link', '?c=abc', '#c=abc'],
    ['a short link', '?r=82', '#r=82'],
    ['a short link from a campaign', '?r=82&utm_source=mailchimp', '?utm_source=mailchimp#r=82'],
    ['a newer link', '#c=abc', '#c=abc'],
    ['a newer link with an unknown tag', '?mc_cid=1#c=abc', '#c=abc'],
    ['a page with no report', '', ''],
  ])('%s ends with its report only after the #', (_label, opened, expected) => {
    open(PATH + opened);
    const wrapped = vi.spyOn(window.history, 'replaceState');
    runPageScript();
    expect(address()).toBe(PATH + expected);
    // Analytics wraps this function, so it must never see the older address.
    expect(wrapped).not.toHaveBeenCalled();
  });
});

describe('a report with a household', () => {
  it.each(['?', '#'])('opens from a link after the %s, and is never stored', async (mark) => {
    open(`${PATH}${mark}c=${encodeReportConfig(HOUSEHOLD)}`);
    await show();
    expect(screen.getByText(/Employment income \$33,333/)).toBeInTheDocument();
    expect(window.location.search).toBe('');
    expect(linked()).toEqual(HOUSEHOLD);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Share' })); });
    const url = new URL(copied()!);
    expect(url.search).toBe('');
    expect(decodeReportConfig(new URLSearchParams(url.hash.slice(1)).get('c')!)).toEqual(HOUSEHOLD);
    expect(createShareLink).not.toHaveBeenCalled();
  });

  it('is not stored when it comes from this tab', async () => {
    sessionStorage.setItem('reportConfig', JSON.stringify(HOUSEHOLD));
    open(PATH);
    await show();
    expect(linked()).toEqual(HOUSEHOLD);
    expect(createShareLink).not.toHaveBeenCalled();
  });

  it('drops its number when an older short link opens it', async () => {
    vi.mocked(fetchShareLink).mockResolvedValue(HOUSEHOLD);
    open(`${PATH}?r=6`);
    await show();
    await waitFor(() => expect(linked()).toEqual(HOUSEHOLD));
    expect(fetchShareLink).toHaveBeenCalledWith('6');
    expect(address()).not.toContain('r=6');
  });
});

describe('a report with no household', () => {
  it('settles on a short link and names the tab', async () => {
    open(`${PATH}#c=${encodeReportConfig(STATEWIDE)}`);
    await show();
    await waitFor(() => expect(address()).toBe(`${PATH}#r=82`));
    expect(document.title).toBe(
      'Alabama (2026): Alabama EITC: Match rate 0% → 20% | Child Poverty Impact Dashboard',
    );
    // The copied link keeps its id in the ? part, for link previews.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Share' })); });
    expect(new URL(copied()!).search).toBe('?r=82');
    expect(createShareLink).toHaveBeenCalledTimes(1);
  });
});

it('reloads when another report link opens in the same tab', async () => {
  // jsdom can't reload, and says so.
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const stop = reloadOnReportLink();
  const changed = new Promise((r) => window.addEventListener('hashchange', r, { once: true }));
  window.location.hash = 'r=83';
  await changed;
  await waitFor(() => expect(String(error.mock.lastCall)).toMatch(/navigation/));
  stop();
});
