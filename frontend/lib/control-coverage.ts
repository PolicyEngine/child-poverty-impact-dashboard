/**
 * Which jurisdictions each state control covers, read from the same registry
 * the report wizard uses. The Methodology page quotes these lists so its
 * counts can't drift from the controls.
 */
import {
  allStateCodes,
  getReformOptionsForState,
  type StateReformOptions,
} from './state-programs';

export interface ControlCoverage {
  /** Jurisdictions whose existing state CTC has a card. */
  existingCtc: string[];
  /** Jurisdictions whose existing state EITC has a card. */
  existingEitc: string[];
  /** Jurisdictions where the EITC card creates a credit. */
  newEitc: string[];
  /** Jurisdictions with no state EITC card. */
  noEitc: string[];
  /** Jurisdictions with a dependent exemption, deduction or credit card. */
  dependentExemption: string[];
  /** Of those, the ones that can only be eliminated. */
  dependentExemptionEliminateOnly: string[];
}

export function controlCoverage(year: number): ControlCoverage {
  const all = allStateCodes()
    .map((code) => getReformOptionsForState(code, year))
    .sort((a, b) => a.state_name.localeCompare(b.state_name));
  const names = (keep: (s: StateReformOptions) => boolean) =>
    all.filter(keep).map((s) => s.state_name);

  return {
    existingCtc: names(
      (s) => s.existing_programs.state_ctc && s.ctc_options.length > 0,
    ),
    existingEitc: names(
      (s) => s.existing_programs.state_eitc && s.eitc_options.length > 0,
    ),
    newEitc: names(
      (s) => !s.existing_programs.state_eitc && s.eitc_options.length > 0,
    ),
    noEitc: names((s) => s.eitc_options.length === 0),
    dependentExemption: names((s) => s.dependent_exemption_options.length > 0),
    dependentExemptionEliminateOnly: names(
      (s) =>
        s.dependent_exemption_options.length > 0 &&
        s.dependent_exemption_options.every((o) =>
          (o.adjustable_params ?? []).every((p) => p.name === 'eliminate'),
        ),
    ),
  };
}

/** "32 states and DC", or "30 states" when DC isn't in the list. */
export function countStates(names: string[]): string {
  const states = names.filter((n) => n !== 'District of Columbia').length;
  return names.length > states ? `${states} states and DC` : `${states} states`;
}

const LIST = new Intl.ListFormat('en-US', { type: 'conjunction' });

/** "A", "A and B", "A, B, and C". */
export function listNames(names: string[]): string {
  return LIST.format(names);
}
