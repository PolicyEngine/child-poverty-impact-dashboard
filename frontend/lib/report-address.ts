/**
 * A report's settings, or its short id, go after the # in the address. Browsers
 * never send that part to a server or to the next page, and Google Analytics
 * leaves it out. It does record the ? part, where older links keep them.
 */

import { withBasePath } from './base-path';

/**
 * Move an older link's report after the #. Campaign tags stay, because
 * Analytics needs them. The results page runs this as an inline script before
 * Analytics loads, so it can't use anything outside itself.
 */
export function moveReportOutOfQuery(): void {
  const { search, pathname, hash } = window.location;
  const campaign = new URLSearchParams();
  const report = new URLSearchParams();
  new URLSearchParams(search).forEach((value, key) => {
    const kept = /^(utm_\w+|gclid|gbraid|wbraid|dclid|fbclid|_gl)$/.test(key);
    (kept ? campaign : report).append(key, value);
  });
  if (!report.toString()) return;
  // A newer link already has its report after the #. Anything else in the
  // query, such as a newsletter's own tag, must not replace it.
  const moved = /[#&][cr]=/.test(hash) ? hash : `#${report}`;
  const query = campaign.toString();
  // Analytics can wrap history.replaceState, which would show it the old address.
  window.History.prototype.replaceState.call(
    window.history,
    window.history.state,
    '',
    `${pathname}${query && `?${query}`}${moved}`,
  );
}

/** The report in the address: its settings (`c`) or its short id (`r`). */
export const reportParams = () => new URLSearchParams(window.location.hash.slice(1));

/** Put a report in the address. Keeps the router's own state, which Back needs. */
export function setReportParam(name: string, value: string): void {
  const { pathname, search } = window.location;
  window.history.replaceState(
    window.history.state,
    '',
    `${pathname}${search}#${name}=${value}`,
  );
}

/**
 * Open the results page for a new report. This loads the page afresh, because
 * the router remembers the results page's last address, report included, and
 * would add the new report after the old one.
 */
export function openReport(encoded: string): void {
  window.location.assign(withBasePath(`/report/results#c=${encoded}`));
}

/**
 * Load the report when a link to one opens in the same tab. Only the part after
 * the # changes then, so the browser doesn't load the page again itself.
 */
export function reloadOnReportLink(): () => void {
  const reload = () => {
    if (window.location.hash.includes('=')) window.location.reload();
  };
  window.addEventListener('hashchange', reload);
  return () => window.removeEventListener('hashchange', reload);
}
