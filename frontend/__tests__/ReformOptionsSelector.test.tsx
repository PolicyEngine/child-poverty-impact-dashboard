import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import ReformOptionsSelector from '@/components/ReformOptionsSelector';
import type { ReformOption, StateReformOptions } from '@/lib/household-types';
import { getReformOptionsForState } from '@/lib/state-programs';

const eitcOption: ReformOption = {
  id: 'ny_eitc',
  name: 'New York EITC',
  description: 'Adjust state EITC as a percentage of the federal EITC.',
  category: 'state_eitc',
  customizable_params: [],
  is_configurable: true,
  estimated_household_impact: 500,
  adjustable_params: [
    {
      name: 'match_rate',
      label: 'Match rate',
      min_value: 0,
      max_value: 100,
      default_value: 30,
      step: 5,
      unit: '%',
      description: 'Percentage of federal EITC.',
    },
  ],
};

const reformOptions: StateReformOptions = {
  state_code: 'NY',
  state_name: 'New York',
  has_income_tax: true,
  existing_programs: {},
  ctc_options: [],
  eitc_options: [eitcOption],
  dependent_exemption_options: [],
  grocery_credit_options: [],
  snap_options: [],
  child_allowance_options: [],
  basic_income_options: [],
  federal_options: [],
};

describe('ReformOptionsSelector', () => {
  it('renders the EITC option for the state', () => {
    render(
      <ReformOptionsSelector
        stateCode="NY"
        reformOptions={reformOptions}
        selectedOptions={[]}
        onSelectionChange={() => {}}
      />
    );
    expect(screen.getByText('New York EITC')).toBeInTheDocument();
  });

  it('calls onSelectionChange when the option card is toggled', () => {
    const onSelectionChange = vi.fn();
    render(
      <ReformOptionsSelector
        stateCode="NY"
        reformOptions={reformOptions}
        selectedOptions={[]}
        onSelectionChange={onSelectionChange}
      />
    );

    fireEvent.click(screen.getByText('New York EITC'));
    expect(onSelectionChange).toHaveBeenCalledWith(['ny_eitc']);
  });

  it('exposes the match-rate slider when an option is selected and reports parameter changes', () => {
    const onParameterChange = vi.fn();
    render(
      <ReformOptionsSelector
        stateCode="NY"
        reformOptions={reformOptions}
        selectedOptions={['ny_eitc']}
        onSelectionChange={() => {}}
        parameterValues={{ ny_eitc: { match_rate: 30 } }}
        onParameterChange={onParameterChange}
      />
    );

    const slider = screen.getByRole('slider');
    fireEvent.change(slider, { target: { value: '50' } });
    expect(onParameterChange).toHaveBeenCalledWith('ny_eitc', 'match_rate', 50);
  });

  it('shows the loading state when isLoading is true', () => {
    render(
      <ReformOptionsSelector
        stateCode="NY"
        selectedOptions={[]}
        onSelectionChange={() => {}}
        isLoading
      />
    );
    expect(screen.getByText(/Loading reform options for NY/)).toBeInTheDocument();
  });

  it('deselects a mutually exclusive reform when its counterpart is chosen', () => {
    const onSelectionChange = vi.fn();
    const childAllowance: ReformOption = {
      id: 'child_allowance',
      name: 'Child allowance',
      description: 'Two-tier child allowance.',
      category: 'child_allowance',
      customizable_params: [],
      exclusive_with: ['baby_bonus'],
    };
    const babyBonus: ReformOption = {
      id: 'baby_bonus',
      name: 'Baby bonus',
      description: 'Under-1 payment.',
      category: 'child_allowance',
      customizable_params: [],
      exclusive_with: ['child_allowance'],
    };
    render(
      <ReformOptionsSelector
        stateCode="NY"
        reformOptions={{
          ...reformOptions,
          child_allowance_options: [childAllowance, babyBonus],
        }}
        selectedOptions={['baby_bonus']}
        onSelectionChange={onSelectionChange}
      />,
    );

    // Child Allowance is not the default tab; switch to it first.
    fireEvent.click(screen.getByText('Child Allowance'));
    fireEvent.click(screen.getByText('Child allowance'));
    // baby_bonus is dropped because child_allowance excludes it.
    expect(onSelectionChange).toHaveBeenCalledWith(['child_allowance']);
  });

  it('swaps the child allowance for the universal basic income', () => {
    const onSelectionChange = vi.fn();
    render(
      <ReformOptionsSelector
        stateCode="NV"
        reformOptions={getReformOptionsForState('NV') as StateReformOptions}
        selectedOptions={['child_allowance', 'snap_reform']}
        onSelectionChange={onSelectionChange}
      />,
    );
    fireEvent.click(screen.getByText('Basic Income'));
    fireEvent.click(screen.getByText('Universal basic income'));
    expect(onSelectionChange).toHaveBeenCalledWith([
      'snap_reform',
      'universal_basic_income',
    ]);
  });

  it.each([
    ['child_allowance', 'Basic Income', 'universal_basic_income'],
    ['universal_basic_income', 'Child Allowance', 'child_allowance'],
  ])('editing an amount swaps %s out, like clicking the card', (selected, tab, edited) => {
    const onSelectionChange = vi.fn();
    const onParameterChange = vi.fn();
    render(
      <ReformOptionsSelector
        stateCode="NV"
        reformOptions={getReformOptionsForState('NV') as StateReformOptions}
        selectedOptions={[selected, 'snap_reform']}
        onSelectionChange={onSelectionChange}
        onParameterChange={onParameterChange}
      />,
    );
    fireEvent.click(screen.getByText(tab));
    const amount = screen.getAllByRole('spinbutton')[0];
    fireEvent.change(amount, { target: { value: '1200' } });
    fireEvent.blur(amount);
    expect(onSelectionChange).toHaveBeenCalledWith(['snap_reform', edited]);
    expect(onParameterChange).toHaveBeenCalledWith(edited, expect.any(String), 1200);
  });

  it('renders an in-development option greyed-out and non-selectable', () => {
    const onSelectionChange = vi.fn();
    const snap: ReformOption = {
      id: 'snap_increase_15',
      name: '15% SNAP benefit increase',
      description: 'Increase SNAP benefits by 15%.',
      category: 'snap',
      customizable_params: [],
      in_development: true,
    };
    render(
      <ReformOptionsSelector
        stateCode="NY"
        reformOptions={{ ...reformOptions, snap_options: [snap] }}
        selectedOptions={[]}
        onSelectionChange={onSelectionChange}
      />,
    );

    fireEvent.click(screen.getByText('SNAP'));
    expect(screen.getByText('In development')).toBeInTheDocument();
    fireEvent.click(screen.getByText('15% SNAP benefit increase'));
    expect(onSelectionChange).not.toHaveBeenCalled();
  });

  it('reveals depends_on params only when the toggle is on', () => {
    const onParameterChange = vi.fn();
    const opt: ReformOption = {
      id: 'child_allowance',
      name: 'Child allowance',
      description: 'allowance',
      category: 'child_allowance',
      customizable_params: [],
      is_configurable: true,
      adjustable_params: [
        {
          name: 'phaseout_enabled',
          label: 'Phase out by income',
          control: 'toggle',
          min_value: 0,
          max_value: 1,
          default_value: 0,
          step: 1,
          unit: '',
          description: 'toggle',
        },
        {
          name: 'phaseout_rate',
          label: 'Phase-out rate',
          depends_on: 'phaseout_enabled',
          min_value: 0,
          max_value: 50,
          default_value: 5,
          step: 1,
          unit: '%',
          description: 'rate',
        },
      ],
    };
    const opts = { ...reformOptions, eitc_options: [opt] };
    const { rerender } = render(
      <ReformOptionsSelector
        stateCode="NY"
        reformOptions={opts}
        selectedOptions={['child_allowance']}
        onSelectionChange={() => {}}
        parameterValues={{ child_allowance: { phaseout_enabled: 0 } }}
        onParameterChange={onParameterChange}
      />,
    );
    // Gated input hidden while the toggle is off.
    expect(screen.queryByText('Phase-out rate')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onParameterChange).toHaveBeenCalledWith(
      'child_allowance',
      'phaseout_enabled',
      1,
    );
    // With the toggle on, the gated input appears.
    rerender(
      <ReformOptionsSelector
        stateCode="NY"
        reformOptions={opts}
        selectedOptions={['child_allowance']}
        onSelectionChange={() => {}}
        parameterValues={{ child_allowance: { phaseout_enabled: 1 } }}
        onParameterChange={onParameterChange}
      />,
    );
    expect(screen.getByText('Phase-out rate')).toBeInTheDocument();
  });

  it('shows an empty-tab message when the active tab has no options', () => {
    render(
      <ReformOptionsSelector
        stateCode="NY"
        reformOptions={{ ...reformOptions, eitc_options: [] }}
        selectedOptions={[]}
        onSelectionChange={() => {}}
      />
    );
    // EITC is the default active tab; the message uses the tab's label.
    expect(
      screen.getByText(/No State EITC options available/),
    ).toBeInTheDocument();
  });
});

describe('custom federal credits', () => {
  it.each([
    ['Federal CTC', 'federal_ctc_custom', 'federal_afa', 'American Family Act', 'Amount per child'],
    ['Federal CTC', 'federal_ctc_custom', 'federal_ctc_expanded', 'Restore 2021 expanded CTC', 'Amount per child'],
    ['Federal EITC', 'federal_eitc_custom', 'federal_tax_cuts_for_workers', 'Tax Cuts for Workers Act', '1 child · Maximum credit'],
    ['Federal EITC', 'federal_eitc_custom', 'federal_working_parents_tax_relief', 'Working Parents Tax Relief Act', '1 child · Maximum credit'],
  ])('swaps %s edits with %s and %s in both directions', (tab, custom, preset, name, field) => {
    const onSelectionChange = vi.fn();
    const selector = (id: string) => (
      <ReformOptionsSelector
        stateCode="OK"
        reformOptions={getReformOptionsForState('OK', 2027) as StateReformOptions}
        selectedOptions={['snap_reform', id]}
        onSelectionChange={onSelectionChange}
      />
    );
    const { rerender } = render(selector(preset));
    fireEvent.click(screen.getByText(tab));
    expect(screen.getByText(/State matches based on the current federal/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(field), { target: { value: 5000 } });
    expect(onSelectionChange).toHaveBeenLastCalledWith(['snap_reform', custom]);
    fireEvent.click(screen.getByText(`Custom federal ${tab.split(' ')[1]}`));
    expect(onSelectionChange).toHaveBeenLastCalledWith(['snap_reform', custom]);
    rerender(selector(custom));
    fireEvent.click(screen.getByText(name));
    expect(onSelectionChange).toHaveBeenLastCalledWith(['snap_reform', preset]);
  });
});
