/**
 * Google Analytics for the dashboard. Every event carries `tool_name`, the
 * custom dimension Teamverse's per-tool analytics (Analytics → Tools) filters
 * on, so new events show up there without any Teamverse change.
 */

export const GA_ID = 'G-2YHG89FY0N';
export const TOOL_NAME = 'child-poverty-impact-dashboard';

/** Kept in page_path: only the opaque short share slug. */
export const PAGE_PATH_PARAMS = ['r'];

/**
 * Kept in page_location: the share slug plus the campaign tags GA4 reads to
 * attribute a session (utm_* and Google Ads' gclid). Everything else, above
 * all the encoded report config in `?c=`, is dropped before collection.
 */
export const PAGE_LOCATION_PARAMS = [
  'r',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'gclid',
];

/**
 * The query string with only the `keep` parameters, in `keep` order, or ''
 * when none are present.
 *
 * The root layout's inline gtag script embeds this function's source, so it
 * must stay self-contained: no references to anything outside its body.
 */
export function keptQuery(search: string, keep: string[]): string {
  const from = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const name of keep) {
    const value = from.get(name);
    if (value) kept.set(name, value);
  }
  const query = kept.toString();
  return query ? '?' + query : '';
}

type Gtag = (...args: unknown[]) => void;

/** Send a GA4 event tagged with this tool's name; a no-op without gtag. */
export function trackEvent(
  name: string,
  params: Record<string, string | number> = {},
): void {
  if (typeof window === 'undefined') return;
  const gtag = (window as unknown as { gtag?: Gtag }).gtag;
  if (typeof gtag !== 'function') return;
  gtag('event', name, { ...params, tool_name: TOOL_NAME });
}

interface ReportShape {
  states?: string[];
  state?: string | null;
  populationType?: string;
  household?: unknown;
  selectedReforms?: string[];
  year?: number | null;
}

/**
 * What a report covers, for report events: no household inputs, only which
 * states, how many reforms, the year and whether it includes a household.
 * GA4 caps a parameter value at 100 characters, so the state list is cut.
 */
export function reportEventParams(
  config: ReportShape,
): Record<string, string | number> {
  const states =
    config.states && config.states.length > 0
      ? config.states
      : config.state
        ? [config.state]
        : [];
  const params: Record<string, string | number> = {
    states: states.join(',').slice(0, 100),
    state_count: states.length,
    population_type: config.household ? 'household' : 'statewide',
    reform_count: (config.selectedReforms ?? []).length,
  };
  if (typeof config.year === 'number') params.report_year = config.year;
  return params;
}
