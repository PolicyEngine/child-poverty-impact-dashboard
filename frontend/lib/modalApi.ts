/**
 * Client for the Modal-hosted CPID backend (scripts/modal_cpid_endpoint.py).
 *
 * Spawn-and-poll, same wire protocol as refundable-credit-conversion:
 *
 *   POST /economy/start     -> { job_id }
 *   GET  /economy/status/X  -> { status: 'computing' | 'ok' | 'error', ... }
 *
 *   POST /household/start   -> { job_id }
 *   GET  /household/status  -> { status, result?: { data_points, baseline_data_points } }
 *
 * Set NEXT_PUBLIC_MODAL_CPID_URL on the Vercel project (and in
 * frontend/.env.local for dev) to the persistent URL Modal prints
 * after `modal deploy scripts/modal_cpid_endpoint.py`.
 */

import type { IncomeSweepResponse } from './household-types';

/** Flat reform dict the Modal /economy endpoint accepts. Values can be
 *  scalars (applied from the simulation year by default) or a
 *  ``{date: value}`` map for date-stamped overrides. Date keys must be
 *  ``YYYY-MM-DD`` — the wrapper's compile_reform rejects date-range
 *  strings like ``2026-01-01.2100-12-31``. */
export type ReformDict = Record<
  string,
  | number
  | boolean
  | string
  | Record<string, number | boolean | string>
>;

export interface EconomyDecileImpact {
  decile: number;
  average_gain: number;
  relative_gain?: number;
  percent_gaining: number;
  percent_losing: number;
  percent_unchanged: number;
  gain_more_than_5_pct: number;
  gain_less_than_5_pct: number;
  no_change_pct: number;
  lose_less_than_5_pct: number;
  lose_more_than_5_pct: number;
  total_benefit: number;
  share_of_total_benefit: number;
}

export interface DistrictImpact {
  /** 4-digit STATEFP+CD geoid, e.g. "0639"; at-large districts end "00". */
  geoid: string;
  district_number: number;
  /** Unweighted household records in the district (sample-size guard). */
  n_households: number;
  households: number;
  residents: number;
  average_household_gain: number;
  total_gain: number;
  percent_gaining: number;
  percent_losing: number;
  child_baseline_rate: number;
  child_reform_rate: number;
  children_lifted: number;
  child_population: number;
}

export interface EconomyImpactResult {
  state: string | null;
  year: number;
  /** Per-congressional-district impacts (119th-Congress boundaries).
   *  Optional: absent on results cached before 2026-08-20c. */
  districts?: DistrictImpact[];
  district_congress?: number;
  fiscal: {
    federal_tax_change: number;
    state_tax_change: number;
    benefit_change: number;
    total_budgetary_impact: number;
    ctc_change: number;
    eitc_change: number;
    snap_change: number;
    state_ctc_change: number;
    state_eitc_change: number;
    /** Basic-income (child allowance / baby bonus) outlay. Optional:
     *  older Modal deployments don't return it. */
    ubi_change?: number;
    /** Per-state extra credit rows (currently Idaho's grocery credit). */
    grocery_credit_change?: number;
    /** Isolated state income-tax change from the dependent-exemption portion
     *  of the reform. Optional: returned only when a dependent-exemption
     *  sub-reform is sent and the deployment supports it. */
    dependent_exemption_change?: number;
    /** JCT-style stacked provision scoring (raw dollars, budget-signed:
     *  negative = cost). Each row is the marginal budget effect of adding
     *  that provision group on top of the ones stacked above it; federal
     *  groups stack before state ones. base_* is the effect of the
     *  non-credit provisions (child allowance, SNAP, exemptions...) which
     *  stack first as a bundle. Optional: absent (or empty) on results
     *  computed before the 2026-09-05 build or when no credit-group
     *  parameters are in the reform. */
    stacked?: {
      order: string[];
      rows: Array<{ key: string; federal: number; state: number }>;
      base_federal: number;
      base_state: number;
    };
  };
  poverty: {
    overall_baseline_rate: number;
    overall_reform_rate: number;
    child_baseline_rate: number;
    child_reform_rate: number;
    young_child_baseline_rate: number;
    young_child_reform_rate: number;
    deep_child_baseline_rate: number;
    deep_child_reform_rate: number;
    children_lifted: number;
    young_children_lifted: number;
    /** Gross flows INTO poverty (absent on results cached before
     *  2026-09-11); net lifted = lifted - entering. */
    children_entering?: number;
    young_children_entering?: number;
    /** Largest household share of net children lifted. Can exceed one. */
    top_household_share?: number | null;
  };
  distributional: {
    deciles: EconomyDecileImpact[];
    average_gain_all: number;
    average_gain_bottom_50: number;
    average_gain_top_10: number;
    share_to_bottom_20_pct: number;
    share_to_bottom_50_pct: number;
    share_to_top_20_pct: number;
    share_to_top_10_pct: number;
    baseline_gini: number;
    reform_gini: number;
    gini_change: number;
    percent_gaining: number;
    percent_losing: number;
    percent_unchanged: number;
  };
}

export function modalCpidUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_MODAL_CPID_URL;
  if (!raw || raw.trim().length === 0) return null;
  return raw.replace(/\/+$/, '');
}

export function modalConfigured(): boolean {
  return modalCpidUrl() !== null;
}

interface StartResponse {
  job_id: string;
}

interface StatusResponse<T> {
  status: 'ok' | 'computing' | 'error';
  result?: T;
  message?: string;
  /** Backend compute stage while computing (e.g. "microsims built"). */
  stage?: string;
}

const POLL_INTERVAL_MS = 10000;
/** Status checks that may fail in a row before the page gives up: about five
 *  minutes for a statewide report, which can take hundreds of checks, and one
 *  minute for a household, which usually takes less than that. */
const MAX_FAILED_CHECKS = { economy: 30, household: 6 };

/** A reply from the backend with an error status. */
class ModalResponseError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function fetchJson<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    const text = await response.text();
    let detail: unknown;
    try {
      detail = JSON.parse(text);
    } catch {
      detail = text;
    }
    const message =
      typeof detail === 'object' && detail && 'detail' in detail
        ? (detail as { detail: unknown }).detail
        : detail;
    throw new ModalResponseError(
      response.status,
      `Modal endpoint ${response.status}: ${
        typeof message === 'string' ? message : JSON.stringify(message)
      }`,
    );
  }
  return (await response.json()) as T;
}

async function spawnAndPoll<T>(
  base: string,
  route: 'economy' | 'household',
  body: Record<string, unknown>,
  signal?: AbortSignal,
  onStage?: (stage: string) => void,
): Promise<T> {
  const { job_id } = await fetchJson<StartResponse>(
    `${base}/${route}/start`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    },
  );

  let failedChecks = 0;
  while (true) {
    if (signal?.aborted) throw new Error('Aborted');
    let status: StatusResponse<T>;
    try {
      status = await fetchJson<StatusResponse<T>>(
        `${base}/${route}/status/${encodeURIComponent(job_id)}`,
        { method: 'GET', signal },
      );
      failedChecks = 0;
    } catch (error) {
      // The backend's own refusals, such as an expired result, are final. A
      // dropped connection, a server error or a rate limit may pass.
      const final =
        error instanceof ModalResponseError &&
        error.status < 500 &&
        ![408, 429].includes(error.status);
      failedChecks += 1;
      if (signal?.aborted || final || failedChecks >= MAX_FAILED_CHECKS[route]) {
        throw error;
      }
      status = { status: 'computing' };
    }
    if (status.status === 'ok') {
      if (!status.result) {
        throw new Error(`Modal ${route} ok but no result attached.`);
      }
      return status.result;
    }
    if (status.status === 'error') {
      throw new Error(status.message ?? `Modal ${route} job failed.`);
    }
    if (status.stage && onStage) onStage(status.stage);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, POLL_INTERVAL_MS);
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(t);
          reject(new Error('Aborted'));
        },
        { once: true },
      );
    });
  }
}

export async function runEconomyOnModal(
  reform: ReformDict | null,
  year: number,
  state: string | null,
  signal?: AbortSignal,
  dependentExemptionReform: ReformDict | null = null,
  onStage?: (stage: string) => void,
): Promise<EconomyImpactResult> {
  const base = modalCpidUrl();
  if (!base) throw new Error('NEXT_PUBLIC_MODAL_CPID_URL is not set.');
  return spawnAndPoll<EconomyImpactResult>(
    base,
    'economy',
    {
      reform,
      year,
      state,
      region: 'us',
      dependent_exemption_reform: dependentExemptionReform,
    },
    signal,
    onStage,
  );
}

export interface HouseholdSweepPayload {
  reform: ReformDict | null;
  /** Dependent-exemption-only sub-reform, so the backend can isolate the
   *  dependent-exemption portion of the state income-tax change. */
  dependent_exemption_reform?: ReformDict | null;
  year: number;
  state: string;
  married: boolean;
  head_age: number;
  spouse_age: number | null;
  dependent_ages: number[];
  income_range?: number[];
  spouse_employment_income?: number;
  self_employment_income?: number;
  social_security?: number;
  unemployment_compensation?: number;
  taxable_pension_income?: number;
  long_term_capital_gains?: number;
  qualified_dividend_income?: number;
  taxable_interest_income?: number;
}

/** Mint a short share slug for a report config. Throws when the share
 *  store is unavailable — callers fall back to the long encoded link. */
export async function createShareLink(config: unknown): Promise<string> {
  const base = modalCpidUrl();
  if (!base) throw new Error('NEXT_PUBLIC_MODAL_CPID_URL is not set.');
  const resp = await fetch(`${base}/share`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config }),
  });
  if (!resp.ok) throw new Error(`share mint failed: ${resp.status}`);
  const data = (await resp.json()) as { id: number | string };
  return String(data.id);
}

/** Resolve a short share id back to its report config. */
export async function fetchShareLink<T = unknown>(id: string): Promise<T | null> {
  const base = modalCpidUrl();
  // Ids are short and plain. Never send the service anything else an address holds.
  if (!base || !/^\w{1,20}$/.test(id)) return null;
  try {
    const resp = await fetch(`${base}/share/${encodeURIComponent(id)}`);
    if (!resp.ok) return null;
    const data = (await resp.json()) as { config: T };
    return data.config ?? null;
  } catch {
    return null;
  }
}

export async function runHouseholdSweepOnModal(
  payload: HouseholdSweepPayload,
  signal?: AbortSignal,
): Promise<IncomeSweepResponse> {
  const base = modalCpidUrl();
  if (!base) throw new Error('NEXT_PUBLIC_MODAL_CPID_URL is not set.');
  return spawnAndPoll<IncomeSweepResponse>(
    base,
    'household',
    { ...payload },
    signal,
  );
}
