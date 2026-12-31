import { reformLabel } from './reform-label';
import { getReformOptionsForState } from './state-programs';

const CARD = 'in_dependent_exemption';

/** Write a saved report that uses Indiana's dependent exemption card the way
 *  the card writes it today: it keeps its first meaning, and its summary says
 *  what it does. Other reports, and today's own, come back as they were.
 *
 *  Until #169 the card had one amount: the $1,500 additional exemption or,
 *  under an age limit, the $1,000 one. Now `amount` is always the $1,000 one.
 *  The report's summary says which card wrote it. */
export function upgradeReport<T extends {
  selectedReforms?: string[];
  parameterValues?: Record<string, Record<string, number>>;
  reformLabels?: string[];
}>(config: T): T {
  const saved = config.parameterValues?.[CARD];
  if (!saved || !config.selectedReforms?.includes(CARD)) return config;
  const { amount, ...rest } = saved;
  const older =
    amount !== undefined && rest.additional_amount === undefined && !rest.eliminate &&
    !config.reformLabels?.some((label) => label.includes('Exemption per dependent'));
  let values = saved;
  // $1,500 was the older card's current law, which it could save but never sent.
  if (older && amount === 1500) values = rest;
  else if (older && !rest.age_limit_enabled) values = { ...rest, additional_amount: amount };

  const option = getReformOptionsForState('IN').dependent_exemption_options[0];
  const summary = reformLabel(CARD, option, values);
  return {
    ...config,
    parameterValues: { ...config.parameterValues, [CARD]: values },
    ...(config.reformLabels && {
      reformLabels: config.reformLabels.flatMap((label) =>
        label.startsWith(option.name) ? summary ?? [] : label),
    }),
  };
}
