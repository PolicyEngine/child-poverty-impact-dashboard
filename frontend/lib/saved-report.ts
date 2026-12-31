import { reformLabel } from './reform-label';
import { getReformOptionsForState } from './state-programs';

const CARD = 'in_dependent_exemption';
/** Indiana's additional exemption under current law. */
const ADDITIONAL = 1500;

/** A report as the site saves it today. Use it when a report is made and when
 *  one is opened. Only reports with Indiana's dependent exemption card change.
 *
 *  Until #169 that card had one `amount`: the $1,500 additional exemption or,
 *  under an age limit, the $1,000 one. Now `amount` is the $1,000 one, and
 *  `additional_amount` the $1,500 one. The summary says which card wrote a
 *  report, but the share store leaves the summary out when it compares
 *  reports. So a report that sets `amount` now always says both. */
export function asSavedToday<T extends {
  selectedReforms?: string[];
  parameterValues?: Record<string, Record<string, number>>;
  reformLabels?: string[];
}>(config: T): T {
  if (!config.selectedReforms?.includes(CARD)) return config;
  const { [CARD]: saved = {}, ...others } = config.parameterValues ?? {};
  const { amount, ...rest } = saved;
  let values = saved;
  if (amount !== undefined && rest.additional_amount === undefined && !rest.eliminate) {
    const today = config.reformLabels?.some((l) => l.includes('Exemption per dependent'));
    if (today) values = { ...saved, additional_amount: ADDITIONAL };
    // Current law, which the older card could save but never sent.
    else if (amount === ADDITIONAL) values = rest;
    else if (rest.age_limit_enabled) values = { ...saved, additional_amount: ADDITIONAL };
    else values = { ...rest, additional_amount: amount };
  }

  const option = getReformOptionsForState('IN').dependent_exemption_options[0];
  const summary = reformLabel(CARD, option, values);
  return {
    ...config,
    parameterValues: Object.keys(values).length ? { ...others, [CARD]: values } : others,
    ...(config.reformLabels && {
      reformLabels: config.reformLabels.flatMap((label) =>
        label === CARD || label.startsWith(option.name) ? summary ?? [] : label),
    }),
  };
}
