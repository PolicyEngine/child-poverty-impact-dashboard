import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ReportBuilderPage from '@/app/report/ReportClient';
import { calculateImpact, runIncomeSweep } from '@/lib/household-api';
import type { HouseholdInput } from '@/lib/household-types';
import { decodeReportConfig, SHARE_PARAM } from '@/lib/share-link';

const { push, sweep } = vi.hoisted(() => ({
  push: vi.fn(),
  sweep: vi.fn(async () => ({ data_points: [{}] })),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/lib/modalApi', () => ({
  modalConfigured: () => true,
  runHouseholdSweepOnModal: sweep,
}));

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

it('shares only active federal edits and uses them for household results and the income sweep', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  render(<ReportBuilderPage />);
  const click = (text: string) => fireEvent.click(screen.getByText(text));
  const edit = (label: string, value: number) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  // The desktop and mobile state grids both render in jsdom.
  fireEvent.click(screen.getAllByTitle('Massachusetts')[0]);
  click('2028');
  click('Continue');
  fireEvent.click(await screen.findByText('Federal CTC'));
  click('Custom federal CTC');
  expect(screen.getByText('No change yet')).toBeInTheDocument();
  expect(screen.getByText('Continue')).toBeDisabled();
  expect(screen.getByLabelText('Amount per child')).toHaveValue(2300);
  edit('Amount per child', 3000);
  edit('Oldest eligible age', 17);
  edit('Oldest eligible age', 16);
  edit('Earnings threshold', 500);
  click('Fully refundable (no earnings test)');
  expect(screen.queryByLabelText('Earnings threshold')).toBeNull();
  expect(screen.queryByLabelText('Refundable maximum per child')).toBeNull();
  click('Federal EITC');
  expect(screen.getByLabelText('2 children · Maximum credit')).toHaveValue(7728);
  click('Tax Cuts for Workers Act');
  click('Working Parents Tax Relief Act');
  edit('2 children · Maximum credit', 8000);
  edit('No children · Phase-in rate', 10.25);
  click('Continue');
  click('Run analysis');

  const url = new URL(push.mock.calls[0][0], window.location.origin);
  const shared = decodeReportConfig<{
    selectedReforms: string[];
    parameterValues: Record<string, Record<string, number>>;
    reformLabels: string[];
    household: HouseholdInput;
    year: number;
  }>(url.searchParams.get(SHARE_PARAM)!)!;
  expect(shared).toEqual(JSON.parse(sessionStorage.getItem('reportConfig')!));
  expect(shared.year).toBe(2028);
  expect(shared.household.year).toBe(2028);
  expect(shared.selectedReforms).toEqual(['federal_ctc_custom', 'federal_eitc_custom']);
  expect(shared.parameterValues).toEqual({
    federal_ctc_custom: { amount: 3000, fully_refundable: 1 },
    federal_eitc_custom: { max_2: 8000, phase_in_rate_0: 10.25 },
  });
  expect(shared.reformLabels).toEqual([
    'Custom federal CTC: Amount per child $2,300 → $3,000, Fully refundable (no earnings test)',
    'Custom federal EITC: No children · Phase-in rate 7.65% → 10.25%, 2 children · Maximum credit $7,728 → $8,000',
  ]);

  const { household, selectedReforms, parameterValues } = shared;
  await calculateImpact(household, selectedReforms, parameterValues);
  await runIncomeSweep(household, selectedReforms, 0, 50000, 5000, parameterValues);
  expect(sweep).toHaveBeenCalledTimes(2);
  for (const call of sweep.mock.calls) {
    expect(call).toEqual([expect.objectContaining({
      year: 2028,
      state: 'MA',
      reform: {
        'gov.irs.credits.ctc.amount.base[0].amount': 3000,
        'gov.irs.credits.ctc.refundable.fully_refundable': true,
        'gov.irs.credits.eitc.max[2].amount': 8000,
        'gov.irs.credits.eitc.phase_in_rate[0].amount': 0.1025,
      },
    })]);
  }
}, 20000);
