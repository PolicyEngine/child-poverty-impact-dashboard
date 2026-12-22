import { US_STATES } from './household-types';

/** The parts of a report its title uses. */
export interface TitledReport {
  states?: string[];
  state?: string | null;
  year?: number | null;
  reformLabels?: string[];
  selectedReforms?: string[];
}

/**
 * Name the tab after its report. Next writes the page's general title when it
 * finishes loading, which can be later, so put the report's back when it does.
 */
export function keepTabTitle(text: string): () => void {
  // The browser drops extra spaces from a title, so compare without them.
  const title = text.replace(/[\t\n\f\r ]+/g, ' ').trim();
  const keep = () => {
    if (document.title !== title) document.title = title;
  };
  keep();
  const observer = new MutationObserver(keep);
  observer.observe(document.head, { childList: true, characterData: true, subtree: true });
  return () => observer.disconnect();
}

/** What a report covers, for its title. Never uses the household. */
export function reportName(
  config: TitledReport,
): { where: string; reforms: string } | null {
  const states = (config.states?.length ? config.states : [config.state]).filter(
    (s): s is string => !!s,
  );
  if (states.length === 0) return null;
  const names =
    states.length <= 2
      ? states.map((s) => US_STATES[s] ?? s).join(' & ')
      : `${states.length} states`;
  const reforms = config.reformLabels?.length
    ? config.reformLabels.join('; ')
    : config.selectedReforms?.length
      ? `${config.selectedReforms.length} reform(s)`
      : 'Baseline';
  return { where: config.year ? `${names} (${config.year})` : names, reforms };
}
