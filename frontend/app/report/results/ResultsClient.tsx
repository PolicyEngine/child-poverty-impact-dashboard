'use client';

import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { calculateImpact, calculateBaseline, runIncomeSweep } from '@/lib/household-api';
import { runAnalysisFromOptions } from '@/lib/api';
import { basicIncomeLabel, stateCtcRowLabel } from '@/lib/reforms';
import type {
  HouseholdInput,
  HouseholdImpact,
  HouseholdResults,
  IncomeSweepResponse,
} from '@/lib/household-types';
import type { AnalysisResponse } from '@/lib/types';
import { SHARE_PARAM, SHORT_PARAM, decodeReportConfig, encodeReportConfig, shareUrl, shortShareUrl } from '@/lib/share-link';
import {
  moveReportOutOfQuery,
  reloadOnReportLink,
  reportParams,
  setReportParam,
} from '@/lib/report-address';
import { keepTabTitle, reportName } from '@/lib/report-title';
import { createShareLink, fetchShareLink } from '@/lib/modalApi';
import { reportEventParams, trackEvent } from '@/lib/analytics';
import { US_STATES } from '@/lib/household-types';
import DistrictImpacts from '@/components/DistrictImpacts';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  Cell,
} from 'recharts';
import {
  RateNote,
  StatewideOverview,
  StatewidePoverty,
  StatewideFiscal,
  StatewideDistributional,
} from '@/components/StatewideTabs';

// PolicyEngine color scheme (from keep-your-pay-act)
// Selectable employment-income ranges for the household net-income chart.
// Every range sweeps the same number of points, so switching ranges costs
// the backend the same either way (and each unique range caches in Modal).
// The other states' reports take minutes.
const CALIFORNIA_WAIT = 'Large California reports can take over an hour.';

const SWEEP_RANGES = [100_000, 200_000, 500_000, 1_000_000] as const;
const SWEEP_MAX_DEFAULT = 200_000;
const SWEEP_POINTS = 400; // step = max / points → 401 samples per sweep

const formatSweepMax = (v: number): string =>
  v >= 1_000_000 ? `$${v / 1_000_000}M` : `$${v / 1000}k`;

const extractMessage = (err: unknown): string => {
  const e = err as { response?: { data?: { detail?: string } }; message?: string };
  return e?.response?.data?.detail || e?.message || 'Unknown error';
};

const COLORS = {
  primary: '#319795',       // primary-500 (teal)
  primaryDark: '#285E61',   // primary-700
  primaryLight: '#31979599', // primary-500 @ 60%
  positive: '#319795',      // primary-500
  negative: '#4B5563',      // gray-600
  gainMore5: '#285E61',     // primary-700
  gainLess5: '#31979599',   // primary-500 @ 60%
  noChange: '#E2E8F0',      // gray-200
  loseLess5: '#9CA3AF',     // gray-400
  loseMore5: '#4B5563',     // gray-600
  baseline: '#6B7280',      // gray-500
  reform: '#319795',        // primary-500
};

// Formatting helper functions (PolicyEngine style)
const formatCurrency = (value: number): string => {
  return `$${Math.abs(value).toLocaleString()}`;
};

const formatCurrencyWithSign = (value: number): string => {
  const sign = value >= 0 ? '+' : '-';
  return `${sign}$${Math.abs(value).toLocaleString()}`;
};

const formatBillions = (value: number): string => {
  const absValue = Math.abs(value);
  if (absValue >= 1000) {
    return `$${(value / 1000).toFixed(2)}T`;
  } else if (absValue >= 1) {
    return `$${value.toFixed(2)}B`;
  } else if (absValue >= 0.001) {
    return `$${(value * 1000).toFixed(0)}M`;
  }
  return `$${value.toFixed(2)}B`;
};

const formatPercent = (value: number): string => {
  return `${value.toFixed(1)}%`;
};

const formatPercentWithSign = (value: number): string => {
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}%`;
};

// Tab types — household is conditional (only when the wizard's
// household step was filled in); compare is shown when 2+ states were
// selected; the rest are statewide and always run.
type TabKey =
  | 'household'
  | 'compare'
  | 'overview'
  | 'poverty'
  | 'fiscal'
  | 'distributional'
  | 'districts';

interface ReportConfig {
  /** Multi-state wizards persist a list; legacy reports (and any old
   *  sessionStorage values still around) used a singular field. We accept
   *  both and canonicalise to states[]. */
  states?: string[];
  state?: string | null;
  populationType: 'household' | 'statewide';
  household: HouseholdInput | null;
  selectedReforms: string[];
  /** Human-readable labels for the selected reforms (with their configured
   *  parameter values), built by the wizard so the results header can show
   *  the actual reform instead of just a count. */
  reformLabels?: string[];
  year: number;
  parameterValues?: Record<string, Record<string, number>>;
}

/** One-line description of the household example (e.g. "Single, Age 23,
 *  Child 1 Age 5, Child 2 Age 8, Employment income $40,000"). The first
 *  word of each comma-separated segment is capitalized. */
/** Copies the deep link for the current report to the clipboard. The URL
 *  already carries the encoded config; this is the explicit affordance. */
function ShareButton({ config }: { config: ReportConfig | null }) {
  const [copied, setCopied] = useState(false);
  if (!config) return null;
  return (
    <button
      className="btn btn-ghost"
      onClick={async () => {
        // The results page mints eagerly on load, so the URL is usually
        // already #r=<id> — copy it instantly. Otherwise mint here, with
        // the long encoded link as the fallback. A report with a household
        // is never stored: its link carries the household itself.
        let url: string;
        const settled = reportParams().get(SHORT_PARAM);
        if (config.household) {
          url = shareUrl(config);
        } else if (settled) {
          url = shortShareUrl(settled);
        } else {
          try {
            const id = await createShareLink(config);
            url = shortShareUrl(id);
            setReportParam(SHORT_PARAM, id);
          } catch {
            url = shareUrl(config);
          }
        }
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          // Clipboard can be unavailable (permissions, http); the URL bar
          // still carries the same link.
        }
      }}
    >
      <svg className="w-4 h-4 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
      </svg>
      {copied ? 'Link copied!' : 'Share'}
    </button>
  );
}

function householdSummary(h: HouseholdInput): string {
  const parts: string[] = [];
  const filing = h.filing_status?.startsWith('married') ? 'married' : 'single';
  const ages = (h.adults ?? []).map((a) => a.age);
  parts.push(filing);
  if (ages.length) parts.push(`age ${ages.join(' & ')}`);
  (h.children ?? []).forEach((c, i) => parts.push(`child ${i + 1} Age ${c.age}`));
  parts.push(`employment income $${(h.income?.employment_income ?? 0).toLocaleString()}`);
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(', ');
}

function normaliseStates(c: ReportConfig): string[] {
  if (c.states && c.states.length > 0) return c.states;
  if (c.state) return [c.state];
  return [];
}

interface TabConfig {
  key: TabKey;
  label: string;
  icon: React.ReactNode;
}

const HOUSEHOLD_TAB: TabConfig = {
  key: 'household',
  label: 'Household',
  icon: (
    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
  ),
};

const COMPARE_TAB: TabConfig = {
  key: 'compare',
  label: 'Compare',
  icon: (
    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
    </svg>
  ),
};

const TABS: TabConfig[] = [
  {
    key: 'overview',
    label: 'Overview',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
      </svg>
    ),
  },
  {
    key: 'poverty',
    label: 'Poverty Impact',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
  },
  {
    key: 'fiscal',
    label: 'Budgetary',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
  },
  {
    key: 'distributional',
    label: 'Distributional',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 8v8m-4-5v5m-4-2v2m-2 4h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
    ),
  },
  {
    key: 'districts',
    label: 'Districts',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
      </svg>
    ),
  },
];

export default function ReportResultsPage() {
  const router = useRouter();

  // Config lives in sessionStorage and is only readable in the browser.
  // Load it in a layout effect so the tab shell paints on the very next
  // commit, with no hydration mismatch against the SSR'd HTML.
  const [config, setConfig] = useState<ReportConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configReady, setConfigReady] = useState(false);

  const states = config ? normaliseStates(config) : [];
  const isCompareMode = states.length >= 2;
  const primaryState: string | null = states.length >= 1 ? states[0] : null;

  const showHouseholdTab =
    !!config &&
    !isCompareMode &&
    config.populationType === 'household' &&
    !!config.household;

  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  // Re-center on tab switches — a scroll position deep in one tab's content
  // is meaningless in the next tab's layout.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [activeTab]);

  // Per-leg results, loading, and errors. Each tab owns its own state so a
  // slow or failed leg doesn't block the rest of the page.
  const [householdResults, setHouseholdResults] = useState<HouseholdImpact | null>(null);
  const [baselineResults, setBaselineResults] = useState<HouseholdResults | null>(null);
  const [householdError, setHouseholdError] = useState<string | null>(null);

  const [incomeSweep, setIncomeSweep] = useState<IncomeSweepResponse | null>(null);
  const [sweepLoading, setSweepLoading] = useState(false);
  const [sweepError, setSweepError] = useState<string | null>(null);
  // Employment-income range of the net-income chart, selectable via the
  // pills above it. The step scales with the max so every range sweeps the
  // same 401 points (constant backend cost per selection).
  const [sweepMax, setSweepMax] = useState(SWEEP_MAX_DEFAULT);

  // Single-state mode: this holds the only state's microsimulation result.
  // Multi-state mode: it holds the *primary* state's result so the existing
  // Overview/Poverty/Fiscal/Distributional tabs keep working (they show
  // the first selected state's deep dive). The Compare tab consumes
  // comparisonResults to render the cross-state view.
  const [statewideResults, setStatewideResults] = useState<AnalysisResponse | null>(null);
  const [statewideError, setStatewideError] = useState<string | null>(null);

  const [comparisonResults, setComparisonResults] = useState<Record<string, AnalysisResponse>>({});
  const [comparisonErrors, setComparisonErrors] = useState<Record<string, string>>({});

  // Live backend stage for the primary state's statewide run, shown in the
  // loading skeletons so the wait reads as progress.
  const [computeStage, setComputeStage] = useState<string | null>(null);
  // Bumping the nonce re-fires the compute effect after a failed leg.
  const [retryNonce, setRetryNonce] = useState(0);

  // Read config on the client: the URL deep link (#c=…) wins so shared
  // links work in a fresh browser; sessionStorage is the same-tab fallback
  // for older flows. Whichever source supplies it, the URL ends up carrying
  // the encoded config so the address bar is always shareable.
  useEffect(() => {
    const adopt = (parsed: ReportConfig): boolean => {
      const parsedStates = normaliseStates(parsed);
      if (parsedStates.length === 0) return false;
      setConfig(parsed);
      if (parsedStates.length >= 2) {
        setActiveTab('compare');
      } else if (parsed.populationType === 'household' && parsed.household) {
        setActiveTab('household');
      }
      return true;
    };

    // An answer can come after the visitor has left for another page, whose
    // address must not get this report.
    let left = false;
    const leave = () => {
      left = true;
    };

    moveReportOutOfQuery();
    const search = reportParams();

    // Eagerly mint a short id for the adopted config and settle the URL
    // on #r=<id> (deduped server-side, so repeat visits reuse the same
    // id). The long #c= form stays in place until the mint returns, and
    // permanently if the share store is unavailable. It also stays for a
    // report with a household, whose link carries the settings itself.
    const settleShortUrl = (cfg: ReportConfig) => {
      if (cfg.household) return;
      createShareLink(cfg)
        .then((id) => {
          if (!left) setReportParam(SHORT_PARAM, id);
        })
        .catch(() => {
          // Long link keeps working; nothing to do.
        });
    };

    // Short share id (#r=123): resolve via the backend's share store.
    const shortId = search.get(SHORT_PARAM);
    if (shortId) {
      fetchShareLink<ReportConfig>(shortId).then((fromStore) => {
        if (left) return;
        if (fromStore && adopt(fromStore)) {
          sessionStorage.setItem('reportConfig', JSON.stringify(fromStore));
          // An older short link can lead to a household. The address then
          // carries the settings itself.
          if (fromStore.household) {
            setReportParam(SHARE_PARAM, encodeReportConfig(fromStore));
          }
          // A short link opened: someone followed a shared link, or reloaded.
          trackEvent('report_link_opened', reportEventParams(fromStore));
        } else {
          setConfigError(
            'This share link could not be read. Please ask for a fresh link.',
          );
        }
        setConfigReady(true);
      });
      return leave;
    }

    const encoded = search.get(SHARE_PARAM);
    if (encoded) {
      const fromUrl = decodeReportConfig<ReportConfig>(encoded);
      if (fromUrl && adopt(fromUrl)) {
        // Same-tab navigation elsewhere (e.g. "New Report") keeps working
        // off sessionStorage, so mirror the shared config into it.
        sessionStorage.setItem('reportConfig', JSON.stringify(fromUrl));
        settleShortUrl(fromUrl);
        setConfigReady(true);
        return leave;
      }
      // A present-but-unreadable link is an ERROR, not a cue to show
      // whatever report this browser happened to view last: falling
      // through to sessionStorage displayed unrelated results.
      setConfigError(
        'This share link could not be read. Please ask for a fresh link.',
      );
      setConfigReady(true);
      return;
    }

    const stored = sessionStorage.getItem('reportConfig');
    if (!stored) {
      setConfigError(
        encoded
          ? 'This share link could not be read. Please ask for a fresh link.'
          : 'No report configuration found. Please start a new report.',
      );
      setConfigReady(true);
      return;
    }
    try {
      const parsed: ReportConfig = JSON.parse(stored);
      if (adopt(parsed)) {
        // Direct navigation without #c=: put the encoded config in the URL
        // immediately so copying the address bar always shares this exact
        // report, then settle on the short #r= form once minted.
        setReportParam(SHARE_PARAM, encodeReportConfig(parsed));
        settleShortUrl(parsed);
      } else {
        setConfigError('Invalid report configuration. Please start a new report.');
      }
    } catch {
      setConfigError('Could not read report configuration. Please start a new report.');
    } finally {
      setConfigReady(true);
    }
    return leave;
  }, []);

  useEffect(reloadOnReportLink, []);

  // The server can't see what follows the #, so name the tab here.
  useLayoutEffect(() => {
    const name = config && reportName(config);
    if (!name) return;
    return keepTabTitle(`${name.where}: ${name.reforms} | Child Poverty Impact Dashboard`);
  }, [config]);

  // Kick off the async legs once we have config. Each leg writes to its own
  // state so the tab shell stays interactive while they fly.
  useEffect(() => {
    if (!config) return;

    // Fire one Modal job per state in parallel. Single-state reports
    // effectively run a one-element loop, which keeps the code path the
    // same for both modes. The primary state's result also populates
    // statewideResults so the existing single-state tabs keep working.
    states.forEach((stateCode, index) => {
      runAnalysisFromOptions(
        stateCode,
        config.year,
        config.selectedReforms,
        config.parameterValues,
        index === 0 ? setComputeStage : undefined,
      )
        .then((results) => {
          setComparisonResults((m) => ({ ...m, [stateCode]: results }));
          if (index === 0) setStatewideResults(results);
        })
        .catch((err: unknown) => {
          console.error(`Analysis failed for ${stateCode}:`, err);
          const message = extractMessage(err);
          setComparisonErrors((m) => ({ ...m, [stateCode]: message }));
          if (index === 0) setStatewideError(message);
        });
    });

    // Household analysis only runs in single-state mode — a household has
    // one state of residence, so multi-state comparison skips it.
    if (
      !isCompareMode &&
      config.populationType === 'household' &&
      config.household
    ) {
      Promise.all([
        calculateBaseline(config.household),
        calculateImpact(
          config.household,
          config.selectedReforms,
          config.parameterValues,
        ),
      ])
        .then(([baseline, impact]) => {
          setBaselineResults(baseline);
          setHouseholdResults(impact);
        })
        .catch((err: unknown) => {
          console.error('Household analysis failed:', err);
          setHouseholdError(extractMessage(err));
        });

    }
    // retryNonce re-fires every leg after a failure; legs that already
    // succeeded are served from the Modal result cache in ~a second.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, retryNonce]);

  // The income sweep is its own effect so the range pills can switch it
  // without re-running the statewide/household legs. Ranges are cached per
  // config: the DEFAULT range computes (and renders) first, then the other
  // pills' ranges pre-fetch in the background so switching is instant —
  // each also lands in the Modal result cache, so even a page reload stays
  // warm. Refs (not state) hold the cache so background completions don't
  // re-render unless they're for the range currently on screen.
  const sweepCacheRef = useRef<Record<number, IncomeSweepResponse>>({});
  const sweepInflightRef = useRef<Set<number>>(new Set());
  const sweepMaxRef = useRef(sweepMax);
  useEffect(() => {
    sweepMaxRef.current = sweepMax;
  }, [sweepMax]);

  useEffect(() => {
    if (!config) return;
    if (isCompareMode) return;
    if (config.populationType !== 'household' || !config.household) return;
    sweepCacheRef.current = {};
    sweepInflightRef.current = new Set();

    const fetchRange = (max: number): Promise<void> => {
      if (sweepCacheRef.current[max] || sweepInflightRef.current.has(max)) {
        return Promise.resolve();
      }
      sweepInflightRef.current.add(max);
      return runIncomeSweep(
        config.household!,
        config.selectedReforms,
        0,
        max,
        max / SWEEP_POINTS,
        config.parameterValues,
      )
        .then((sweep) => {
          sweepCacheRef.current[max] = sweep;
          if (sweepMaxRef.current === max) {
            setIncomeSweep(sweep);
            setSweepLoading(false);
          }
        })
        .catch((err: unknown) => {
          console.warn(`Income sweep ($${max}) failed:`, err);
          if (sweepMaxRef.current === max) {
            setSweepError(extractMessage(err));
            setSweepLoading(false);
          }
        })
        .finally(() => {
          sweepInflightRef.current.delete(max);
        });
    };

    setSweepLoading(true);
    setSweepError(null);
    // Default range first (it renders), then warm the other pills.
    fetchRange(sweepMaxRef.current).then(() => {
      SWEEP_RANGES.filter((m) => m !== sweepMaxRef.current).forEach((m) => {
        void fetchRange(m);
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, retryNonce]);

  // Pill switch: serve from the per-config cache when warm; otherwise show
  // the spinner — the background pre-fetch (or the Modal result cache)
  // resolves it and the completion handler above renders it.
  useEffect(() => {
    const cached = sweepCacheRef.current[sweepMax];
    if (cached) {
      setIncomeSweep(cached);
      setSweepLoading(false);
      setSweepError(null);
    } else if (sweepInflightRef.current.has(sweepMax)) {
      setSweepLoading(true);
      setSweepError(null);
    }
  }, [sweepMax]);

  // configReady distinguishes "haven't hit useEffect yet" from "loaded and
  // confirmed missing". Before configReady, render the tab shell so SSR
  // and the first client commit produce the same HTML.
  if (configReady && configError) {
    return <ErrorState error={configError} />;
  }
  if (configReady && !config) {
    return <ErrorState error="No results available" />;
  }

  // Backend stage markers -> human-readable progress for the skeleton hint.
  const STAGE_LABELS: Array<[string, string]> = [
    ['reform loaded', 'Loading the state data and reform…'],
    ['microsims built', 'Simulations built. Computing taxes and benefits…'],
    ['fiscal done', 'Fiscal totals done. Computing poverty impacts…'],
    ['poverty done', 'Poverty totals done. Computing distributional impacts…'],
    ['distributional done', 'Finalizing…'],
    ['dependent-exemption', 'Isolating the dependent-exemption effect…'],
    ['stacked step', 'Scoring each credit in turn…'],
    ['sweep done', 'Finalizing…'],
  ];
  const stageLabel =
    STAGE_LABELS.find(([prefix]) => computeStage?.startsWith(prefix))?.[1] ??
    'Running the microsimulation on Modal. This can take a few minutes.';
  const stageHint =
    primaryState === 'CA' ? `${stageLabel} ${CALIFORNIA_WAIT}` : stageLabel;

  const retryLeg = () => {
    setStatewideError(null);
    setComparisonErrors({});
    setHouseholdError(null);
    setSweepError(null);
    setComputeStage(null);
    setRetryNonce((n) => n + 1);
  };

  return (
    <div className="min-h-screen bg-pe-gray-50/30">
      {/* Header */}
      <div className="bg-white border-b border-pe-gray-100">
        <div className="max-w-6xl mx-auto px-6 py-6">
          <div className="flex items-start justify-between">
            <div>
              <Link
                href="/report"
                className="text-pe-gray-500 text-sm mb-2 inline-flex items-center gap-1 transition-colors"
                style={{ ['--hover-color' as string]: COLORS.primary }}
                onMouseEnter={(e) => e.currentTarget.style.color = COLORS.primary}
                onMouseLeave={(e) => e.currentTarget.style.color = '#6B7280'}
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
                New Report
              </Link>
              <h1 className="text-2xl font-bold text-pe-gray-900 tracking-tight">
                Report Results
              </h1>
              <p className="text-pe-gray-500 mt-1">
                {!config
                  ? 'Loading report…'
                  : isCompareMode
                  ? `${states.length} states • Comparison • ${config.selectedReforms.length} reform(s)`
                  : `${primaryState ? US_STATES[primaryState] : 'Analysis'} • ${config.populationType === 'statewide' ? 'Statewide' : 'Household'}`}
              </p>
              {config && (
                <div className="mt-3 space-y-2">
                  {config.reformLabels && config.reformLabels.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-pe-gray-500">
                        Reform:
                      </span>
                      {config.reformLabels.map((label, i) => {
                        // "Name — p1, p2, …": bold name, params as separated
                        // segments that wrap cleanly (a long child-allowance
                        // config overflows a single rounded-full pill).
                        const sep = label.includes(': ')
                          ? ': '
                          : ' — '; // legacy share links
                        const [name, ...rest] = label.split(sep);
                        const params = rest.join(sep);
                        return (
                          <span
                            key={i}
                            className="text-xs bg-pe-teal-50 text-pe-teal-700 border border-pe-teal-200 px-2.5 py-1.5 rounded-lg inline-flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 max-w-full"
                          >
                            <span className="font-semibold">{name}</span>
                            {params &&
                              params.split(', ').map((p, j, arr) => (
                                <span key={j} className="max-w-full">
                                  {p}
                                  {j < arr.length - 1 && (
                                    <span className="text-pe-teal-300 ml-1.5">
                                      ·
                                    </span>
                                  )}
                                </span>
                              ))}
                          </span>
                        );
                      })}
                    </div>
                  ) : config.selectedReforms.length === 0 ? (
                    <span className="text-xs text-pe-gray-500">
                      No reform selected (baseline only)
                    </span>
                  ) : null}
                  {config.populationType === 'household' && config.household && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-pe-gray-500">
                        Household:
                      </span>
                      <span className="text-xs bg-pe-teal-50 text-pe-teal-700 border border-pe-teal-200 px-2.5 py-1 rounded-full">
                        {householdSummary(config.household)}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
            <ShareButton config={config} />
            <button
              onClick={() => router.push('/report')}
              className="btn btn-ghost whitespace-nowrap"
            >
              <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Start over
            </button>
            </div>
          </div>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="bg-white border-b border-pe-gray-100 sticky top-16 z-40">
        <div className="max-w-6xl mx-auto px-6">
          <nav className="flex gap-1">
            {(isCompareMode
              ? [COMPARE_TAB, ...TABS]
              : showHouseholdTab
              ? [HOUSEHOLD_TAB, ...TABS]
              : TABS
            ).map((tab) => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                aria-label={tab.label}
                aria-current={activeTab === tab.key ? 'page' : undefined}
                className="flex items-center gap-2 px-4 py-4 border-b-2 font-medium transition-all"
                style={{
                  borderColor: activeTab === tab.key ? COLORS.primary : 'transparent',
                  color: activeTab === tab.key ? COLORS.primary : '#6B7280',
                }}
                onMouseEnter={(e) => {
                  if (activeTab !== tab.key) {
                    e.currentTarget.style.color = '#374151';
                    e.currentTarget.style.borderColor = '#D1D5DB';
                  }
                }}
                onMouseLeave={(e) => {
                  if (activeTab !== tab.key) {
                    e.currentTarget.style.color = '#6B7280';
                    e.currentTarget.style.borderColor = 'transparent';
                  }
                }}
              >
                {tab.icon}
                <span className="hidden sm:inline">{tab.label}</span>
              </button>
            ))}
          </nav>
        </div>
      </div>

      {/* Tab Content */}
      <div className="max-w-6xl mx-auto px-6 py-8">
        {activeTab === 'compare' && isCompareMode ? (
          <CompareTab
            states={states}
            results={comparisonResults}
            errors={comparisonErrors}
            year={config!.year}
            reformCount={config!.selectedReforms.length}
          />
        ) : activeTab === 'household' && showHouseholdTab ? (
          householdResults ? (
            <HouseholdOverviewTab
              config={config!}
              results={householdResults}
              baseline={baselineResults}
              incomeSweep={incomeSweep}
              sweepLoading={sweepLoading}
              sweepError={sweepError}
              sweepMax={sweepMax}
              onSweepMaxChange={setSweepMax}
              onRetry={retryLeg}
            />
          ) : householdError ? (
            <TabError message={householdError} onRetry={retryLeg} />
          ) : (
            <TabSkeleton
              title="Computing household impact"
              hint="Calling PolicyEngine for baseline and reform. Usually under a minute."
            />
          )
        ) : activeTab === 'overview' ? (
          statewideResults ? (
            <StatewideOverview
              results={statewideResults}
              state={primaryState}
              year={config!.year}
            />
          ) : statewideError ? (
            <TabError message={statewideError} onRetry={retryLeg} />
          ) : (
            <TabSkeleton
              title="Computing statewide impact"
              hint={stageHint}
            />
          )
        ) : activeTab === 'poverty' ? (
          statewideResults ? (
            <StatewidePoverty
              results={statewideResults}
              state={primaryState}
              year={config!.year}
            />
          ) : statewideError ? (
            <TabError message={statewideError} onRetry={retryLeg} />
          ) : (
            <TabSkeleton
              title="Computing poverty impact"
              hint={stageHint}
            />
          )
        ) : activeTab === 'fiscal' ? (
          statewideResults ? (
            <StatewideFiscal
              results={statewideResults}
              state={primaryState}
              year={config!.year}
              basicIncomeName={basicIncomeLabel(config!.selectedReforms)}
            />
          ) : statewideError ? (
            <TabError message={statewideError} onRetry={retryLeg} />
          ) : (
            <TabSkeleton
              title="Computing fiscal impact"
              hint={stageHint}
            />
          )
        ) : activeTab === 'distributional' ? (
          statewideResults ? (
            <StatewideDistributional
              results={statewideResults}
              state={primaryState}
              year={config!.year}
            />
          ) : statewideError ? (
            <TabError message={statewideError} onRetry={retryLeg} />
          ) : (
            <TabSkeleton
              title="Computing distributional impact"
              hint={stageHint}
            />
          )
        ) : activeTab === 'districts' ? (
          statewideResults ? (
            statewideResults.districts &&
            statewideResults.districts.length > 0 &&
            primaryState ? (
              <DistrictImpacts
                state={primaryState}
                districts={statewideResults.districts}
                year={config!.year}
              />
            ) : (
              <div className="card text-sm text-pe-gray-600">
                District-level results are not available for this report
                (it may predate district support). Re-run the analysis to
                compute congressional-district impacts.
              </div>
            )
          ) : statewideError ? (
            <TabError message={statewideError} onRetry={retryLeg} />
          ) : (
            <TabSkeleton
              title="Computing district impacts"
              hint={stageHint}
            />
          )
        ) : null}
      </div>
    </div>
  );
}

// Inline skeleton shown inside a tab while its data is still computing.
// Keeps the tab shell and other tabs interactive instead of blocking the
// whole page on a single Modal call.
function TabSkeleton({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="space-y-6">
      <div className="card flex items-center gap-4">
        <div className="relative w-10 h-10 flex-shrink-0">
          <div
            className="absolute inset-0 rounded-full border-4"
            style={{ borderColor: `${COLORS.primary}30` }}
          />
          <div
            className="absolute inset-0 rounded-full border-4 border-t-transparent animate-spin"
            style={{ borderColor: COLORS.primary, borderTopColor: 'transparent' }}
          />
        </div>
        <div>
          <p className="font-semibold text-pe-gray-800">{title}</p>
          <p className="text-sm text-pe-gray-500">{hint}</p>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="card h-28 animate-pulse bg-pe-gray-50" />
        ))}
      </div>
      <div className="card h-80 animate-pulse bg-pe-gray-50" />
    </div>
  );
}

// Per-tab error — replaces the page-level error state so one failing leg
// (statewide or household) doesn't take down the rest of the report.
function TabError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="card border-red-200 bg-red-50">
      <div className="flex items-start gap-3">
        <div className="w-8 h-8 rounded-lg bg-red-100 flex items-center justify-center flex-shrink-0">
          <svg className="w-4 h-4 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-red-800 font-semibold text-sm">Analysis failed for this tab</h3>
          <p className="text-red-600 text-sm mt-0.5 break-words">{message}</p>
          {onRetry && (
            <button onClick={onRetry} className="btn btn-outline mt-3 text-sm">
              Retry analysis
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// Error State Component
function ErrorState({ error }: { error: string }) {
  const router = useRouter();

  return (
    <div className="min-h-screen bg-pe-gray-50/30 flex items-center justify-center">
      <div className="text-center max-w-md">
        <div className="w-16 h-16 rounded-full bg-red-100 flex items-center justify-center mx-auto mb-6">
          <svg className="w-8 h-8 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        </div>
        <h2 className="text-xl font-semibold text-pe-gray-800 mb-2">Something went wrong</h2>
        <p className="text-pe-gray-500 mb-6">{error}</p>
        <button
          onClick={() => router.push('/report')}
          className="px-6 py-3 rounded-lg font-medium text-white transition-all hover:opacity-90"
          style={{ backgroundColor: COLORS.primary }}
        >
          Start New Report
        </button>
      </div>
    </div>
  );
}

// ============================================================================
// HOUSEHOLD ANALYSIS COMPONENTS
// ============================================================================

// Benefit provisions surfaced as change cards on the household overview. The
// isolated dependent-exemption change is rendered separately after this list,
// since it is derived from a dedicated sub-reform rather than a per-field delta.
const PROVISION_FIELDS: {
  key: 'federal_ctc' | 'federal_eitc' | 'state_ctc' | 'state_eitc' | 'snap_benefits';
  label: string;
}[] = [
  { key: 'federal_ctc', label: 'Federal CTC' },
  { key: 'federal_eitc', label: 'Federal EITC' },
  { key: 'state_ctc', label: 'State CTC + Child Allowance' },
  { key: 'state_eitc', label: 'State EITC' },
  { key: 'snap_benefits', label: 'SNAP' },
];

function NetIncomeBanner({ change }: { change: number }) {
  const beneficial = change > 0;
  const harmful = change < 0;
  const sign = change > 0 ? '+' : change < 0 ? '-' : '';
  const formatted = `${sign}$${Math.abs(Math.round(change)).toLocaleString()}`;
  return (
    <div
      className={`rounded-xl border-2 p-6 ${
        beneficial
          ? 'bg-gradient-to-br from-pe-teal-50 to-white border-pe-teal-300'
          : harmful
          ? 'bg-gradient-to-br from-red-50 to-white border-red-300'
          : 'bg-gray-50 border-gray-200'
      }`}
    >
      <p className="text-sm font-medium text-pe-gray-600 mb-1">
        Net income change
      </p>
      <p
        className={`text-4xl font-bold ${
          beneficial
            ? 'text-pe-teal-700'
            : harmful
            ? 'text-red-700'
            : 'text-pe-gray-500'
        }`}
      >
        {formatted}
        <span className="text-base font-medium text-pe-gray-500 ml-2">
          /year
        </span>
      </p>
    </div>
  );
}

interface WaterfallRow {
  name: string;
  /** Bottom of the visible bar (the lower of the step's start/end). */
  base: number;
  /** Visible bar height (absolute change). */
  size: number;
  change: number;
  isTotal: boolean;
}

function WaterfallTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload: WaterfallRow }[];
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  const sign = row.change > 0 ? '+' : row.change < 0 ? '-' : '';
  return (
    <div className="bg-white border border-pe-gray-200 rounded-md shadow-lg px-3 py-2 text-xs">
      <p className="font-semibold text-pe-gray-800">{row.name}</p>
      <p className="text-pe-gray-600">
        {sign}${Math.abs(Math.round(row.change)).toLocaleString()}/year
      </p>
    </div>
  );
}

function WaterfallChart({ data }: { data: WaterfallRow[] }) {
  return (
    <ResponsiveContainer width="100%" height={380}>
      <BarChart
        data={data}
        margin={{ top: 8, right: 16, left: 8, bottom: 24 }}
      >
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
        <XAxis
          dataKey="name"
          interval={0}
          angle={-18}
          textAnchor="end"
          height={72}
          tick={{ fontSize: 11, fill: '#4B5563' }}
          stroke="#9CA3AF"
        />
        <YAxis
          tickFormatter={(v: number) => formatCurrencyWithSign(v)}
          tick={{ fontSize: 12, fill: '#4B5563' }}
          stroke="#9CA3AF"
          width={80}
        />
        <Tooltip content={<WaterfallTooltip />} cursor={{ fill: '#F3F4F6' }} />
        <ReferenceLine y={0} stroke="#9CA3AF" />
        {/* Invisible stack lifts each bar to its running-total position. */}
        <Bar dataKey="base" stackId="wf" fill="transparent" isAnimationActive={false} />
        <Bar dataKey="size" stackId="wf" radius={[2, 2, 0, 0]}>
          {data.map((row, i) => (
            <Cell
              key={i}
              fill={
                row.isTotal
                  ? COLORS.primaryDark
                  : row.change >= 0
                    ? COLORS.positive
                    : COLORS.negative
              }
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function ChangeCard({
  label,
  change,
  highlight = false,
}: {
  label: string;
  change: number;
  highlight?: boolean;
}) {
  const beneficial = change > 0;
  const harmful = change < 0;
  const sign = change > 0 ? '+' : change < 0 ? '-' : '';
  const formatted = `${sign}$${Math.abs(Math.round(change)).toLocaleString()}`;
  return (
    <div
      className={`rounded-lg border p-5 ${
        beneficial
          ? 'bg-green-50 border-green-200'
          : harmful
          ? 'bg-red-50 border-red-200'
          : 'bg-gray-50 border-gray-200'
      } ${highlight ? 'sm:col-span-2 lg:col-span-1 ring-1 ring-pe-teal-200' : ''}`}
    >
      <p className="text-sm text-pe-gray-600 mb-1">{label}</p>
      <p
        className={`text-2xl font-bold ${
          beneficial ? 'text-green-700' : harmful ? 'text-red-700' : 'text-pe-gray-500'
        }`}
      >
        {formatted}
        <span className="text-sm font-medium text-pe-gray-500 ml-1">/year</span>
      </p>
    </div>
  );
}

interface ChartPoint {
  income: number;
  net_income_change: number;
  federal_ctc_change: number;
  federal_eitc_change: number;
  state_ctc_change: number;
  state_eitc_change: number;
  snap_change: number;
  /** Isolated dependent-exemption portion of the state income-tax change
   *  (baseline state tax − dependent-only state tax). Positive when the
   *  exemption is raised, negative when shrunk/eliminated, keeping the sign
   *  convention of the benefit rows above. */
  dependent_exemption_change: number;
  grocery_credit_change: number;
}

/** Per-provision rows of the sweep tooltip, in display order. Keys index
 *  into ChartPoint; the same keys drive card/row visibility. */
const SWEEP_PROVISION_ROWS: {
  key: Exclude<keyof ChartPoint, 'income' | 'net_income_change'>;
  label: string;
}[] = [
  { key: 'federal_ctc_change', label: 'Federal CTC' },
  { key: 'federal_eitc_change', label: 'Federal EITC' },
  { key: 'state_ctc_change', label: 'State CTC + Child Allowance' },
  { key: 'state_eitc_change', label: 'State EITC' },
  { key: 'snap_change', label: 'SNAP' },
  { key: 'dependent_exemption_change', label: 'Dependent exemption' },
  { key: 'grocery_credit_change', label: 'Grocery credit' },
];

function NetIncomeChangeTooltip({
  active,
  payload,
  visibleKeys,
  stateCtcLabel,
}: {
  active?: boolean;
  payload?: Array<{ payload: ChartPoint }>;
  /** Provisions the reform actually touches somewhere on the sweep; rows
   *  outside this set are hidden so untouched programs don't show as $0. */
  visibleKeys?: Set<string>;
  /** Names the program whose payment the state CTC row includes. */
  stateCtcLabel: string;
}) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const fmt = (v: number) => {
    if (v === 0) return '$0';
    const sign = v > 0 ? '+' : '-';
    return `${sign}$${Math.abs(Math.round(v)).toLocaleString()}`;
  };
  const rows = SWEEP_PROVISION_ROWS.filter(
    (r) => !visibleKeys || visibleKeys.has(r.key),
  );
  return (
    <div className="bg-white border border-pe-gray-200 rounded-md shadow-lg px-3 py-2 text-xs min-w-[220px]">
      <p className="font-semibold text-pe-gray-800 mb-1">
        Employment income: ${Math.round(p.income).toLocaleString()}
      </p>
      <div className="space-y-0.5 text-pe-gray-600">
        {rows.map((r) => (
          <div key={r.key} className="flex justify-between gap-3">
            <span>{r.key === 'state_ctc_change' ? stateCtcLabel : r.label}</span>
            <span>{fmt(p[r.key])}</span>
          </div>
        ))}
      </div>
      <div className="border-t border-pe-gray-200 mt-1 pt-1 flex justify-between gap-3 font-semibold text-pe-gray-800">
        <span>Net income change</span>
        <span>{fmt(p.net_income_change)}</span>
      </div>
    </div>
  );
}

function HouseholdOverviewTab({
  config,
  results,
  baseline: _baseline,
  incomeSweep,
  sweepLoading,
  sweepError,
  sweepMax,
  onSweepMaxChange,
  onRetry,
}: {
  config: ReportConfig;
  results: HouseholdImpact;
  baseline: HouseholdResults | null;
  incomeSweep: IncomeSweepResponse | null;
  sweepLoading: boolean;
  sweepError: string | null;
  sweepMax: number;
  onSweepMaxChange: (max: number) => void;
  onRetry: () => void;
}) {
  const { baseline: baselineHH, reform, net_income_change } = results;
  const [breakdownView, setBreakdownView] = useState<'cards' | 'waterfall'>(
    'cards',
  );

  const stateCtcLabel = stateCtcRowLabel(config.selectedReforms);

  // Per-provision changes, shared by the cards grid and the waterfall.
  const provisionChanges = [
    ...PROVISION_FIELDS.map(({ key, label }) => {
      // State CTC also includes the child allowance or basic income.
      const reformVal =
        (reform[key] as number) +
        (key === 'state_ctc' ? reform.child_allowance ?? 0 : 0);
      const baseVal =
        (baselineHH[key] as number) +
        (key === 'state_ctc' ? baselineHH.child_allowance ?? 0 : 0);
      return {
        label: key === 'state_ctc' ? stateCtcLabel : label,
        change: reformVal - baseVal,
        sweepKey: key === 'snap_benefits' ? 'snap_change' : `${key}_change`,
      };
    }),
    {
      label: 'Dependent exemption',
      change: reform.dependent_exemption_change ?? 0,
      sweepKey: 'dependent_exemption_change',
    },
    // Per-state extra credit (currently Idaho's grocery credit) — only
    // rendered for states that return the field.
    ...(reform.grocery_credit !== undefined ||
    baselineHH.grocery_credit !== undefined
      ? [
          {
            label: 'Grocery credit',
            change:
              (reform.grocery_credit ?? 0) - (baselineHH.grocery_credit ?? 0),
            sweepKey: 'grocery_credit_change',
          },
        ]
      : []),
  ];

  // Waterfall: each nonzero provision steps the running total from 0 toward
  // the net-income change; a residual bar captures tax/benefit interactions
  // the provision fields don't isolate, so the steps always sum to the total.
  const waterfallData = (() => {
    const steps: { label: string; change: number }[] = provisionChanges
      .filter((p) => Math.abs(p.change) >= 1)
      .map(({ label, change }) => ({ label, change }));
    const stepSum = steps.reduce((acc, p) => acc + p.change, 0);
    const residual = net_income_change - stepSum;
    if (Math.abs(residual) >= 1) {
      steps.push({ label: 'Other taxes & interactions', change: residual });
    }
    let running = 0;
    const rows = steps.map((s) => {
      const start = running;
      running += s.change;
      return {
        name: s.label,
        base: Math.min(start, running),
        size: Math.abs(s.change),
        change: s.change,
        isTotal: false,
      };
    });
    rows.push({
      name: 'Net income',
      base: Math.min(0, net_income_change),
      size: Math.abs(net_income_change),
      change: net_income_change,
      isTotal: true,
    });
    return rows;
  })();

  const chartData: ChartPoint[] = (() => {
    if (!incomeSweep?.baseline_data_points) return [];
    const reformPoints = incomeSweep.data_points;
    const basePoints = incomeSweep.baseline_data_points;
    const length = Math.min(reformPoints.length, basePoints.length);
    const out: ChartPoint[] = [];
    for (let i = 0; i < length; i++) {
      const r = reformPoints[i];
      const b = basePoints[i];
      out.push({
        income: r.income,
        net_income_change: r.net_income - b.net_income,
        federal_ctc_change: r.federal_ctc - b.federal_ctc,
        federal_eitc_change: r.federal_eitc - b.federal_eitc,
        state_ctc_change:
          (r.state_ctc + (r.child_allowance ?? 0)) -
          (b.state_ctc + (b.child_allowance ?? 0)),
        state_eitc_change: r.state_eitc - b.state_eitc,
        snap_change: r.snap_benefits - b.snap_benefits,
        // Already an isolated baseline−reform delta from the backend; use the
        // reform point's value directly rather than differencing the series.
        dependent_exemption_change: r.dependent_exemption_change ?? 0,
        grocery_credit_change:
          (r.grocery_credit ?? 0) - (b.grocery_credit ?? 0),
      });
    }
    return out;
  })();

  // Only surface provisions the reform actually touches: a card (or tooltip
  // row) shows when its value moves at this household or anywhere on the
  // income sweep. Untouched programs drop out entirely, while cross-program
  // linkages stay visible (e.g. a state CTC shifting because a federal CTC
  // expansion changed its base). While the sweep is still computing, the
  // point values alone decide.
  const touchedSweepKeys = new Set(
    SWEEP_PROVISION_ROWS.map((r) => r.key).filter((key) =>
      chartData.some((pt) => Math.abs(pt[key]) >= 1),
    ) as string[],
  );
  const shownProvisions = provisionChanges.filter(
    (p) => Math.abs(p.change) >= 1 || touchedSweepKeys.has(p.sweepKey),
  );

  return (
    <div className="space-y-6">
      {/* Summary intro */}
      <div className="card bg-gradient-to-br from-pe-teal-50 to-white">
        <h2 className="text-lg font-semibold text-pe-gray-800">
          Household impact{' '}
          {config.state ? `in ${US_STATES[config.state]}` : ''}{' '}
          ({config.year})
        </h2>
        <p className="text-pe-gray-600 mt-1 text-sm">
          Change in each affected provision and total net income compared to
          current law.
        </p>
      </div>

      {/* Headline net-income change */}
      <NetIncomeBanner change={net_income_change} />

      {/* A selected reform that leaves THIS household unchanged reads as
          "the editor doesn't work" — eligibility rules (age limits,
          phase-outs) often just don't bind for the entered household. */}
      {(config.selectedReforms?.length ?? 0) > 0 &&
        Math.abs(net_income_change) < 1 &&
        provisionChanges.every((p) => Math.abs(p.change) < 1) && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            This household isn&apos;t affected by the selected reform.
            Eligibility rules can make an edit a no-op here. For example,
            raising a credit&apos;s age limit changes nothing for a household
            whose children were already within the limit, and phase-outs can
            exclude higher incomes. The statewide tabs still reflect the
            reform&apos;s full effect, and the chart below shows where in the
            income range this household would be affected.
          </div>
        )}

      {/* Per-provision breakdown: cards or waterfall */}
      <div className="card">
        <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
          <h3 className="text-lg font-semibold text-pe-gray-800">
            Impact breakdown
          </h3>
          <div className="flex gap-1">
            {(['cards', 'waterfall'] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => setBreakdownView(mode)}
                className="px-3 py-1.5 rounded-full text-sm font-medium transition-colors"
                style={{
                  backgroundColor:
                    breakdownView === mode ? COLORS.primary : '#F3F4F6',
                  color: breakdownView === mode ? 'white' : '#374151',
                }}
              >
                {mode === 'cards' ? 'Cards' : 'Waterfall'}
              </button>
            ))}
          </div>
        </div>
        {breakdownView === 'cards' ? (
          shownProvisions.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {shownProvisions.map(({ label, change }) => (
                <ChangeCard key={label} label={label} change={change} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-pe-gray-500">
              The selected reform doesn&apos;t change any of these programs
              for this household at any income level.
            </p>
          )
        ) : (
          <WaterfallChart data={waterfallData} />
        )}
      </div>

      {/* Net income change chart */}
      <div className="card">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h3 className="text-lg font-semibold text-pe-gray-800">
            Change in net income by employment income
          </h3>
          <div
            className="flex items-center gap-1.5"
            role="group"
            aria-label="Employment income range"
          >
            {SWEEP_RANGES.map((max) => (
              <button
                key={max}
                type="button"
                onClick={() => onSweepMaxChange(max)}
                aria-pressed={sweepMax === max}
                className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                  sweepMax === max
                    ? 'bg-pe-teal-500 border-pe-teal-500 text-white'
                    : 'bg-white border-pe-gray-200 text-pe-gray-600 hover:border-pe-teal-300'
                }`}
              >
                {formatSweepMax(max)}
              </button>
            ))}
          </div>
        </div>
        <p className="text-sm text-pe-gray-500 mb-4">
          Reform vs. current law across $0–{formatSweepMax(sweepMax)} of
          employment income. Hover for the per-provision breakdown.
        </p>
        {sweepLoading ? (
          <div className="flex items-center justify-center py-16 text-pe-gray-500 text-sm">
            Computing impact across the income range…
          </div>
        ) : sweepError ? (
          <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <p className="font-semibold mb-1">
              Chart unavailable for this reform
            </p>
            <p className="font-mono text-xs whitespace-pre-wrap">{sweepError}</p>
            <button className="btn btn-ghost mt-3" onClick={onRetry}>
              Retry
            </button>
          </div>
        ) : chartData.length === 0 ? (
          <div className="flex items-center justify-center py-16 text-pe-gray-500 text-sm">
            No chart data available.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={360}>
            <LineChart data={chartData} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis
                dataKey="income"
                type="number"
                domain={[0, sweepMax]}
                tickFormatter={(v: number) =>
                  v >= 1_000_000
                    ? `$${(v / 1_000_000).toFixed(v % 1_000_000 ? 2 : 0)}M`
                    : v >= 1000
                      ? `$${Math.round(v / 1000)}k`
                      : `$${v}`
                }
                stroke="#6B7280"
                ticks={Array.from({ length: 9 }, (_, i) => (i * sweepMax) / 8)}
              />
              <YAxis
                tickFormatter={(v: number) => formatCurrencyWithSign(v)}
                stroke="#6B7280"
                width={80}
              />
              <ReferenceLine y={0} stroke="#9CA3AF" />
              <Tooltip
                content={
                  <NetIncomeChangeTooltip
                    visibleKeys={touchedSweepKeys}
                    stateCtcLabel={stateCtcLabel}
                  />
                }
              />
              <Line
                type="monotone"
                dataKey="net_income_change"
                stroke={COLORS.primary}
                strokeWidth={2.5}
                dot={false}
                name="Net income change"
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

function HouseholdPovertyTab({
  config,
  results
}: {
  config: ReportConfig;
  results: HouseholdImpact;
}) {
  const { baseline, reform, poverty_status_change } = results;

  return (
    <div className="space-y-6">
      {/* Poverty Status Cards */}
      <div className="grid md:grid-cols-2 gap-6">
        <div className="card">
          <h3 className="text-lg font-semibold text-pe-gray-800 mb-4">Baseline Poverty Status</h3>
          <div className="space-y-4">
            <StatusRow label="In Poverty" value={baseline.in_poverty} />
            <StatusRow label="In Deep Poverty" value={baseline.in_deep_poverty} />
            <div className="flex items-center justify-between p-4 bg-pe-gray-50 rounded-lg">
              <span className="text-pe-gray-600">Poverty Gap</span>
              <span className="font-semibold text-pe-gray-800">
                ${baseline.poverty_gap.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        <div className="card">
          <h3 className="text-lg font-semibold text-pe-gray-800 mb-4">Reform Poverty Status</h3>
          <div className="space-y-4">
            <StatusRow label="In Poverty" value={reform.in_poverty} />
            <StatusRow label="In Deep Poverty" value={reform.in_deep_poverty} />
            <div className="flex items-center justify-between p-4 bg-pe-gray-50 rounded-lg">
              <span className="text-pe-gray-600">Poverty Gap</span>
              <span className="font-semibold text-pe-gray-800">
                ${reform.poverty_gap.toLocaleString()}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Status Change Banner */}
      {poverty_status_change !== 'unchanged' && (
        <div className={`card ${
          poverty_status_change === 'lifted'
            ? 'bg-green-50 border-green-200'
            : 'bg-red-50 border-red-200'
        }`}>
          <div className="flex items-center gap-4">
            <div className={`w-12 h-12 rounded-full flex items-center justify-center ${
              poverty_status_change === 'lifted' ? 'bg-green-100' : 'bg-red-100'
            }`}>
              {poverty_status_change === 'lifted' ? (
                <svg className="w-6 h-6 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 10l7-7m0 0l7 7m-7-7v18" />
                </svg>
              ) : (
                <svg className="w-6 h-6 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7m0 0l-7-7m7 7V3" />
                </svg>
              )}
            </div>
            <div>
              <h3 className={`font-semibold ${poverty_status_change === 'lifted' ? 'text-green-800' : 'text-red-800'}`}>
                {poverty_status_change === 'lifted' ? 'Household Lifted Out of Poverty' : 'Household Fell Into Poverty'}
              </h3>
              <p className={poverty_status_change === 'lifted' ? 'text-green-700' : 'text-red-700'}>
                {poverty_status_change === 'lifted'
                  ? 'The reform policies would lift this household above the poverty line.'
                  : 'The reform policies would push this household below the poverty line.'}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function HouseholdFiscalTab({
  config,
  results
}: {
  config: ReportConfig;
  results: HouseholdImpact;
}) {
  const { baseline, reform, ctc_change, eitc_change } = results;

  const benefitChanges = [
    { name: 'Federal CTC', baseline: baseline.federal_ctc, reform: reform.federal_ctc },
    {
      name: stateCtcRowLabel(config.selectedReforms),
      baseline: baseline.state_ctc + (baseline.child_allowance ?? 0),
      reform: reform.state_ctc + (reform.child_allowance ?? 0),
    },
    { name: 'Federal EITC', baseline: baseline.federal_eitc, reform: reform.federal_eitc },
    { name: 'State EITC', baseline: baseline.state_eitc, reform: reform.state_eitc },
    { name: 'SNAP Benefits', baseline: baseline.snap_benefits, reform: reform.snap_benefits },
  ];

  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      <div className="grid sm:grid-cols-3 gap-4">
        <MetricCard
          label="CTC Change"
          value={`${ctc_change >= 0 ? '+' : ''}$${Math.abs(ctc_change).toLocaleString()}`}
          subtext="Federal + State"
          color={ctc_change >= 0 ? 'green' : 'red'}
        />
        <MetricCard
          label="EITC Change"
          value={`${eitc_change >= 0 ? '+' : ''}$${Math.abs(eitc_change).toLocaleString()}`}
          subtext="Federal + State"
          color={eitc_change >= 0 ? 'green' : 'red'}
        />
        <MetricCard
          label="Total Benefits Change"
          value={`${(reform.total_benefits - baseline.total_benefits) >= 0 ? '+' : ''}$${Math.abs(reform.total_benefits - baseline.total_benefits).toLocaleString()}`}
          subtext="All programs"
          color={(reform.total_benefits - baseline.total_benefits) >= 0 ? 'green' : 'red'}
        />
      </div>

      {/* Benefits Breakdown */}
      <div className="card">
        <h3 className="text-lg font-semibold text-pe-gray-800 mb-4">Benefits Breakdown</h3>
        <div className="space-y-3">
          {benefitChanges.map((item) => {
            const change = item.reform - item.baseline;
            return (
              <div key={item.name} className="flex items-center justify-between py-3 border-b border-pe-gray-100 last:border-0">
                <span className="text-pe-gray-600">{item.name}</span>
                <div className="flex items-center gap-6">
                  <span className="text-pe-gray-500 text-sm w-24 text-right">
                    ${item.baseline.toLocaleString()}
                  </span>
                  <span className="text-pe-gray-400">&rarr;</span>
                  <span className="font-medium text-pe-gray-800 w-24 text-right">
                    ${item.reform.toLocaleString()}
                  </span>
                  <span className={`w-24 text-right font-semibold ${
                    change > 0 ? 'text-green-600' : change < 0 ? 'text-red-600' : 'text-pe-gray-400'
                  }`}>
                    {change > 0 ? '+' : ''}{change !== 0 ? `$${Math.abs(change).toLocaleString()}` : '-'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function HouseholdDistributionalTab({ config }: { config: ReportConfig }) {
  return (
    <div className="card bg-pe-gray-50">
      <div className="text-center py-12">
        <div className="w-16 h-16 rounded-full bg-pe-gray-100 flex items-center justify-center mx-auto mb-4">
          <svg className="w-8 h-8 text-pe-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
        <h3 className="text-lg font-semibold text-pe-gray-800 mb-2">
          Distributional Analysis
        </h3>
        <p className="text-pe-gray-500 max-w-md mx-auto">
          Distributional analysis shows how policy impacts vary across income groups.
          This analysis is available for statewide population simulations.
        </p>
        <Link href="/report" className="btn btn-primary mt-6">
          Run Statewide Analysis
        </Link>
      </div>
    </div>
  );
}


// ============================================================================
// SHARED HELPER COMPONENTS
// ============================================================================

function MetricCard({
  label,
  value,
  subtext,
  color = 'gray'
}: {
  label: string;
  value: string;
  subtext?: string;
  color?: 'green' | 'red' | 'blue' | 'amber' | 'purple' | 'gray' | 'teal';
}) {
  // PolicyEngine color-matched backgrounds and text
  const colorStyles: Record<string, { bg: string; text: string; border: string }> = {
    green: { bg: `${COLORS.positive}10`, text: COLORS.positive, border: COLORS.positive },
    teal: { bg: `${COLORS.primary}10`, text: COLORS.primary, border: COLORS.primary },
    red: { bg: `${COLORS.negative}10`, text: COLORS.negative, border: COLORS.negative },
    blue: { bg: '#EBF8FF', text: '#2B6CB0', border: '#3182CE' },
    amber: { bg: '#FFFBEB', text: '#B45309', border: '#D97706' },
    purple: { bg: '#F5F3FF', text: '#6D28D9', border: '#7C3AED' },
    gray: { bg: '#F9FAFB', text: '#4B5563', border: '#9CA3AF' },
  };

  const style = colorStyles[color] || colorStyles.gray;

  return (
    <div
      className="p-4 rounded-xl"
      style={{
        backgroundColor: style.bg,
        borderTop: `3px solid ${style.border}`,
      }}
    >
      <p className="text-sm text-pe-gray-500 mb-1">{label}</p>
      <p className="text-2xl font-bold" style={{ color: style.text }}>{value}</p>
      {subtext && <p className="text-xs text-pe-gray-400 mt-1">{subtext}</p>}
    </div>
  );
}

function ComparisonRow({
  label,
  baseline,
  reform,
  format = 'currency',
  invertColor = false
}: {
  label: string;
  baseline: number;
  reform: number;
  format?: 'currency' | 'percent' | 'number';
  invertColor?: boolean;
}) {
  const change = reform - baseline;
  const isPositive = invertColor ? change < 0 : change > 0;
  const isNegative = invertColor ? change > 0 : change < 0;

  const formatValue = (val: number) => {
    switch (format) {
      case 'currency':
        return `$${val.toLocaleString()}`;
      case 'percent':
        return `${val.toFixed(1)}%`;
      default:
        return val.toLocaleString();
    }
  };

  const formatChange = (val: number) => {
    const prefix = val >= 0 ? '+' : '';
    switch (format) {
      case 'currency':
        return `${prefix}$${Math.abs(val).toLocaleString()}`;
      case 'percent':
        return `${prefix}${val.toFixed(1)}pp`;
      default:
        return `${prefix}${val.toLocaleString()}`;
    }
  };

  return (
    <tr className="border-b border-pe-gray-50 hover:bg-pe-gray-25">
      <td className="py-3 px-4 text-pe-gray-600">{label}</td>
      <td className="py-3 px-4 text-right text-pe-gray-500">{formatValue(baseline)}</td>
      <td className="py-3 px-4 text-right font-medium text-pe-gray-800">{formatValue(reform)}</td>
      <td className={`py-3 px-4 text-right font-semibold ${
        isPositive ? 'text-green-600' : isNegative ? 'text-red-600' : 'text-pe-gray-400'
      }`}>
        {change !== 0 ? formatChange(change) : '-'}
      </td>
    </tr>
  );
}

// ============================================================================
// COMPARE TAB - Cross-state comparison rendered when 2+ states are selected
// ============================================================================

type CompareSortKey = 'poverty_pp' | 'poverty_pct' | 'cost' | 'effectiveness';

interface CompareRow {
  state: string;
  povertyChangePp: number;
  povertyPercentChange: number;
  baselineRate: number;
  reformRate: number;
  childrenLifted: number;
  costBillions: number;
  costPerChildLifted: number;
}

function CompareTab({
  states,
  results,
  errors,
  year,
  reformCount,
}: {
  states: string[];
  results: Record<string, AnalysisResponse>;
  errors: Record<string, string>;
  year: number;
  reformCount: number;
}) {
  const [sortBy, setSortBy] = useState<CompareSortKey>('poverty_pp');

  const rows: CompareRow[] = states
    .filter((s) => results[s])
    .map((s) => {
      const r = results[s];
      const pov = r.poverty_impact;
      const fisc = r.fiscal_cost;
      return {
        state: s,
        povertyChangePp: pov.child_poverty_change_pp,
        povertyPercentChange: pov.child_poverty_percent_change,
        baselineRate: pov.baseline_child_poverty_rate,
        reformRate: pov.reform_child_poverty_rate,
        childrenLifted: pov.children_lifted_out_of_poverty,
        costBillions: fisc.total_cost_billions,
        costPerChildLifted: fisc.cost_per_child_lifted_from_poverty,
      };
    });

  // Lower (more negative) poverty change is better; lower cost is "cheaper"
  // but the natural ranking the page user wants is by impact, so poverty
  // sorts ascending (most negative = biggest reduction first) and cost
  // descending (most expensive first). Effectiveness shows cost-per-child-
  // lifted ascending (cheapest reduction first).
  const sortedRows = [...rows].sort((a, b) => {
    switch (sortBy) {
      case 'poverty_pp':
        return a.povertyChangePp - b.povertyChangePp;
      case 'poverty_pct':
        return a.povertyPercentChange - b.povertyPercentChange;
      case 'cost':
        return b.costBillions - a.costBillions;
      case 'effectiveness':
        return (
          (a.costPerChildLifted || Number.POSITIVE_INFINITY) -
          (b.costPerChildLifted || Number.POSITIVE_INFINITY)
        );
    }
  });

  const pending = states.filter((s) => !results[s] && !errors[s]);
  const failed = states.filter((s) => errors[s]);
  const completedCount = rows.length;

  const sortLabels: Record<CompareSortKey, string> = {
    poverty_pp: 'Child poverty change (pp)',
    poverty_pct: 'Child poverty change (%)',
    cost: 'Total cost',
    effectiveness: 'Cost per child lifted',
  };

  // Bar chart domain: symmetric around zero so positive/negative bars are
  // visually comparable. Skip the chart entirely until at least one state
  // is back so we don't render with an empty axis.
  const chartData = sortedRows.map((r) => ({
    state: r.state,
    value: r.povertyChangePp,
  }));
  const maxAbs = Math.max(
    1e-6,
    ...chartData.map((d) => Math.abs(d.value)),
  );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold" style={{ color: COLORS.primary }}>
          State comparison
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          {reformCount} reform(s) • {year} • {states.length} states selected
          {pending.length > 0 ? ` • ${pending.length} still computing` : ''}
        </p>
      </div>

      {/* Status: still-loading + failed states */}
      {(pending.length > 0 || failed.length > 0) && (
        <div className="card bg-pe-gray-50/60 space-y-2">
          {pending.length > 0 && (
            <p className="text-sm text-pe-gray-600">
              Still computing: {pending.join(', ')}
              {pending.includes('CA') && `. ${CALIFORNIA_WAIT}`}
            </p>
          )}
          {failed.length > 0 && (
            <div className="text-sm text-red-700">
              <p className="font-medium">Failed:</p>
              <ul className="ml-5 list-disc">
                {failed.map((s) => (
                  <li key={s}>
                    <span className="font-mono">{s}</span>: {errors[s]}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {completedCount === 0 ? (
        <TabSkeleton
          title="Computing comparison"
          hint={`Running ${states.length} parallel microsimulations on Modal. Most take a few minutes.${states.includes('CA') ? ` ${CALIFORNIA_WAIT}` : ''}`}
        />
      ) : (
        <>
          {/* Headline chart: child poverty change (pp) per state */}
          <div className="card">
            <h3 className="text-lg font-semibold text-pe-gray-800">
              Child poverty change (percentage points) by state
            </h3>
            <p className="text-sm text-pe-gray-500 mb-4">
              Negative bars = poverty reduced; positive bars = poverty
              increased. Sorted by current ranking below.
            </p>
            <ResponsiveContainer width="100%" height={Math.max(200, chartData.length * 28 + 60)}>
              <BarChart
                data={chartData}
                layout="vertical"
                margin={{ top: 8, right: 24, left: 16, bottom: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis
                  type="number"
                  domain={[-maxAbs, maxAbs]}
                  tickFormatter={(v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`}
                  stroke="#6B7280"
                />
                <YAxis dataKey="state" type="category" stroke="#6B7280" width={48} />
                <ReferenceLine x={0} stroke="#9CA3AF" />
                <Tooltip
                  formatter={(v: number) => [
                    `${v >= 0 ? '+' : ''}${v.toFixed(3)} pp`,
                    'Child poverty change',
                  ]}
                  cursor={{ fill: 'rgba(49,151,149,0.06)' }}
                />
                <Bar dataKey="value">
                  {chartData.map((d, i) => (
                    <Cell
                      key={i}
                      fill={d.value < 0 ? COLORS.primary : COLORS.negative}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Comparison table */}
          <div className="card">
            <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
              <h3 className="text-lg font-semibold text-pe-gray-800">
                Per-state results
              </h3>
              <div className="flex items-center gap-2 text-sm">
                <label className="text-pe-gray-500">Sort:</label>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as CompareSortKey)}
                  className="border border-pe-gray-200 rounded px-2 py-1 text-sm text-pe-gray-700 bg-white"
                >
                  {(Object.entries(sortLabels) as [CompareSortKey, string][]).map(
                    ([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ),
                  )}
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="text-left text-pe-gray-500 border-b border-pe-gray-100">
                    <th className="py-2 pr-4 font-medium">State</th>
                    <th className="py-2 pr-4 font-medium text-right">Baseline child poverty</th>
                    <th className="py-2 pr-4 font-medium text-right">Reform child poverty</th>
                    <th className="py-2 pr-4 font-medium text-right">Change (pp)</th>
                    <th className="py-2 pr-4 font-medium text-right">Children lifted</th>
                    <th className="py-2 pr-4 font-medium text-right">Total cost</th>
                    <th className="py-2 pr-4 font-medium text-right">Cost / child lifted</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedRows.map((r) => (
                    <tr key={r.state} className="border-b border-pe-gray-50">
                      <td className="py-2 pr-4 font-semibold text-pe-gray-800">
                        {US_STATES[r.state] ?? r.state}
                      </td>
                      <td className="py-2 pr-4 text-right text-pe-gray-600">
                        {(r.baselineRate * 100).toFixed(1)}%
                      </td>
                      <td className="py-2 pr-4 text-right text-pe-gray-600">
                        {(r.reformRate * 100).toFixed(1)}%
                      </td>
                      <td
                        className="py-2 pr-4 text-right font-medium"
                        style={{
                          color:
                            r.povertyChangePp < 0
                              ? COLORS.primary
                              : r.povertyChangePp > 0
                              ? '#B91C1C'
                              : '#6B7280',
                        }}
                      >
                        {r.povertyChangePp >= 0 ? '+' : ''}
                        {r.povertyChangePp.toFixed(3)}
                      </td>
                      <td className="py-2 pr-4 text-right text-pe-gray-700">
                        {Math.round(r.childrenLifted).toLocaleString()}
                      </td>
                      <td className="py-2 pr-4 text-right text-pe-gray-700">
                        {formatBillions(r.costBillions)}
                      </td>
                      <td className="py-2 pr-4 text-right text-pe-gray-700">
                        {r.costPerChildLifted > 0 && Number.isFinite(r.costPerChildLifted)
                          ? `$${Math.round(r.costPerChildLifted).toLocaleString()}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <RateNote />
            <p className="text-xs text-pe-gray-400 mt-3">
              The Overview / Poverty / Budgetary / Distributional tabs show
              the deep dive for {sortedRows[0] ? US_STATES[sortedRows[0].state] : '—'} (first selected
              state).
            </p>
          </div>
        </>
      )}
    </div>
  );
}

function StatusRow({ label, value }: { label: string; value: boolean }) {
  return (
    <div className="flex items-center justify-between p-4 bg-pe-gray-50 rounded-lg">
      <span className="text-pe-gray-600">{label}</span>
      <span className={`px-3 py-1 rounded-full text-sm font-medium ${
        value ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'
      }`}>
        {value ? 'Yes' : 'No'}
      </span>
    </div>
  );
}
