// Household configuration types

export type FilingStatus =
  | 'single'
  | 'married_filing_jointly'
  | 'married_filing_separately'
  | 'head_of_household'
  | 'surviving_spouse';

export interface PersonInput {
  age: number;
  is_disabled?: boolean;
}

export type ChildInput = PersonInput;

export interface IncomeInput {
  employment_income: number;
  spouse_employment_income?: number;
  self_employment_income?: number;
  social_security_income?: number;
  unemployment_income?: number;
  pension_income?: number;
  capital_gains?: number;
  dividend_income?: number;
  taxable_interest_income?: number;
  taxable_retirement_distributions?: number;
}

export interface HouseholdInput {
  state: string;
  year: number;
  filing_status: FilingStatus;
  adults: PersonInput[];
  children: ChildInput[];
  income: IncomeInput;
  rent_monthly?: number;
}

export interface HouseholdResults {
  year: number;
  state: string;
  gross_income: number;
  adjusted_gross_income: number;
  federal_income_tax: number;
  state_income_tax: number;
  payroll_tax: number;
  net_income: number;
  federal_ctc: number;
  federal_eitc: number;
  state_ctc: number;
  state_eitc: number;
  child_allowance: number;
  snap_benefits: number;
  total_benefits: number;
  in_poverty: boolean;
  in_deep_poverty: boolean;
  poverty_gap: number;
  effective_tax_rate: number;
  total_child_benefits: number;
  /** Isolated dependent-exemption portion of the state income-tax change
   *  (baseline state tax − dependent-only state tax). Positive when the
   *  exemption is raised, negative when shrunk/eliminated; 0 when no
   *  dependent-exemption reform is applied. */
  dependent_exemption_change?: number;
  /** Per-state extra credit (currently Idaho's grocery credit); absent for
   *  states without one and on results cached before 2026-09-01. */
  grocery_credit?: number;
}

export interface HouseholdImpact {
  baseline: HouseholdResults;
  reform: HouseholdResults;
  net_income_change: number;
  percent_income_change: number;
  ctc_change: number;
  eitc_change: number;
  poverty_status_change: 'lifted' | 'fell_into' | 'unchanged';
}

export interface AdjustableParameter {
  name: string;
  label: string;
  min_value: number;
  max_value: number;
  default_value: number;
  step: number;
  unit: string;
  description: string;
  /** 'number' (default) renders an input + slider; 'toggle' a checkbox. */
  control?: 'number' | 'toggle';
  /** Only show when the named sibling param is truthy (>0). */
  depends_on?: string;
  /** Only show when the named sibling param is falsy (0). */
  depends_on_off?: string;
  /** Param belongs to a proposed reform with no current-law counterpart —
   *  summaries show the entered value alone, not a "default → value" change. */
  reform_only?: boolean;
}

export interface ReformOption {
  id: string;
  name: string;
  description: string;
  category: string;
  estimated_household_impact?: number;
  customizable_params: string[];
  is_configurable?: boolean;
  adjustable_params?: AdjustableParameter[];
  /** IDs that cannot be selected at the same time as this option. */
  exclusive_with?: string[];
  /** Shown greyed-out and non-selectable — planned but not yet wired. */
  in_development?: boolean;
  /** Creates a program that doesn't exist in current law — summaries show
   *  the entered value alone, not a "default → value" change. */
  creates_program?: boolean;
}

export interface StateReformOptions {
  state_code: string;
  state_name: string;
  has_income_tax: boolean;
  existing_programs: Record<string, boolean>;
  ctc_options: ReformOption[];
  eitc_options: ReformOption[];
  dependent_exemption_options: ReformOption[];
  grocery_credit_options: ReformOption[];
  snap_options: ReformOption[];
  child_allowance_options: ReformOption[];
  basic_income_options: ReformOption[];
  federal_options: ReformOption[];
}

export interface StatePrograms {
  state_code: string;
  state_name: string;
  has_income_tax: boolean;
  has_state_ctc: boolean;
  ctc_note?: string;
  ctc_name?: string;
  ctc_max_amount?: number;
  ctc_age_limit?: number;
  ctc_refundable?: boolean;
  has_state_eitc: boolean;
  eitc_name?: string;
  eitc_match_rate?: number;
  has_cdcc: boolean;
  has_dependent_exemption: boolean;
}

export interface IncomeSweepDataPoint {
  income: number;
  net_income: number;
  federal_income_tax?: number;
  state_income_tax?: number;
  federal_ctc: number;
  state_ctc: number;
  federal_eitc: number;
  state_eitc: number;
  child_allowance: number;
  snap_benefits: number;
  total_benefits: number;
  effective_tax_rate: number;
  in_poverty: boolean;
  /** Isolated dependent-exemption portion of the state income-tax change at
   *  this income point (baseline state tax − dependent-only state tax). */
  dependent_exemption_change?: number;
  /** Per-state extra credit (currently Idaho's grocery credit). */
  grocery_credit?: number;
}

export interface IncomeSweepResponse {
  state: string;
  year: number;
  /** Reform results at each income point (or baseline if no reform). */
  data_points: IncomeSweepDataPoint[];
  /** Baseline (current-law) results at each income point. */
  baseline_data_points?: IncomeSweepDataPoint[];
}

// Default values
export const defaultHousehold: HouseholdInput = {
  state: 'CA',
  year: 2026,
  filing_status: 'head_of_household',
  adults: [{ age: 30 }],
  // One child by default — a child-poverty dashboard should open with the
  // child-linked credits visible (matches the RCC wizard's default).
  children: [{ age: 5 }],
  income: {
    employment_income: 40000,
  },
};

export const defaultSingleParent: HouseholdInput = {
  state: 'CA',
  year: 2026,
  filing_status: 'head_of_household',
  adults: [{ age: 35 }],
  children: [{ age: 5 }, { age: 8 }],
  income: {
    employment_income: 35000,
  },
};

export const defaultMarriedCouple: HouseholdInput = {
  state: 'CA',
  year: 2026,
  filing_status: 'married_filing_jointly',
  adults: [{ age: 35 }, { age: 33 }],
  children: [{ age: 3 }, { age: 7 }],
  income: {
    employment_income: 90000,
  },
};

// State list with names
export const US_STATES: Record<string, string> = {
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  DC: 'District of Columbia',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawaii',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Louisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Michigan',
  MN: 'Minnesota',
  MS: 'Mississippi',
  MO: 'Missouri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'New Hampshire',
  NJ: 'New Jersey',
  NM: 'New Mexico',
  NY: 'New York',
  NC: 'North Carolina',
  ND: 'North Dakota',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregon',
  PA: 'Pennsylvania',
  RI: 'Rhode Island',
  SC: 'South Carolina',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'West Virginia',
  WI: 'Wisconsin',
  WY: 'Wyoming',
};
