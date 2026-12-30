import LZString from 'lz-string';
import { BASE_PATH } from './base-path';

/** Deep-link codec for report configurations.
 *
 *  The full report config (states, year, reforms, parameter values,
 *  household) is compressed into a URL-safe string so a results page can be
 *  shared as a link. Recipients decode and recompute; the Modal result cache
 *  makes any config already run on the current build return instantly, so
 *  shared links populate without waiting on a fresh simulation.
 *
 *  The config is versioned (`v`) so the decoder can evolve without breaking
 *  older links. lz-string's EncodedURIComponent alphabet needs no further
 *  escaping, and keeps parameter-heavy configs comfortably inside URL
 *  length limits (~5:1 on JSON this shape).
 */

const SHARE_VERSION = 1;

/** Set on reports that use Indiana's dependent exemption card: from version 2
 *  on, `amount` is the $1,000 exemption and `additional_amount` the $1,500 one. */
export const INDIANA_CONFIG_VERSION = 2;
const INDIANA_CARD = 'in_dependent_exemption';

/** The version to stamp on a new report. Only reports with Indiana's card get
 *  one: the share store hashes the config, and a stamp on every report would
 *  give reports shared before a second short link. */
export function configVersionFor(selectedReforms: string[]): { configVersion?: number } {
  return selectedReforms.includes(INDIANA_CARD) ? { configVersion: INDIANA_CONFIG_VERSION } : {};
}

/** Give an older report with Indiana's card its first meaning, and stamp it.
 *  Use the result everywhere the report goes: the page, the address, the
 *  share store and session storage. Other reports come back unchanged. */
export function upgradeReportConfig<T extends {
  configVersion?: number;
  parameterValues?: Record<string, Record<string, number>>;
  reformLabels?: string[];
}>(config: T): T {
  const indiana = config.parameterValues?.[INDIANA_CARD];
  if (!indiana || (config.configVersion ?? 1) >= INDIANA_CONFIG_VERSION) return config;
  const stamped = { ...config, configVersion: INDIANA_CONFIG_VERSION };
  // Before the two-piece card, an amount without an age limit edited the
  // additional exemption. The first two-piece card labeled its base edits.
  if (
    indiana.amount === undefined || indiana.additional_amount !== undefined ||
    indiana.age_limit_enabled || indiana.eliminate ||
    config.reformLabels?.some(label => label.includes('Exemption per dependent'))
  ) return stamped;

  const { amount, ...rest } = indiana;
  return {
    ...stamped,
    parameterValues: {
      ...config.parameterValues,
      [INDIANA_CARD]: { ...rest, additional_amount: amount },
    },
    ...(config.reformLabels && {
      reformLabels: config.reformLabels.map(label =>
        label.startsWith('Indiana ')
          ? label.replace('Amount per dependent', 'Additional exemption per child')
          : label),
    }),
  };
}

/** Parameter carrying the encoded config on /report/results. */
export const SHARE_PARAM = 'c';

/** Parameter carrying a short share slug (Supabase-backed; legacy
 *  links carried a sequential numeric id, which still resolves). Long
 *  `c=` links remain a fallback and keep working. */
export const SHORT_PARAM = 'r';

/** Absolute short share URL for a minted slug (or legacy numeric id). The id
 *  goes in the ? part so the server can name the report in link previews; the
 *  page moves it after the # when it opens. Only for reports with no
 *  household. */
export function shortShareUrl(id: string | number): string {
  return `${window.location.origin}${BASE_PATH}/report/results?${SHORT_PARAM}=${id}`;
}

export function encodeReportConfig(config: unknown): string {
  // lz-string's "URI component" alphabet still emits '+', which
  // URLSearchParams decodes as a space and silently corrupts the payload.
  // '.' is unreserved and unused by the alphabet, so swap it in.
  return LZString.compressToEncodedURIComponent(
    JSON.stringify({ v: SHARE_VERSION, config }),
  ).replace(/\+/g, '.');
}

export function decodeReportConfig<T = unknown>(encoded: string): T | null {
  try {
    const json = LZString.decompressFromEncodedURIComponent(
      encoded.replace(/\./g, '+'),
    );
    if (!json) return null;
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || !('config' in parsed)) {
      return null;
    }
    // Reject links from a future/unknown codec version instead of
    // guessing at their shape.
    if ((parsed as { v?: unknown }).v !== SHARE_VERSION) {
      return null;
    }
    return (parsed as { config: T }).config ?? null;
  } catch {
    return null;
  }
}

/** Absolute share URL for a config, built from the current origin. The config
 *  can hold a household, so it goes after the #, which no server receives. */
export function shareUrl(config: unknown): string {
  const encoded = encodeReportConfig(config);
  return `${window.location.origin}${BASE_PATH}/report/results#${SHARE_PARAM}=${encoded}`;
}
