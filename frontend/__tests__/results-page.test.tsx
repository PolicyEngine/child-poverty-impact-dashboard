import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ResultsPage from '@/app/report/results/ResultsClient';
import { runAnalysisFromOptions } from '@/lib/api';
import type { AnalysisResponse } from '@/lib/types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/api', () => ({ runAnalysisFromOptions: vi.fn() }));
vi.mock('@/lib/modalApi', () => ({
  createShareLink: () => Promise.reject(new Error('no share store in tests')),
  fetchShareLink: vi.fn(),
}));

// Only what the Budgetary tab reads: a $3.15B payment and nothing else.
const fiscal_cost = {
  total_cost_billions: 3.15,
  federal_cost_billions: 0,
  state_cost_billions: 0,
  state_benefit_cost_billions: 0,
  ubi_cost_billions: 3.15,
  ctc_cost_billions: 0,
  eitc_cost_billions: 0,
  dependent_exemption_cost_billions: 0,
  snap_cost_billions: 0,
  state_ctc_cost_billions: 0,
  state_eitc_cost_billions: 0,
};
// One payload shape per budget table: by program, and stacked by provision.
const stacked = {
  ...fiscal_cost,
  stacked_base_federal_billions: -3.15,
  stacked_base_state_billions: 0,
  stacked_rows: [
    { key: 'state_eitc', federal_billions: 0, state_billions: -0.5 },
  ],
};

async function openBudgetTab(selectedReform: string, cost: object) {
  // Results land after the tab is open, so only this tab renders them.
  let finish!: (results: AnalysisResponse) => void;
  vi.mocked(runAnalysisFromOptions).mockReturnValue(
    new Promise((resolve) => (finish = resolve)),
  );
  sessionStorage.setItem(
    'reportConfig',
    JSON.stringify({
      states: ['NV'],
      year: 2026,
      populationType: 'statewide',
      selectedReforms: [selectedReform],
      parameterValues: {},
    }),
  );
  render(<ResultsPage />);
  fireEvent.click(await screen.findByRole('button', { name: /budget/i }));
  finish({ fiscal_cost: cost } as unknown as AnalysisResponse);
  await screen.findByText('Budgetary impact (2026)');
}

describe('the Budgetary tab names the selected program', () => {
  beforeEach(() => {
    window.scrollTo = vi.fn();
  });
  afterEach(() => {
    sessionStorage.clear();
    // The page puts the report in the address, which wins on the next load.
    window.history.replaceState(null, '', '/');
  });

  const UBI = 'Universal basic income';
  const ALLOWANCE = 'Child allowance';

  it.each([
    { id: 'universal_basic_income', name: UBI, other: ALLOWANCE, table: 'program', cost: fiscal_cost },
    { id: 'universal_basic_income', name: UBI, other: ALLOWANCE, table: 'stacked', cost: stacked },
    { id: 'child_allowance', name: ALLOWANCE, other: UBI, table: 'program', cost: fiscal_cost },
    { id: 'child_allowance', name: ALLOWANCE, other: UBI, table: 'stacked', cost: stacked },
  ])('$name, in the $table table', async ({ id, name, other, table, cost }) => {
    await openBudgetTab(id, cost);
    expect(screen.getByRole('cell', { name })).toBeInTheDocument();
    // The stacked table has a State column of its own; the other doesn't.
    expect(screen.queryAllByRole('columnheader', { name: 'State' })).toHaveLength(
      table === 'stacked' ? 1 : 0,
    );
    expect(
      screen.getByText(new RegExp(`The ${name} is modeled as a state-level`, 'i')),
    ).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(other, 'i'))).not.toBeInTheDocument();
  });
});
