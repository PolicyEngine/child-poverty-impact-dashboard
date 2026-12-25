import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StatewideOverview, StatewidePoverty } from '@/components/StatewideTabs';
import { runAnalysisFromOptions } from '@/lib/api';
import { runEconomyOnModal, type EconomyImpactResult } from '@/lib/modalApi';

vi.mock('@/lib/modalApi', () => ({
  modalConfigured: () => true,
  runEconomyOnModal: vi.fn(),
}));

// The poverty chart normally measures its container with ResizeObserver.
vi.mock('recharts', async (importOriginal) => ({
  ...await importOriginal<typeof import('recharts')>(),
  ResponsiveContainer: () => null,
}));

const note = 'One sampled household accounts for more than half of this estimate.';

describe.each([
  ['Overview', StatewideOverview],
  ['Poverty Impact', StatewidePoverty],
] as const)('%s', (_, Tab) => {
  it.each([
    { share: 0.51, visible: true },
    { share: 1.25, visible: true },
    { share: 0.5, visible: false },
    { share: 0.4, visible: false },
    { share: null, visible: false },
    { share: undefined, visible: false },
  ])('sets note visibility to $visible for share $share', async ({ share, visible }) => {
    vi.mocked(runEconomyOnModal).mockResolvedValue({
      poverty: {
        child_baseline_rate: 15,
        child_reform_rate: 10,
        children_lifted: 125,
        children_entering: 25,
        ...(share === undefined ? {} : { top_household_share: share }),
      },
    } as EconomyImpactResult);
    const results = await runAnalysisFromOptions('IL', 2026, []);
    render(<Tab results={results} state="IL" year={2026} />);

    expect(screen.getByText('100')).toBeInTheDocument();
    expect(screen.queryByText(note) !== null).toBe(visible);
  });

  it('shows no note when the count rounds to zero', async () => {
    // Alaska's under-4 allowance on the October 2026 data: a near-zero weight.
    vi.mocked(runEconomyOnModal).mockResolvedValue({
      poverty: {
        child_baseline_rate: 15,
        child_reform_rate: 15,
        children_lifted: 0.00004,
        children_entering: 0,
        top_household_share: 1,
      },
    } as EconomyImpactResult);
    const results = await runAnalysisFromOptions('AK', 2026, []);
    render(<Tab results={results} state="AK" year={2026} />);

    expect(screen.queryByText(note)).toBeNull();
  });
});

it('warns beside the rates, and beside the percentage that depends on them', async () => {
  vi.mocked(runEconomyOnModal).mockResolvedValue({
    poverty: {
      child_baseline_rate: 15,
      child_reform_rate: 10,
      children_lifted: 125,
      children_entering: 25,
    },
  } as EconomyImpactResult);
  const results = await runAnalysisFromOptions('CA', 2026, []);
  const { unmount } = render(<StatewidePoverty results={results} state="CA" year={2026} />);
  const rates = screen.getByText(/Our survey weights probably make these rates too low/);
  expect(rates).toHaveTextContent(
    'Our survey weights probably make these rates too low in many states and too high in ' +
    'Georgia. For 2024, we estimate about 10% in New York and 12% in California; the ' +
    'Census Bureau’s 2023–25 averages are 16% and 18%. Where our rate is too low, the percentage cut in ' +
    'child poverty is probably too large. Our data also has too many children in homes ' +
    'without a married couple and too few in large families, so results are less certain ' +
    'for credits that depend on marriage or family size. How we check our rates',
  );
  expect(screen.getByRole('link', { name: 'How we check our rates' }))
    .toHaveAttribute('href', '/about#validation-heading');
  unmount();
  render(<StatewideOverview results={results} state="CA" year={2026} />);
  expect(screen.getByText(/Our survey weights probably make child poverty rates too low/))
    .toHaveTextContent('Where our rate is too low, the percentage cut in child poverty is probably too large.');
});
