import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page, { generateMetadata } from '@/app/report/results/page';
import { runAnalysisFromOptions } from '@/lib/api';
import { createShareLink, fetchShareLink } from '@/lib/modalApi';
import { reloadOnReportLink } from '@/lib/report-address';
import { decodeReportConfig, encodeReportConfig } from '@/lib/share-link';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/modalApi', () => ({ createShareLink: vi.fn(), fetchShareLink: vi.fn() }));
vi.mock('@/lib/api', () => ({ runAnalysisFromOptions: vi.fn(() => new Promise(() => {})) }));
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
  vi.mocked(runAnalysisFromOptions).mockClear();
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
    ['an older link with something else after the #', '?r=82#a=1', '#r=82'],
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
  it('names the tab when a label has extra spaces', async () => {
    open(`${PATH}#c=${encodeReportConfig({ ...STATEWIDE, reformLabels: [' CTC  NY '] })}`);
    // Without the fix, this never ends.
    await show();
    document.title = 'Report Results | Child Poverty Impact Dashboard';
    await waitFor(() => expect(document.title).toMatch(/^Alabama \(2026\): CTC NY \|/));
  });

  it('settles on a short link and names the tab', async () => {
    open(`${PATH}#c=${encodeReportConfig(STATEWIDE)}`);
    await show();
    await waitFor(() => expect(address()).toBe(`${PATH}#r=82`));
    const title =
      'Alabama (2026): Alabama EITC: Match rate 0% → 20% | Child Poverty Impact Dashboard';
    expect(document.title).toBe(title);
    // Next can write the page's general title after the report has loaded.
    document.title = 'Report Results | Child Poverty Impact Dashboard';
    await waitFor(() => expect(document.title).toBe(title));
    // The copied link keeps its id in the ? part, for link previews.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Share' })); });
    expect(new URL(copied()!).search).toBe('?r=82');
    expect(createShareLink).toHaveBeenCalledTimes(1);
  });
});

it.each([
  ['its number is looked up', '#r=6'],
  ['its short link is made', `#c=${encodeReportConfig(STATEWIDE)}`],
])('leaves the next page alone when the visitor goes while %s', async (_label, opened) => {
  const answers: (() => void)[] = [];
  const late = <T,>(value: T) => new Promise<T>((done) => { answers.push(() => done(value)); });
  vi.mocked(fetchShareLink).mockReturnValue(late(HOUSEHOLD));
  vi.mocked(createShareLink).mockReturnValue(late('82'));
  open(PATH + opened);
  await show();
  cleanup();
  open('/report');
  await act(async () => { answers.forEach((answer) => answer()); });
  expect(address()).toBe('/report');
});

it("keeps the router's state, which Back needs", async () => {
  sessionStorage.setItem('reportConfig', JSON.stringify(HOUSEHOLD));
  window.history.replaceState({ __NA: true }, '', PATH);
  await show();
  expect(linked()).toEqual(HOUSEHOLD);
  expect(window.history.state).toEqual({ __NA: true });
});

describe('loads the page afresh', () => {
  // jsdom can't load a page, and says so.
  const asked = () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    return () => waitFor(() => expect(String(error.mock.lastCall)).toMatch(/navigation/));
  };

  it('for a new report, at the app\'s own path', async () => {
    const assign = vi.fn();
    vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/us/child-poverty-impact-dashboard');
    vi.resetModules();
    const { openReport } = await import('@/lib/report-address');
    vi.stubGlobal('location', { assign });
    openReport('abc');
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    expect(assign).toHaveBeenCalledWith(`${PATH}#c=abc`);
  });

  it('when another report link opens in the same tab', async () => {
    const loads = asked();
    const stop = reloadOnReportLink();
    const changed = new Promise((r) => window.addEventListener('hashchange', r, { once: true }));
    window.location.hash = 'r=83';
    await changed;
    await loads();
    stop();
  });
});

it('asks the share service only for an id', async () => {
  const { fetchShareLink: fetchReal } =
    await vi.importActual<typeof import('@/lib/modalApi')>('@/lib/modalApi');
  vi.stubEnv('NEXT_PUBLIC_MODAL_CPID_URL', 'https://share.test');
  const service = vi.fn(
    async (_url: string) => new Response(JSON.stringify({ config: STATEWIDE }))
  );
  vi.stubGlobal('fetch', service);
  expect(await fetchReal('82')).toEqual(STATEWIDE);
  expect(await fetchReal('1a2b3c4d5e')).toEqual(STATEWIDE);
  expect(await fetchReal(`82#c=${encodeReportConfig(HOUSEHOLD)}`)).toBeNull();
  expect(await fetchReal(encodeReportConfig(HOUSEHOLD))).toBeNull();
  expect(service.mock.calls.map(([url]) => url)).toEqual([
    'https://share.test/share/82',
    'https://share.test/share/1a2b3c4d5e',
  ]);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('a report from Indiana\'s older dependent exemption card', () => {
  const indiana = (values: Record<string, number>, summary: string) => ({
    ...STATEWIDE,
    states: ['IN'],
    selectedReforms: ['in_dependent_exemption'],
    reformLabels: [`Indiana Dependent exemption: ${summary}`],
    parameterValues: { in_dependent_exemption: values },
  });
  const OLDER = indiana({ amount: 500 }, 'Amount per dependent $1,500 → $500');
  const TODAY = indiana(
    { additional_amount: 500 },
    'Additional exemption per child $1,500 → $500',
  );
  const saved = () => JSON.parse(sessionStorage.getItem('reportConfig')!);
  const ran = () => vi.mocked(runAnalysisFromOptions).mock.lastCall?.[3];

  it('runs, is stored and is kept with its own meaning from a full link', async () => {
    open(`${PATH}#c=${encodeReportConfig(OLDER)}`);
    await show();
    expect(ran()).toEqual(TODAY.parameterValues);
    expect(vi.mocked(createShareLink).mock.calls).toEqual([[TODAY]]);
    expect(saved()).toEqual(TODAY);
    expect(document.title).toContain('Additional exemption per child $1,500 → $500');
  });

  it('shares that meaning when the store is off', async () => {
    vi.mocked(createShareLink).mockRejectedValue(new Error('store is off'));
    open(`${PATH}#c=${encodeReportConfig(OLDER)}`);
    await show();
    expect(linked()).toEqual(OLDER);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Share' })); });
    const shared = new URLSearchParams(new URL(copied()!).hash.slice(1)).get('c')!;
    expect(decodeReportConfig(shared)).toEqual(TODAY);
  });

  it('puts it in the address from this tab', async () => {
    vi.mocked(createShareLink).mockRejectedValue(new Error('store is off'));
    sessionStorage.setItem('reportConfig', JSON.stringify(OLDER));
    open(PATH);
    await show();
    expect(linked()).toEqual(TODAY);
    expect(ran()).toEqual(TODAY.parameterValues);
  });

  it('runs it from a short link, whose stored copy stays as it is', async () => {
    vi.mocked(fetchShareLink).mockResolvedValue(OLDER);
    open(`${PATH}#r=82`);
    await show();
    expect(ran()).toEqual(TODAY.parameterValues);
    expect(saved()).toEqual(TODAY);
    expect(createShareLink).not.toHaveBeenCalled();
  });

  it('names it that way in link previews', async () => {
    const c = encodeReportConfig(OLDER);
    const { title } = await generateMetadata({ searchParams: Promise.resolve({ c }) });
    expect(title).toBe(`Indiana (2026): ${TODAY.reformLabels[0]}`);
  });
});

it('a report without Indiana\'s card is stored exactly as it was', async () => {
  open(`${PATH}#c=${encodeReportConfig(STATEWIDE)}`);
  await show();
  expect(vi.mocked(createShareLink).mock.calls).toEqual([[STATEWIDE]]);
});
