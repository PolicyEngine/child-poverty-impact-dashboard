import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ReportClient from '@/app/report/ReportClient';
import { openReport } from '@/lib/report-address';
import { decodeReportConfig } from '@/lib/share-link';

vi.mock('@/lib/report-address', () => ({ openReport: vi.fn() }));
vi.mock('@/lib/household-api', () => ({
  getStatePrograms: async () => ({}),
  getReformOptions: async () => ({
    ctc_options: [{ id: 'made_up' }],
    eitc_options: [],
    dependent_exemption_options: (
      await vi.importActual<typeof import('@/lib/state-programs')>('@/lib/state-programs')
    ).getReformOptionsForState('IN').dependent_exemption_options,
    grocery_credit_options: [],
    snap_options: [],
    child_allowance_options: [],
    basic_income_options: [],
    federal_options: [],
  }),
}));
vi.mock('@/components/ReformOptionsSelector', () => ({
  selectionChangesPolicy: () => true,
  default: ({ onSelectionChange, onParameterChange }: {
    onSelectionChange: (ids: string[]) => void;
    onParameterChange: (id: string, name: string, value: number) => void;
  }) => (
    <>
      <button onClick={() => onSelectionChange(['made_up'])}>Made-up reform</button>
      <button
        onClick={() => {
          onSelectionChange(['in_dependent_exemption']);
          onParameterChange('in_dependent_exemption', 'amount', 500);
        }}
      >
        Indiana exemption
      </button>
    </>
  ),
}));
vi.mock('@/components/HouseholdForm', () => ({ default: () => null }));

const click = (name: string) =>
  act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[0]); });
/** What a browser sends when it shows a page, afresh or as it kept it. */
const showPage = (persisted: boolean) =>
  act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted })); });

it('opens the new report, and can run another when Back shows this page again', async () => {
  render(<ReportClient />);
  await click('AL');
  await click('2026');
  await click('Continue');
  await click('Made-up reform');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
  await click('Continue');
  await click('Skip and run statewide only');

  const run = screen.getByRole('button', { name: 'Skip and run statewide only' });
  expect(decodeReportConfig(vi.mocked(openReport).mock.lastCall![0])).toMatchObject({
    states: ['AL'],
    year: 2026,
    household: null,
    selectedReforms: ['made_up'],
  });
  expect(run).toBeDisabled();
  await showPage(false);
  expect(run).toBeDisabled();
  await showPage(true);
  expect(run).toBeEnabled();
});

it("saves both of Indiana's exemptions when the $1,000 one changes", async () => {
  render(<ReportClient />);
  await click('IN');
  await click('2026');
  await click('Continue');
  await click('Indiana exemption');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
  await click('Continue');
  await click('Skip and run statewide only');

  const saved = {
    parameterValues: { in_dependent_exemption: { amount: 500, additional_amount: 1500 } },
    reformLabels: [
      'Indiana Dependent exemption: Exemption per dependent $1,000 → $500, ' +
        'Additional exemption per child $1,500',
    ],
  };
  expect(decodeReportConfig(vi.mocked(openReport).mock.lastCall![0])).toMatchObject(saved);
  expect(JSON.parse(sessionStorage.getItem('reportConfig')!)).toMatchObject(saved);
});
