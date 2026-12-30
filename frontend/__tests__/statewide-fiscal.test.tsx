import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { StatewideFiscal } from '@/components/StatewideTabs';
import { runAnalysisFromOptions } from '@/lib/api';
import { runEconomyOnModal, type EconomyImpactResult } from '@/lib/modalApi';

vi.mock('@/lib/modalApi', () => ({
  modalConfigured: () => true,
  runEconomyOnModal: vi.fn(),
}));

async function showBudget(state: string, stacked: boolean) {
  // A million equal weights make the $101 refund saving visible in the cards.
  const saving = state === 'MN' ? 101e6 : 0;
  vi.mocked(runEconomyOnModal).mockResolvedValue({
    fiscal: {
      state_benefit_change: -saving,
      benefit_change: 10e6 - saving,
      ubi_change: 10e6,
      federal_tax_change: -20e6,
      ctc_change: 20e6,
      state_tax_change: 0,
      total_budgetary_impact: saving - 30e6,
      stacked: stacked ? {
        base_federal: -10e6,
        base_state: saving,
        rows: [{ key: 'federal_ctc', federal: -20e6, state: 0 }],
      } : undefined,
    },
  } as EconomyImpactResult);
  const results = await runAnalysisFromOptions(state, 2026, []);
  render(<StatewideFiscal state={state} results={results} year={2026} basicIncomeName="Child allowance" />);
}

it.each([true, false])('assigns the refund and allowance once (stacked %s)', async (stacked) => {
  await showBudget('MN', stacked);
  expect(screen.getByText('State', { selector: 'p' }).parentElement).toHaveTextContent('+$91M');
  expect(screen.getByText('Federal', { selector: 'p' }).parentElement).toHaveTextContent('-$20M');
  expect(screen.getByText('Total', { selector: 'p' }).parentElement).toHaveTextContent('+$71M');
  if (stacked) {
    const row = screen.getByText('Other effects of the provisions above').closest('tr')!;
    expect(Array.from(row.cells, cell => cell.textContent).slice(1)).toEqual(['—', '+$101M', '+$101M']);
  } else {
    expect(screen.getByText('State tax and benefit interactions').closest('tr')).toHaveTextContent('+$101M');
  }
});

it('states the scope of the New York total', async () => {
  await showBudget('NY', false);
  expect(screen.getByText(/totals exclude local income taxes/i)).toBeVisible();
});
