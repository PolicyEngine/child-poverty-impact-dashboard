import { reformLabels } from './reform-label';
import { AVAILABLE_YEARS, getReformOptionsForState } from './state-programs';

const CARD = 'in_dependent_exemption';
/** What the older card started from: the additional exemption until #169. */
const OLDER_START = 1500;

/** A report as the site saves it today. Use it when a report is made and when
 *  one is opened. Only reports with Indiana's dependent exemption card change.
 *
 *  Until #169 that card had one `amount`: the $1,500 additional exemption or,
 *  under an age limit, the $1,000 one. Now `amount` is the $1,000 one, and
 *  `additional_amount` the $1,500 one. The summary says which card wrote a
 *  report, but the share store leaves the summary out when it compares
 *  reports, and keeps the last one saved. So a report that sets `amount` now
 *  always saves both, and the summary always comes from the values. */
export function asSavedToday<T extends {
  states?: string[];
  year?: number | null;
  selectedReforms?: string[];
  parameterValues?: Record<string, Record<string, number>>;
  reformLabels?: string[];
}>(config: T): T {
  if (!config.selectedReforms?.includes(CARD)) return config;
  // Reports made before #91 could keep the card after a change of state.
  const states = [...(config.states ?? []), 'IN'];
  // The page once offered 2029 and 2030, which have no options of their own.
  const year = AVAILABLE_YEARS.find((y) => y === config.year) ?? AVAILABLE_YEARS[0];
  const years = [...new Set([year, ...AVAILABLE_YEARS])];
  const options = states.flatMap((s) => years.map((y) => getReformOptionsForState(s, y)));

  const { [CARD]: saved = {}, ...others } = config.parameterValues ?? {};
  const { amount, ...rest } = saved;
  let values = saved;
  if (amount !== undefined && rest.additional_amount === undefined && !rest.eliminate) {
    const [card] = getReformOptionsForState('IN', year).dependent_exemption_options;
    const unchanged = card.adjustable_params!.find((p) => p.name === 'additional_amount')!;
    const both = { ...saved, additional_amount: unchanged.default_value };
    const today = config.reformLabels?.some((l) => l.includes('Exemption per dependent'));
    if (today) values = both;
    // Current law, which the older card could save but never sent.
    else if (amount === OLDER_START) values = rest;
    else if (rest.age_limit_enabled) values = both;
    else values = { ...rest, additional_amount: amount };
  }

  const parameterValues = Object.keys(values).length ? { ...others, [CARD]: values } : others;
  return {
    ...config,
    parameterValues,
    reformLabels: reformLabels(
      config.selectedReforms, options, parameterValues, config.year ?? year, config.states ?? ['IN'],
    ),
  };
}
