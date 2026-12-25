'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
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
import type { AnalysisResponse } from '@/lib/types';
import { US_STATES } from '@/lib/household-types';

// PolicyEngine design tokens (aligned with working-parents-tax-relief-act)
const COLORS = {
  primary: '#319795',
  primaryDark: '#285E61',
  positive: '#319795',
  negative: '#6B7280',
  // Winners shaded by gain size; losers shaded grey (neutral)
  gainMore5: '#285E61',   // darker teal
  gainLess5: '#7EC2C0',   // lighter teal
  noChange: '#CBD5E1',    // light grey (dark enough to read on white)
  loseLess5: '#9CA3AF',   // medium grey
  loseMore5: '#4B5563',   // dark grey
  baseline: '#6B7280',
  reform: '#319795',
};

const CHART_MARGIN = { top: 20, right: 20, bottom: 30, left: 60 };
const TICK_STYLE = { fontFamily: 'var(--font-sans, Inter, sans-serif)', fontSize: 12, fill: '#6B7280' };

// Format helpers
const formatCurrency = (value: number): string =>
  `$${Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;

const formatCurrencyWithSign = (value: number): string => {
  const sign = value >= 0 ? '+' : '-';
  return `${sign}${formatCurrency(value)}`;
};

const formatBillions = (value: number): string => {
  const abs = Math.abs(value);
  const sign = value >= 0 ? '+' : '-';
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(2)}T`;
  if (abs >= 1) return `${sign}$${abs.toFixed(2)}B`;
  if (abs >= 0.001) return `${sign}$${(abs * 1000).toFixed(0)}M`;
  return `${sign}$${(abs * 1e9).toFixed(0)}`;
};

const formatPercent = (value: number): string => `${value.toFixed(1)}%`;
const formatPercentWithSign = (value: number): string =>
  `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;

// Nice tick calculator for symmetric/asymmetric domains
function calcNiceTicks(minVal: number, maxVal: number) {
  const maxAbs = Math.max(Math.abs(minVal), Math.abs(maxVal));
  if (maxAbs === 0) return { domain: [-1, 1] as [number, number], ticks: [-1, 0, 1] };
  const rough = maxAbs / 3;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const residual = rough / mag;
  const niceStep = residual <= 1 ? mag : residual <= 2 ? 2 * mag : residual <= 5 ? 5 * mag : 10 * mag;
  const niceMin = Math.floor(minVal / niceStep) * niceStep;
  const niceMax = Math.ceil(maxVal / niceStep) * niceStep;
  const ticks = Array.from(
    { length: Math.round((niceMax - niceMin) / niceStep) + 1 },
    (_, i) => niceMin + i * niceStep,
  );
  return { domain: [niceMin, niceMax] as [number, number], ticks };
}

// Shared custom tooltip
function CustomTooltip({ active, payload, label, formatter, labelFormatter }: {
  active?: boolean;
  payload?: { name: string; value: number; color?: string }[];
  label?: string;
  formatter?: (value: number, name: string) => string;
  labelFormatter?: (label: string) => string;
}) {
  if (!active || !payload?.length) return null;
  if (label !== undefined && labelFormatter) label = labelFormatter(label);
  return (
    <div style={{
      background: 'white',
      border: '1px solid #E2E8F0',
      borderRadius: 6,
      padding: '8px 12px',
      fontFamily: 'var(--font-sans, Inter, sans-serif)',
      fontSize: 12,
      boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
    }}>
      {label && <p style={{ margin: '0 0 4px', fontWeight: 600, color: '#1F2937' }}>{label}</p>}
      {payload.map((entry, i) => (
        <p key={i} style={{ margin: 0, color: entry.color || '#4B5563' }}>
          {entry.name}: {formatter ? formatter(entry.value, entry.name) : entry.value}
        </p>
      ))}
    </div>
  );
}

interface TabProps {
  results: AnalysisResponse;
  state: string | null;
  year: number;
}

function HouseholdShareNote({ impact, className }: {
  impact: TabProps['results']['poverty_impact'];
  className: string;
}) {
  const share = impact.top_household_share;
  if (share == null || share <= 0.5) return null;
  // The count beside the note reads 0, so there is no estimate to qualify.
  if (Math.round(impact.children_lifted_out_of_poverty) === 0) return null;

  return (
    <p className={`${className} text-xs text-gray-500 bg-gray-50 rounded-lg px-4 py-3 border border-gray-200`}>
      One sampled household accounts for more than half of this estimate.
    </p>
  );
}

// The December 2026 release's weights lower child poverty rates in most states
// and raise Georgia's (see the Methodology page). Remove this when a release
// fixes the weights. The Overview tab shows only a percentage of the baseline,
// which a low baseline makes larger.
export function RateNote({ percentOnly = false, className = 'mt-3' }: {
  percentOnly?: boolean;
  className?: string;
}) {
  return (
    <p className={`${className} text-sm text-gray-700 bg-gray-50 rounded-lg px-4 py-3 border border-gray-200`}>
      Our survey weights probably make {percentOnly ? 'child poverty' : 'these'} rates too
      low in many states and too high in Georgia.{' '}
      {!percentOnly && (
        <>
          For 2024, we estimate about 10% in New York and 12% in California; the Census
          Bureau’s 2023–25 averages are 16% and 18%.{' '}
        </>
      )}
      Where our rate is too low, the percentage cut in child poverty is probably too large.
      Our data also has too many children in homes without a married couple and too few in
      large families, so results are less certain for credits that depend on marriage or
      family size.{' '}
      <Link href="/about#validation-heading" className="underline">
        How we check our rates
      </Link>
    </p>
  );
}

// ============================================================================
// OVERVIEW TAB - Headline metrics + quick stats
// ============================================================================

export function StatewideOverview({ results, state, year }: TabProps) {
  const { poverty_impact, fiscal_cost, distributional_impact } = results;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold" style={{ color: COLORS.primary }}>Statewide impact</h2>
        <p className="text-sm text-gray-500 mt-1">
          {results.reform_name} • {state ? US_STATES[state] : 'State'} • {year}
        </p>
      </div>

      {/* Headline metric cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <HeadlineCard
          label="Child poverty change"
          value={formatPercentWithSign(poverty_impact.child_poverty_percent_change)}
          subtext="Relative to baseline"
          positive={poverty_impact.child_poverty_percent_change < 0}
        />
        <HeadlineCard
          label={
            poverty_impact.children_lifted_out_of_poverty >= 0
              ? 'Children lifted'
              : 'Children pushed into poverty'
          }
          value={Math.abs(
            Math.round(poverty_impact.children_lifted_out_of_poverty),
          ).toLocaleString()}
          subtext={
            poverty_impact.children_lifted_out_of_poverty >= 0
              ? 'Out of poverty, net'
              : 'Net increase'
          }
          positive={poverty_impact.children_lifted_out_of_poverty > 0}
        />
        <HouseholdShareNote impact={poverty_impact} className="sm:col-span-2" />
        <RateNote percentOnly className="sm:col-span-2" />
        <HeadlineCard
          label="Total cost"
          value={formatBillions(fiscal_cost.total_cost_billions).replace(/^\+/, '')}
          subtext="Annual, federal + state"
          positive={fiscal_cost.total_cost_billions <= 0}
        />
        <HeadlineCard
          label="Residents gaining"
          value={formatPercent(distributional_impact.percent_gaining)}
          subtext="Of all residents"
          positive={distributional_impact.percent_gaining > distributional_impact.percent_losing}
        />
      </div>

      <p className="text-xs text-gray-500 bg-gray-50 rounded-lg px-4 py-3 border border-gray-200">
        Estimates are static: they do not capture behavioral responses such as changes in labor supply, tax avoidance, or migration.
      </p>
    </div>
  );
}

// ============================================================================
// POVERTY TAB
// ============================================================================

export function StatewidePoverty({ results }: TabProps) {
  const { poverty_impact } = results;

  const metrics = [
    {
      label: 'Child poverty (ages 0–17)',
      baseline: poverty_impact.baseline_child_poverty_rate,
      reform: poverty_impact.reform_child_poverty_rate,
    },
    {
      label: 'Young child poverty (ages 0–3)',
      baseline: poverty_impact.baseline_young_child_poverty_rate,
      reform: poverty_impact.reform_young_child_poverty_rate,
    },
    {
      label: 'Deep child poverty (ages 0–17)',
      baseline: poverty_impact.baseline_deep_child_poverty_rate,
      reform: poverty_impact.reform_deep_child_poverty_rate,
    },
  ];

  const chartData = metrics.map((m) => {
    const pctChange = m.baseline !== 0 ? ((m.reform - m.baseline) / m.baseline) * 100 : 0;
    return { ...m, pctChange };
  });

  const pctValues = chartData.map((d) => d.pctChange);
  const { domain, ticks } = calcNiceTicks(Math.min(0, ...pctValues), Math.max(0, ...pctValues));

  return (
    <div className="space-y-6">
      {/* Hero: children lifted */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-lg p-6 border" style={{ backgroundColor: poverty_impact.children_lifted_out_of_poverty >= 0 ? `${COLORS.primary}08` : '#4B556308', borderColor: poverty_impact.children_lifted_out_of_poverty >= 0 ? COLORS.primary : '#4B5563' }}>
          <p className="text-sm text-gray-700 mb-2">
            {poverty_impact.children_lifted_out_of_poverty >= 0
              ? 'Children lifted out of poverty (net)'
              : 'Children pushed into poverty (net)'}
          </p>
          <p className="text-4xl font-bold" style={{ color: poverty_impact.children_lifted_out_of_poverty >= 0 ? COLORS.primary : '#4B5563' }}>
            {Math.abs(Math.round(poverty_impact.children_lifted_out_of_poverty)).toLocaleString()}
          </p>
          <p className="text-xs text-gray-500 mt-1">Ages 0–17</p>
          <HouseholdShareNote impact={poverty_impact} className="mt-3" />
        </div>
        <div className="rounded-lg p-6 border" style={{ backgroundColor: poverty_impact.young_children_lifted_out_of_poverty >= 0 ? `${COLORS.primaryDark}08` : '#4B556308', borderColor: poverty_impact.young_children_lifted_out_of_poverty >= 0 ? COLORS.primaryDark : '#4B5563' }}>
          <p className="text-sm text-gray-700 mb-2">
            {poverty_impact.young_children_lifted_out_of_poverty >= 0
              ? 'Young children lifted (net)'
              : 'Young children pushed into poverty (net)'}
          </p>
          <p className="text-4xl font-bold" style={{ color: poverty_impact.young_children_lifted_out_of_poverty >= 0 ? COLORS.primaryDark : '#4B5563' }}>
            {Math.abs(Math.round(poverty_impact.young_children_lifted_out_of_poverty)).toLocaleString()}
          </p>
          <p className="text-xs text-gray-500 mt-1">Ages 0–3</p>
        </div>
      </div>

      {/* Change in poverty rates */}
      <div>
        <h3 className="text-lg font-semibold text-gray-800 mb-3">Change in poverty rates</h3>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={chartData} margin={CHART_MARGIN}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
            <XAxis dataKey="label" tick={TICK_STYLE} stroke="#9CA3AF" />
            <YAxis
              domain={domain}
              ticks={ticks}
              tickFormatter={(v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}%`}
              tick={TICK_STYLE}
              stroke="#9CA3AF"
              width={70}
            />
            <Tooltip content={<CustomTooltip formatter={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`} />} />
            <ReferenceLine y={0} stroke="#9CA3AF" strokeWidth={1} />
            <Bar dataKey="pctChange" name="% change" radius={[2, 2, 0, 0]}>
              {chartData.map((m, i) => (
                <Cell key={i} fill={m.pctChange <= 0 ? COLORS.positive : COLORS.negative} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Details table */}
      <div>
        <h3 className="text-lg font-semibold text-gray-800 mb-4">Detailed statistics</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-300">
                <th className="text-left px-4 py-3 font-medium text-gray-900">Metric</th>
                <th className="text-right px-4 py-3 font-medium text-gray-900">Baseline</th>
                <th className="text-right px-4 py-3 font-medium text-gray-900">Reform</th>
                <th className="text-right px-4 py-3 font-medium text-gray-900">Change</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {metrics.map((m, i) => {
                const changePp = (m.reform - m.baseline) * 100;
                // Below display precision: a grey 0 reads better than "+0.00pp"
                // colored as if something moved.
                const noChange = Math.abs(changePp) < 0.005;
                return (
                  <tr key={i} className="hover:bg-gray-50">
                    <td className="px-4 py-3 text-gray-900">{m.label} rate</td>
                    <td className="px-4 py-3 text-gray-700 text-right">{(m.baseline * 100).toFixed(1)}%</td>
                    <td className="px-4 py-3 text-gray-700 text-right">{(m.reform * 100).toFixed(1)}%</td>
                    <td className="px-4 py-3 font-semibold text-right"
                      style={{ color: noChange ? '#9CA3AF' : changePp < 0 ? COLORS.positive : COLORS.negative }}>
                      {noChange ? '0' : `${changePp > 0 ? '+' : ''}${changePp.toFixed(2)}pp`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <RateNote />
      </div>
    </div>
  );
}

// ============================================================================
// FISCAL TAB - 3-card totals + program breakdown
// ============================================================================

export function StatewideFiscal({
  results,
  year,
  basicIncomeName,
}: TabProps & {
  /** The selected program behind ``ubi_cost_billions``; see basicIncomeLabel. */
  basicIncomeName: string;
}) {
  const { fiscal_cost } = results;

  // Net revenue impact = negative of cost (cost_billions is positive when it's
  // a cost). The child allowance (UBI) is a benefit, so it lands in neither
  // the federal nor the state *tax* change — fold it into State (per David:
  // the allowance is a state-level program) so Federal + State add up to
  // Total. Federal is then the remainder.
  //
  // Quantize each value to its display precision BEFORE deriving Federal,
  // so the three cards visibly reconcile — independent rounding can
  // otherwise show Federal + State a step away from Total.
  const quantize = (v: number): number => {
    const abs = Math.abs(v);
    if (abs >= 1) return Math.round(v * 100) / 100; // $X.XXB
    return Math.round(v * 1000) / 1000; // $XM
  };
  const totalImpact = quantize(-fiscal_cost.total_cost_billions);
  const stateImpact = quantize(
    -(fiscal_cost.state_cost_billions + (fiscal_cost.ubi_cost_billions ?? 0)),
  );
  const federalImpact = quantize(totalImpact - stateImpact);
  const hasChildAllowance =
    Math.abs(fiscal_cost.ubi_cost_billions ?? 0) > 0.001;

  // Stacked provision scoring (2026-09-05+ payloads): each provision row
  // is its actual marginal budget effect, scored JCT-style against the
  // provisions stacked above it (federal before state), split by
  // jurisdiction. Non-credit provisions (child allowance, SNAP, grocery,
  // dependent exemption) stack first as a bundle — their rows show direct
  // outlay deltas, and any small remainder of the bundle (tax knock-ons)
  // gets its own row so columns still sum exactly. Budget-signed billions
  // throughout (negative = cost), matching the cards.
  const stackedLabels: Record<string, string> = {
    federal_ctc: 'Federal Child Tax Credit',
    federal_eitc: 'Federal Earned Income Tax Credit',
    state_ctc: 'State Child Tax Credit',
    state_eitc: 'State Earned Income Tax Credit',
  };
  const stackedGroupRows = (fiscal_cost.stacked_rows ?? []).map((r) => ({
    name: stackedLabels[r.key] ?? r.key.replace(/_/g, ' '),
    federal: r.federal_billions,
    state: r.state_billions,
  }));
  // Move the child allowance from the benefits side (federal in the raw
  // base) to the State column, mirroring the budget cards.
  const ubiCost = fiscal_cost.ubi_cost_billions ?? 0;
  const stackedBaseFederal =
    (fiscal_cost.stacked_base_federal_billions ?? 0) + ubiCost;
  const stackedBaseState =
    (fiscal_cost.stacked_base_state_billions ?? 0) - ubiCost;
  const nonCreditRows = [
    { name: basicIncomeName, federal: 0, state: -ubiCost },
    { name: 'SNAP', federal: -fiscal_cost.snap_cost_billions, state: 0 },
    {
      name: 'Grocery credit',
      federal: 0,
      state: -(fiscal_cost.grocery_credit_cost_billions ?? 0),
    },
    {
      name: 'Dependent exemption',
      federal: 0,
      state: -fiscal_cost.dependent_exemption_cost_billions,
    },
  ].filter((r) => Math.abs(r.federal) > 0.001 || Math.abs(r.state) > 0.001);
  const nonCreditRemainder = {
    name: 'Other effects of the provisions above',
    federal:
      stackedBaseFederal - nonCreditRows.reduce((a, r) => a + r.federal, 0),
    state: stackedBaseState - nonCreditRows.reduce((a, r) => a + r.state, 0),
  };
  const stackedTable = [
    ...nonCreditRows,
    ...(Math.abs(nonCreditRemainder.federal) > 0.001
      || Math.abs(nonCreditRemainder.state) > 0.001
      ? [nonCreditRemainder]
      : []),
    ...stackedGroupRows,
  ].filter((r) => Math.abs(r.federal) > 0.001 || Math.abs(r.state) > 0.001);
  const hasStacked = stackedGroupRows.length > 0;

  // One row per program that actually moved. Federal vs. state EITC/CTC are
  // distinct Modal deltas — earlier this table labelled the FEDERAL eitc
  // change as "State EITC", so a state-EITC reform (federal delta ≈ 0) showed
  // nothing. Each row now reads its own field.
  const programBreakdown = [
    { name: 'Federal CTC', value: fiscal_cost.ctc_cost_billions },
    { name: 'Federal EITC', value: fiscal_cost.eitc_cost_billions },
    { name: 'State CTC', value: fiscal_cost.state_ctc_cost_billions },
    { name: 'State EITC', value: fiscal_cost.state_eitc_cost_billions },
    { name: basicIncomeName, value: fiscal_cost.ubi_cost_billions },
    { name: 'Grocery credit', value: fiscal_cost.grocery_credit_cost_billions ?? 0 },
    { name: 'SNAP', value: fiscal_cost.snap_cost_billions },
    { name: 'Dependent exemption', value: fiscal_cost.dependent_exemption_cost_billions },
  ].filter((p) => Math.abs(p.value) > 0.001);
  // The per-program rows attribute each credit's direct change; the totals
  // also carry interactions those rows don't capture (for example, full
  // refundability moving income tax beyond the credit amount, or a
  // nonrefundable state credit exceeding a family's liability). Each
  // program row has a known jurisdiction, and the federal/state budget
  // totals are already split, so the remainder splits by level of
  // government with no extra computation — federal interactions = federal
  // total minus the federal rows, likewise for state. The two rows sum to
  // the old combined remainder, so the table still reconciles to Total.
  const federalRowsCost =
    fiscal_cost.ctc_cost_billions
    + fiscal_cost.eitc_cost_billions
    + fiscal_cost.snap_cost_billions;
  const stateRowsCost =
    fiscal_cost.state_ctc_cost_billions
    + fiscal_cost.state_eitc_cost_billions
    + fiscal_cost.dependent_exemption_cost_billions
    + (fiscal_cost.grocery_credit_cost_billions ?? 0)
    + (fiscal_cost.ubi_cost_billions ?? 0);
  // -federalImpact / -stateImpact = positive-cost totals matching the
  // budget cards (benefits fold into federal; child allowance into state).
  const federalInteraction = -federalImpact - federalRowsCost;
  const stateInteraction = -stateImpact - stateRowsCost;
  if (Math.abs(federalInteraction) > 0.001) {
    programBreakdown.push({
      name: 'Federal tax and benefit interactions',
      value: federalInteraction,
    });
  }
  if (Math.abs(stateInteraction) > 0.001) {
    programBreakdown.push({
      name: 'State tax interactions',
      value: stateInteraction,
    });
  }

  return (
    <div className="space-y-6">
      {/* Program breakdown first, totals after — reading order builds from
          the per-program pieces up to the reconciled totals. */}
      {hasStacked ? (
        <div>
          <h3 className="text-lg font-semibold text-gray-800 mb-4">Impact by provision ({year})</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-300">
                  <th className="text-left px-4 py-3 font-medium text-gray-900">Provision</th>
                  <th className="text-right px-4 py-3 font-medium text-gray-900">Federal</th>
                  <th className="text-right px-4 py-3 font-medium text-gray-900">State</th>
                  <th className="text-right px-4 py-3 font-medium text-gray-900">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {stackedTable.map((r) => {
                  const cell = (v: number) => (
                    <td
                      className="px-4 py-3 text-right font-semibold"
                      style={{
                        color:
                          Math.abs(v) <= 0.001
                            ? '#9CA3AF'
                            : v < 0
                              ? COLORS.primary
                              : '#4B5563',
                      }}
                    >
                      {Math.abs(v) <= 0.001 ? '—' : formatBillions(v)}
                    </td>
                  );
                  return (
                    <tr key={r.name} className="hover:bg-gray-50">
                      <td className="px-4 py-3 text-gray-900">{r.name}</td>
                      {cell(r.federal)}
                      {cell(r.state)}
                      {cell(r.federal + r.state)}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-300 font-semibold">
                  <td className="px-4 py-3 text-gray-900">Total</td>
                  <td className="px-4 py-3 text-right" style={{ color: federalImpact < 0 ? COLORS.primary : '#4B5563' }}>
                    {formatBillions(federalImpact)}
                  </td>
                  <td className="px-4 py-3 text-right" style={{ color: stateImpact < 0 ? COLORS.primary : '#4B5563' }}>
                    {formatBillions(stateImpact)}
                  </td>
                  <td className="px-4 py-3 text-right" style={{ color: totalImpact < 0 ? COLORS.primary : '#4B5563' }}>
                    {formatBillions(totalImpact)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-xs text-gray-500 italic mt-2">
            Each row is the provision's actual budgetary effect, scored in
            stacking order (federal provisions first, then state) against
            the provisions above it — so a state credit that matches the
            federal Child Tax Credit is costed on the expanded federal
            amount, and a nonrefundable credit is costed at what families
            can actually use. Rows sum to the totals. All figures cover
            {' '}
            {(fiscal_cost.state && US_STATES[fiscal_cost.state]) || 'state'}
            {' '}residents only; federal figures are this state's share of
            federal costs.
          </p>
          {fiscal_cost.state === 'MN' && (
            <p className="text-xs text-gray-500 italic mt-2">
              Note: Minnesota administers its Working Family Credit as part of
              the combined Child &amp; Working Families Credit, so a change to
              the Working Family Credit appears under “State Child Tax
              Credit” above rather than “State Earned Income Tax Credit.”
            </p>
          )}
        </div>
      ) : programBreakdown.length > 0 && (
        <div>
          <h3 className="text-lg font-semibold text-gray-800 mb-4">Impact by program ({year})</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-300">
                  <th className="text-left px-4 py-3 font-medium text-gray-900">Program</th>
                  <th className="text-right px-4 py-3 font-medium text-gray-900">Annual cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {programBreakdown.map((p, i) => (
                  <tr key={i} className="hover:bg-gray-50">
                    <td className="px-4 py-3 text-gray-900">{p.name}</td>
                    <td className="px-4 py-3 font-semibold text-right"
                      style={{ color: p.value > 0 ? '#4B5563' : COLORS.primary }}>
                      {formatBillions(-p.value)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-500 italic mt-2">
            Program rows show each credit's direct change. The interaction
            rows capture effects the credit amounts don't — refundable
            payouts beyond the credit value, portions of nonrefundable
            credits above a family's tax liability, and knock-on effects on
            other taxes and benefits — split by level of government, so the
            rows sum to the total below. All figures cover
            {' '}
            {(fiscal_cost.state && US_STATES[fiscal_cost.state]) || 'state'}
            {' '}residents only; federal figures are this state's share of
            federal costs.
          </p>
          {fiscal_cost.state === 'MN' && (
            <p className="text-xs text-gray-500 italic mt-2">
              Note: Minnesota administers its Working Family Credit as part of
              the combined Child &amp; Working Families Credit, so a change to
              the Working Family Credit appears under “State CTC” above rather
              than “State EITC.”
            </p>
          )}
        </div>
      )}

      {/* Reconciled totals */}
      <div>
        <h3 className="text-lg font-semibold text-gray-800 mb-3">Budgetary impact ({year})</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <FiscalCard label="Total" value={totalImpact} />
          <FiscalCard label="Federal" value={federalImpact} />
          <FiscalCard label="State" value={stateImpact} />
        </div>
        {hasChildAllowance && (
          <p className="text-xs text-gray-500 italic mt-2">
            The {basicIncomeName.toLowerCase()} is modeled as a state-level
            program, so its cost is included in the State card.
          </p>
        )}
      </div>

      <p className="text-xs text-gray-500 italic">
        Negative values indicate net cost to government; positive values indicate net revenue.
      </p>
    </div>
  );
}

// ============================================================================
// DISTRIBUTIONAL TAB - Decile chart + winners & losers
// ============================================================================

export function StatewideDistributional({ results }: TabProps) {
  const { distributional_impact } = results;
  const [activeView, setActiveView] = useState<'decile' | 'winners'>('decile');
  const [distMode, setDistMode] = useState<'relative' | 'absolute'>('absolute');

  return (
    <div className="space-y-6">
      {/* View toggle */}
      <div className="flex flex-wrap gap-2">
        {([
          { key: 'decile', label: 'Impact by decile' },
          { key: 'winners', label: 'Winners & losers' },
        ] as const).map((v) => (
          <button
            key={v.key}
            onClick={() => setActiveView(v.key)}
            className="px-4 py-2 rounded-lg text-sm font-medium transition-colors"
            style={{
              backgroundColor: activeView === v.key ? COLORS.primary : '#F3F4F6',
              color: activeView === v.key ? 'white' : '#374151',
            }}
          >
            {v.label}
          </button>
        ))}
      </div>

      {activeView === 'decile' && (
        <DecileView
          decileImpacts={distributional_impact.decile_impacts}
          distMode={distMode}
          setDistMode={setDistMode}
        />
      )}

      {activeView === 'winners' && (
        <WinnersLosersView
          distributional={distributional_impact}
        />
      )}
    </div>
  );
}

function DecileView({
  decileImpacts,
  distMode,
  setDistMode,
}: {
  decileImpacts: AnalysisResponse['distributional_impact']['decile_impacts'];
  distMode: 'relative' | 'absolute';
  setDistMode: (m: 'relative' | 'absolute') => void;
}) {
  const isRelative = distMode === 'relative';

  // Relative mode shows each decile's change in net income as a percentage of
  // its baseline net income (relative_gain), matching PolicyEngine's standard
  // relative distributional chart. Absolute mode shows the average $ change.
  const chartData = decileImpacts.map((d) => ({
    decile: String(d.decile),
    value: isRelative ? (d.relative_gain ?? 0) * 100 : d.average_gain,
  }));

  const values = chartData.map((d) => d.value);
  const maxAbs = Math.max(...values.map(Math.abs), 1);
  const { domain, ticks } = calcNiceTicks(-maxAbs, maxAbs);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h3 className="text-lg font-semibold text-gray-800">Impact by income decile</h3>
        <div className="flex gap-1">
          {(['absolute', 'relative'] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => setDistMode(mode)}
              className="px-3 py-1.5 rounded-full text-sm font-medium transition-colors"
              style={{
                backgroundColor: distMode === mode ? COLORS.primary : '#F3F4F6',
                color: distMode === mode ? 'white' : '#374151',
              }}
            >
              {mode === 'absolute' ? 'Average $' : 'Relative change'}
            </button>
          ))}
        </div>
      </div>
      <p className="text-sm text-gray-600">
        {isRelative
          ? 'Change in household net income as a percentage of baseline net income, by decile.'
          : 'Average change in household income in dollars, by decile.'}
      </p>
      <ResponsiveContainer width="100%" height={400}>
        <BarChart data={chartData} margin={CHART_MARGIN}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
          <XAxis
            dataKey="decile"
            tick={TICK_STYLE}
            stroke="#9CA3AF"
            label={{ value: 'Income decile', position: 'insideBottom', offset: -15, style: TICK_STYLE }}
          />
          <YAxis
            domain={domain}
            ticks={ticks}
            tickFormatter={isRelative
              ? (v: number) => `${v.toFixed(0)}%`
              : (v: number) => formatCurrencyWithSign(v)}
            tick={TICK_STYLE}
            stroke="#9CA3AF"
            width={80}
          />
          <Tooltip
            content={<CustomTooltip formatter={isRelative
              ? (v) => `${v.toFixed(1)}%`
              : (v) => formatCurrencyWithSign(v)}
              labelFormatter={(l) => `Income decile ${l}`} />}
          />
          <ReferenceLine y={0} stroke="#9CA3AF" strokeWidth={1} />
          <Bar dataKey="value" name={isRelative ? 'Relative change' : 'Average gain'} radius={[2, 2, 0, 0]}>
            {values.map((v, i) => (
              <Cell key={i} fill={v >= 0 ? COLORS.positive : COLORS.negative} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function WinnersLosersView({
  distributional,
}: {
  distributional: AnalysisResponse['distributional_impact'];
}) {
  const categories = [
    { key: 'gainMore5', label: 'Gain more than 5%', color: COLORS.gainMore5 },
    { key: 'gainLess5', label: 'Gain less than 5%', color: COLORS.gainLess5 },
    { key: 'noChange', label: 'No change', color: COLORS.noChange },
    { key: 'loseLess5', label: 'Lose less than 5%', color: COLORS.loseLess5 },
    { key: 'loseMore5', label: 'Lose more than 5%', color: COLORS.loseMore5 },
  ] as const;

  // "All" row: aggregate 5-category data when the backend supplies it;
  // otherwise the population-weighted average of the decile rows. Deciles
  // are equal-population by construction, so a plain mean is exact. (The
  // old fallback dumped every gainer into "gain less than 5%", visibly
  // contradicting the decile rows above it.)
  const deciles = distributional.decile_impacts ?? [];
  const decileMean = (key:
    | 'gain_more_than_5_pct'
    | 'gain_less_than_5_pct'
    | 'no_change_pct'
    | 'lose_less_than_5_pct'
    | 'lose_more_than_5_pct'): number =>
    deciles.length
      ? deciles.reduce((acc, d) => acc + (d[key] ?? 0), 0) / deciles.length
      : 0;
  const hasDecileCategories = deciles.some(
    (d) => (d.gain_more_than_5_pct ?? 0) + (d.gain_less_than_5_pct ?? 0) > 0,
  );
  const allGainMore = distributional.all_gain_more_than_5_pct
    ?? (hasDecileCategories ? decileMean('gain_more_than_5_pct') : 0);
  const allGainLess = distributional.all_gain_less_than_5_pct
    ?? (hasDecileCategories
      ? decileMean('gain_less_than_5_pct')
      : distributional.percent_gaining);
  const allNoChange = distributional.all_no_change_pct
    ?? (hasDecileCategories
      ? decileMean('no_change_pct')
      : distributional.percent_unchanged);
  const allLoseLess = distributional.all_lose_less_than_5_pct
    ?? (hasDecileCategories
      ? decileMean('lose_less_than_5_pct')
      : distributional.percent_losing);
  const allLoseMore = distributional.all_lose_more_than_5_pct
    ?? (hasDecileCategories ? decileMean('lose_more_than_5_pct') : 0);

  // "All" first, then deciles 10 down to 1
  const sortedDeciles = [...distributional.decile_impacts].sort((a, b) => b.decile - a.decile);
  const stackedData = [
    {
      label: 'All',
      gainMore5: allGainMore,
      gainLess5: allGainLess,
      noChange: allNoChange,
      loseLess5: allLoseLess,
      loseMore5: allLoseMore,
    },
    ...sortedDeciles.map((d) => ({
      label: `${d.decile}`,
      gainMore5: d.gain_more_than_5_pct ?? 0,
      gainLess5: d.gain_less_than_5_pct ?? d.percent_gaining,
      noChange: d.no_change_pct ?? Math.max(0, 100 - d.percent_gaining - d.percent_losing),
      loseLess5: d.lose_less_than_5_pct ?? d.percent_losing,
      loseMore5: d.lose_more_than_5_pct ?? 0,
    })),
  ];

  return (
    <div className="space-y-6">
      {/* Headline cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-lg p-6 border" style={{ backgroundColor: `${COLORS.gainMore5}08`, borderColor: COLORS.gainMore5 }}>
          <p className="text-sm text-gray-700 mb-2">Winners</p>
          <p className="text-3xl font-bold" style={{ color: COLORS.gainMore5 }}>{distributional.percent_gaining.toFixed(1)}%</p>
          <p className="text-xs text-gray-600 mt-1">Residents gain income</p>
        </div>
        <div className="rounded-lg p-6 border border-gray-300 bg-gray-50">
          <p className="text-sm text-gray-700 mb-2">No change</p>
          <p className="text-3xl font-bold text-gray-600">{distributional.percent_unchanged.toFixed(1)}%</p>
          <p className="text-xs text-gray-600 mt-1">Unaffected residents</p>
        </div>
        <div className="rounded-lg p-6 border" style={{ backgroundColor: `${COLORS.loseMore5}08`, borderColor: COLORS.loseMore5 }}>
          <p className="text-sm text-gray-700 mb-2">Losers</p>
          <p className="text-3xl font-bold" style={{ color: COLORS.loseMore5 }}>{distributional.percent_losing.toFixed(1)}%</p>
          <p className="text-xs text-gray-600 mt-1">Residents lose income</p>
        </div>
      </div>

      {/* Stacked bar by decile */}
      <div>
        <h3 className="text-lg font-semibold text-gray-800 mb-3">Winners & losers by income decile</h3>
        <div className="bg-white border border-gray-200 rounded-lg p-6">
          <ResponsiveContainer width="100%" height={440}>
            <BarChart data={stackedData} layout="vertical" barSize={22} margin={CHART_MARGIN}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis type="number" domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} tick={TICK_STYLE} stroke="#9CA3AF" />
              <YAxis type="category" dataKey="label" tick={TICK_STYLE} stroke="#9CA3AF" width={40} />
              <Tooltip
                content={
                  <CustomTooltip
                    formatter={(v) => `${v.toFixed(1)}%`}
                    labelFormatter={(l) =>
                      l === 'All' ? 'All residents' : `Income decile ${l}`
                    }
                  />
                }
              />
              {categories.map((c) => (
                <Bar key={c.key} dataKey={c.key} stackId="a" fill={c.color} name={c.label} />
              ))}
            </BarChart>
          </ResponsiveContainer>
          <div className="flex flex-wrap justify-center gap-4 mt-4">
            {categories.map((c) => (
              <LegendItem key={c.key} color={c.color} label={c.label} />
            ))}
          </div>
        </div>
      </div>

      {/* Average gain summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="rounded-lg p-4 border border-gray-200 bg-white">
          <p className="text-sm text-gray-600">Average household gain (all residents)</p>
          <p className="text-2xl font-bold mt-1" style={{ color: distributional.average_gain_all >= 0 ? COLORS.primary : '#6B7280' }}>
            {formatCurrencyWithSign(distributional.average_gain_all)}
          </p>
        </div>
        <div className="rounded-lg p-4 border border-gray-200 bg-white">
          <p className="text-sm text-gray-600">Average household gain (bottom 50%)</p>
          <p className="text-2xl font-bold mt-1" style={{ color: distributional.average_gain_bottom_50 >= 0 ? COLORS.primary : '#6B7280' }}>
            {formatCurrencyWithSign(distributional.average_gain_bottom_50)}
          </p>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// SMALL HELPER COMPONENTS
// ============================================================================

function HeadlineCard({ label, value, subtext, positive }: {
  label: string;
  value: string;
  subtext: string;
  positive: boolean;
}) {
  const color = positive ? COLORS.positive : COLORS.negative;
  return (
    <div className="rounded-xl p-8 border bg-white" style={{ borderTop: `4px solid ${color}` }}>
      <p className="text-base text-gray-500 mb-2">{label}</p>
      <p className="text-5xl font-bold" style={{ color }}>{value}</p>
      <p className="text-sm text-gray-400 mt-2">{subtext}</p>
    </div>
  );
}

function FiscalCard({ label, value }: { label: string; value: number }) {
  // Revenue gains shown in teal, costs shown in neutral grey (not red)
  const color = value > 0 ? COLORS.primary : value < 0 ? '#4B5563' : '#6B7280';
  const bg = value > 0 ? `${COLORS.primary}08` : value < 0 ? '#F3F4F6' : '#F9FAFB';
  const border = value > 0 ? COLORS.primary : '#D1D5DB';
  return (
    <div className="rounded-lg p-5 border" style={{ backgroundColor: bg, borderColor: border }}>
      <p className="text-sm text-gray-700 mb-2">{label}</p>
      <p className="text-2xl font-bold" style={{ color }}>{formatBillions(value)}</p>
    </div>
  );
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <div className="w-3 h-3 rounded-sm" style={{ backgroundColor: color }} />
      <span className="text-xs text-gray-700">{label}</span>
    </div>
  );
}

